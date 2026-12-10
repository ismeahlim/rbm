export const DATASET_VERSION = "2026-12-07-v2";
const SHARD_PREFIX = "bandmaid_dataset_part_";
const MAX_SHARDS = 6;

export const MEMBERS = ["Miku", "Saiki", "Kanami", "MISA", "Akane"];

export const TOPICS = [
  "Concert / Okyuji",
  "Gear / Equipment",
  "Translation / Interview",
  "Releases & Music",
  "Songwriting & Theory",
  "Fan Community & Milestones",
  "Media & Tie-ins"
];

const DB_NAME = "BandMaidShardsDB";
const STORE_NAME = "json_shards";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(STORE_NAME)) {
        db.deleteObjectStore(STORE_NAME);
      }
      db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function fetchOrCacheShard(filename) {
  const cacheKey = `${DATASET_VERSION}:${filename}`;
  try {
    const db = await openDB();
    const cached = await new Promise((res) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(cacheKey);
      req.onsuccess = () => res(req.result);
      req.onerror = () => res(null);
    });
    if (cached) return cached;
  } catch (e) {}

  const resp = await fetch(filename);
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${filename}`);

  // Stop cleanly if a dev server returns index.html instead of a 404 for missing shards
  const contentType = resp.headers.get("content-type") || "";
  if (!contentType.includes("application/json") && !contentType.includes("text/plain")) {
    return null;
  }

  const data = await resp.json();

  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(data, cacheKey);
  } catch (e) {}

  return data;
}

function enrichPost(p) {
  const ts = Number(p.created_utc) || 0;
  const dt = ts > 0 ? new Date(ts * 1000) : null;
  p._year = dt ? dt.getUTCFullYear() : 0;
  p._md = dt
    ? `${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`
    : "";
  return p;
}

export async function loadAllShards(onProgress) {
  const results = [];
  for (let i = 1; i <= MAX_SHARDS; i++) {
    const filename = `${SHARD_PREFIX}${String(i).padStart(2, "0")}.json`;
    if (onProgress) onProgress(i);
    const shard = await fetchOrCacheShard(filename);
    if (shard === null) {
      if (i === 1) throw new Error("No dataset shards found.");
      break;
    }
    for (let j = 0; j < shard.length; j++) {
      results.push(enrichPost(shard[j]));
    }
  }
  return results;
}

export async function loadReaderIndex() {
  return await fetchOrCacheShard("reader_index.json");
}

export async function loadPostFromShard(shardNum, indexInShard) {
  const filename = `${SHARD_PREFIX}${String(shardNum).padStart(2, "0")}.json`;
  const shard = await fetchOrCacheShard(filename);
  if (!shard || !shard[indexInShard]) {
    throw new Error(`Post not found in ${filename} at index ${indexInShard}`);
  }
  return enrichPost(shard[indexInShard]);
}

// --- Dynamic URL Builders (Constructed in UI from IDs & Usernames) ---
export function buildUserUrl(author) {
  if (!author || author === "[deleted]" || author === "[removed]") return null;
  return "https://reddit.com/u/" + encodeURIComponent(author) + "/";
}

export function buildPostUrl(postId) {
  return "https://www.reddit.com/r/BandMaid/comments/" + postId + "/";
}

export function buildCommentUrl(postId, commentId) {
  return "https://www.reddit.com/r/BandMaid/comments/" + postId + "/comment/" + commentId + "/";
}

export function formatStatusBadge(posts) {
  if (!posts || posts.length === 0) return "0 threads";
  let latestTs = 0;
  let latestDate = "";

  for (let i = 0; i < posts.length; i++) {
    const ts = Number(posts[i].created_utc) || 0;
    if (ts > latestTs) {
      latestTs = ts;
      latestDate = (posts[i].date || "").slice(0, 10);
    }
  }

  const countStr = `${posts.length.toLocaleString()} threads`;
  return latestDate ? `${countStr} • Latest: ${latestDate}` : countStr;
}

export function formatGeminiPrompt(post) {
  const postUrl = buildPostUrl(post.id);
  const authorLabel = post.author === "[deleted]" ? "[deleted]" : `u/${post.author}`;

  const lines = [
    "Summarize and discuss this historical r/BandMaid Reddit thread:",
    "",
    `Title: ${post.title}`,
    `Author: ${authorLabel}`,
    `Date: ${post.date} | Score: ${post.score}`,
    `Reddit Link: ${postUrl}`
  ];

  if (post.ext_url) lines.push(`External URL: ${post.ext_url}`);
  if (post.selftext) lines.push("", "Post Content:", post.selftext);

  if (post.comments && post.comments.length > 0) {
    lines.push("", `Comments (${post.comments.length}):`);
    post.comments.forEach((c) => {
      const pad = "  ".repeat(c.depth || 0);
      const auth = c.author === "[deleted]" ? "[deleted]" : `u/${c.author}`;
      const cUrl = buildCommentUrl(post.id, c.id);
      lines.push(`${pad}- ${auth} (${c.date} | Score: ${c.score} | ${cUrl}): ${c.body}`);
    });
  }

  return lines.join("\n");
}
