// search_engine.js — Client-side Hybrid Search (int8 BGE Vectors + BM25 + RRF)
const TRANSFORMERS_CDNS = [
  new URL("/@huggingface/transformers@3.4.0", "https://esm.sh").href,
  new URL("/npm/@huggingface/transformers@3.4.0", "https://jsdelivr.net").href
];

const DB_NAME = "BandMaidSearchIndexDB";
const STORE_NAME = "artifacts";
const VECTOR_DIM = 384;
const MODEL_ID = "Xenova/bge-small-en-v1.5";

let vectorsInt8 = null; // Int8Array (N * 384)
let bm25Data = null;    // Parsed search_bm25.json
let embedder = null;
let semanticAvailable = false;

function openSearchDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getCachedArtifact(key, fetcher) {
  const db = await openSearchDB();
  const cached = await new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  if (cached) return cached;

  const fresh = await fetcher();
  await new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(fresh, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  return fresh;
}

async function loadEmbedderWithFallback() {
  for (const url of TRANSFORMERS_CDNS) {
    try {
      const mod = await import(url);
      mod.env.allowLocalModels = false;
      return await mod.pipeline("feature-extraction", MODEL_ID, { dtype: "q8" });
    } catch (err) {
      console.warn(`Transformers CDN failed (${url}):`, err);
    }
  }
  return null;
}

export async function initSearchEngine(onProgress = () => {}) {
  if (!vectorsInt8) {
    onProgress("Loading semantic vectors (~6.5MB)...");
    const buf = await getCachedArtifact("search_vectors_v1", async () => {
      const res = await fetch("search_vectors.bin");
      if (!res.ok) throw new Error("Failed to load search_vectors.bin");
      return await res.arrayBuffer();
    });
    vectorsInt8 = new Int8Array(buf);
  }

  if (!bm25Data) {
    onProgress("Loading keyword BM25 index (~6MB gzipped)...");
    bm25Data = await getCachedArtifact("search_bm25_v1", async () => {
      const res = await fetch("search_bm25.json.gz");
      if (!res.ok) throw new Error("Failed to load search_bm25.json.gz");
      const decompressedStream = res.body.pipeThrough(new DecompressionStream("gzip"));
      return await new Response(decompressedStream).json();
    });
  }

  if (!embedder) {
    onProgress("Loading in-browser query embedding model...");
    embedder = await loadEmbedderWithFallback();
    semanticAvailable = Boolean(embedder);
  }

  if (semanticAvailable) {
    onProgress("Hybrid search ready (16,983 threads indexed).");
  } else {
    onProgress("Keyword BM25 search ready (Semantic CDN offline — using keyword mode).");
  }
}

function tokenize(text) {
  return text.toLowerCase().match(/[a-z0-9_'-]{2,}/g) || [];
}

/**
 * Computes BM25 scores supporting standard schema shapes from 03-build-search.py:
 * { vocab, idf, postings, doc_len, avgdl, k1, b }
 */
function scoreBM25(query, totalDocs) {
  const scores = new Float32Array(totalDocs);
  if (!bm25Data) return scores;

  const tokens = tokenize(query);
  const k1 = bm25Data.k1 ?? 1.5;
  const b = bm25Data.b ?? 0.75;
  const avgdl = bm25Data.avgdl || 120;
  const docLen = bm25Data.doc_len || [];
  const vocab = bm25Data.vocab || {};
  const idfArr = bm25Data.idf || [];
  const postings = bm25Data.postings || {};

  for (const tok of tokens) {
    const termEntry = vocab[tok];
    if (termEntry === undefined) continue;

    let idf = 0;
    let list = null;

    if (typeof termEntry === "number") {
      idf = idfArr[termEntry] ?? 0;
      list = postings[termEntry];
    } else if (typeof termEntry === "object") {
      idf = termEntry.idf ?? 0;
      list = termEntry.postings ?? postings[tok];
    }

    if (!list) continue;

    for (let j = 0; j < list.length; j++) {
      const [docIdx, tf] = list[j];
      const dl = docLen[docIdx] || avgdl;
      const denom = tf + k1 * (1 - b + b * (dl / avgdl));
      scores[docIdx] += idf * ((tf * (k1 + 1)) / denom);
    }
  }
  return scores;
}

function extractYears(query) {
  const matches = query.match(/\b(201[5-9]|202[0-6])\b/g);
  return matches ? new Set(matches) : null;
}

function getRowYear(meta) {
  if (!meta) return null;
  if (meta.date) return String(meta.date).slice(0, 4);
  if (meta.ts) return String(new Date(meta.ts * 1000).getUTCFullYear());
  return null;
}

async function scoreVectors(query, totalDocs, allowedMask = null) {
  const output = await embedder(query, { pooling: "mean", normalize: true });
  const qVec = output.data;
  const scores = new Float32Array(totalDocs);

  for (let d = 0; d < totalDocs; d++) {
    if (allowedMask && !allowedMask[d]) continue;
    let dot = 0;
    const offset = d * VECTOR_DIM;
    for (let k = 0; k < VECTOR_DIM; k++) {
      dot += qVec[k] * vectorsInt8[offset + k];
    }
    scores[d] = dot;
  }
  return scores;
}

function topIndices(scoreArr, limit = 100) {
  const items = [];
  for (let i = 0; i < scoreArr.length; i++) {
    if (scoreArr[i] > 0) items.push([i, scoreArr[i]]);
  }
  items.sort((a, b) => b[1] - a[1]);
  return items.slice(0, limit).map((x) => x[0]);
}

/**
 * Runs Hybrid Search (Dense int8 Vectors + BM25) and merges via Reciprocal Rank Fusion (RRF).
 * Falls back cleanly to BM25-only if the Transformers.js CDN is unreachable.
 */
export async function hybridSearch(query, topK = 6, readerIndex = []) {
  await initSearchEngine();
  const totalDocs = Math.floor(vectorsInt8.length / VECTOR_DIM);

  // Build optional year mask directly from reader_index.json
  const targetYears = extractYears(query);
  let allowedMask = null;
  if (targetYears && readerIndex.length === totalDocs) {
    allowedMask = new Uint8Array(totalDocs);
    let matchCount = 0;
    for (let i = 0; i < totalDocs; i++) {
      const yr = getRowYear(readerIndex[i]);
      if (yr && targetYears.has(yr)) {
        allowedMask[i] = 1;
        matchCount++;
      }
    }
    if (matchCount === 0) allowedMask = null;
  }

  const poolSize = Math.max(120, topK * 4);

  const kwScores = scoreBM25(query, totalDocs);
  if (allowedMask) {
    for (let i = 0; i < totalDocs; i++) {
      if (!allowedMask[i]) kwScores[i] = 0;
    }
  }
  const kwTop = topIndices(kwScores, poolSize);

  if (!semanticAvailable || !embedder) {
    return kwTop.slice(0, topK).map((docIdx) => ({
      docIdx,
      score: kwScores[docIdx],
    }));
  }

  const vecScores = await scoreVectors(query, totalDocs, allowedMask);
  const vecTop = topIndices(vecScores, poolSize);

  const RRF_K = 60;
  const rrfMap = new Map();

  vecTop.forEach((docIdx, rank) => {
    rrfMap.set(docIdx, (rrfMap.get(docIdx) || 0) + 1 / (RRF_K + rank + 1));
  });
  kwTop.forEach((docIdx, rank) => {
    rrfMap.set(docIdx, (rrfMap.get(docIdx) || 0) + 1 / (RRF_K + rank + 1));
  });

  return [...rrfMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([docIdx, score]) => ({ docIdx, score }));
}

