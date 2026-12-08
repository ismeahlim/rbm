import {
  loadAllShards,
  buildUserUrl,
  buildPostUrl,
  buildCommentUrl,
  formatGeminiPrompt,
  formatStatusBadge
} from "./data.js";
import {
  loadDiscography,
  initTimeline,
  initMemberSpotlights,
  initHallOfFame
} from "./insights_views.js";

let activeThreadData = null;

function escapeHtml(str) {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdown(text) {
  if (!text) return "";
  let html = escapeHtml(text);
  html = html.replace(/```([\s\(\S\)]*?)```/g, "<pre><code>$1</code></pre>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  html = html.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  html = html.replace(/^&gt;\s?(.*)$/gm, "<blockquote>$1</blockquote>");
  return html;
}

function renderAuthorHtml(author) {
  const url = buildUserUrl(author);
  if (!url) return `<span class="deleted-user">[deleted]</span>`;
  return `<a href="${url}" target="_blank" rel="noopener" class="user-link" onclick="event.stopPropagation()">u/${escapeHtml(author)}</a>`;
}

function createPostCard(p) {
  const card = document.createElement("article");
  card.className = "post-card";
  card.onclick = () => openThread(p);

  const tagsHtml = [];
  if (p.tags?.flair) tagsHtml.push(`<span class="tag flair">${escapeHtml(p.tags.flair)}</span>`);
  (p.tags?.members || []).forEach((m) => tagsHtml.push(`<span class="tag member">${escapeHtml(m)}</span>`));
  (p.tags?.topics || []).forEach((t) => tagsHtml.push(`<span class="tag topic">${escapeHtml(t)}</span>`));

  card.innerHTML = `
    <div class="card-meta">
      <span>${escapeHtml(p.date)}</span>
      <span>•</span>
      <span>by ${renderAuthorHtml(p.author)}</span>
      <span class="stats">▲ ${p.score} &nbsp; 💬 ${p.comment_count}</span>
    </div>
    <h3 class="card-title">${escapeHtml(p.title)}</h3>
    ${tagsHtml.length ? `<div class="card-tags">${tagsHtml.join("")}</div>` : ""}
  `;
  return card;
}

function openThread(post) {
  activeThreadData = post;
  document.getElementById("thread-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  document.getElementById("open-reddit-btn").href = buildPostUrl(post.id);

  const extHtml = post.ext_url
    ? `<div class="ext-link-box">External Link: <a href="${escapeHtml(post.ext_url)}" target="_blank" rel="noopener">${escapeHtml(post.ext_url)} ↗</a></div>`
    : "";
  const bodyHtml = post.selftext
    ? `<div class="post-selftext">${renderMarkdown(post.selftext)}</div>`
    : "";

  const commentsHtml = (post.comments || []).map((c) => {
    const indent = Math.min(c.depth || 0, 6) * 16;
    return `
      <div class="comment-item" style="margin-left:${indent}px">
        <div class="comment-meta">
          ${renderAuthorHtml(c.author)}
          <span>• ${escapeHtml(c.date)}</span>
          <span>• ▲ ${c.score}</span>
          <a href="${buildCommentUrl(post.id, c.id)}" target="_blank" rel="noopener" class="comment-permalink">#</a>
        </div>
        <div class="comment-body">${renderMarkdown(c.body)}</div>
      </div>`;
  }).join("");

  document.getElementById("modal-body").innerHTML = `
    <div class="thread-header">
      <div class="card-meta">
        <span>${escapeHtml(post.date)}</span>
        <span>• Posted by ${renderAuthorHtml(post.author)}</span>
        <span>• ▲ ${post.score}</span>
      </div>
      <h2 id="modal-title">${escapeHtml(post.title)}</h2>
      ${extHtml}
      ${bodyHtml}
    </div>
    <hr class="divider" />
    <h4 class="comments-heading">Comments (${post.comment_count})</h4>
    <div class="comments-list">
      ${commentsHtml || '<p class="muted">No comments on this post.</p>'}
    </div>`;
}

function closeModal() {
  document.getElementById("thread-modal").classList.add("hidden");
  document.body.style.overflow = "";
  activeThreadData = null;
}

async function copyAndOpenGemini() {
  if (!activeThreadData) return;
  try {
    await navigator.clipboard.writeText(formatGeminiPrompt(activeThreadData));
    const toast = document.getElementById("toast");
    toast.classList.remove("hidden");
    setTimeout(() => toast.classList.add("hidden"), 3000);
  } catch (e) {}
  window.open("https://google.com", "_blank", "noopener");
}

function bindEvents() {
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
      document.getElementById(`tab-${btn.dataset.tab}`).classList.remove("hidden");
    };
  });

  document.getElementById("close-modal-btn").onclick = closeModal;
  document.getElementById("modal-backdrop").onclick = closeModal;
  document.getElementById("copy-gemini-btn").onclick = copyAndOpenGemini;
}

async function init() {
  bindEvents();
  const badge = document.getElementById("status-badge");
  try {
    const [{ eras, singles }, allPosts] = await Promise.all([
      loadDiscography(),
      loadAllShards((cur, tot) => {
        badge.textContent = `Loading shard ${cur}/${tot}...`;
      })
    ]);
    badge.textContent = formatStatusBadge(allPosts);
    initTimeline(allPosts, eras, singles, createPostCard);
    initMemberSpotlights(allPosts, createPostCard);
    initHallOfFame(allPosts, openThread, escapeHtml, renderAuthorHtml);
  } catch (err) {
    badge.textContent = "Load error";
  }
}

init();
