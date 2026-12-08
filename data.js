export const SHARD_FILES = [
  "bandmaid_dataset_part_01.json",
  "bandmaid_dataset_part_02.json"
];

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
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadShard(filename) {
  try {
    const db = await openDB();
    const cached = await new Promise((res) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(filename);
      req.onsuccess = () => res(req.result);
      req.onerror = () => res(null);
    });
    if (cached) return cached;
  } catch (e) { /* Fallback to network */ }

  const resp = await fetch(filename);
  if (!resp.ok) throw new Error(`Failed to fetch ${filename}`);
  const data = await resp.json();

  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(data, filename);
  } catch (e) { /* Ignore storage quota limits */ }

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
  for (let i = 0; i < SHARD_FILES.length; i++) {
    if (onProgress) onProgress(i + 1, SHARD_FILES.length);
    const shard = await loadShard(SHARD_FILES[i]);
    for (let j = 0; j < shard.length; j++) {
      results.push(enrichPost(shard[j]));
    }
  }
  return results;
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
