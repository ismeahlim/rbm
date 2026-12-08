import {
  MEMBERS,
  TOPICS,
  loadAllShards,
  buildUserUrl,
  buildPostUrl,
  buildCommentUrl,
  formatGeminiPrompt,
  formatStatusBadge
} from "./data.js";

const PAGE_SIZE = 30;

let allPosts = [];
let filteredPosts = [];
let renderedCount = 0;
let currentMode = "on-this-day";
let selectedMembers = new Set();
let selectedTopics = new Set();
let activeThreadData = null;

function escapeHtml(str) {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderAuthorHtml(author) {
  const url = buildUserUrl(author);
  if (!url) return `<span class="deleted-user">[deleted]</span>`;
  return `<a href="${url}" target="_blank" rel="noopener" class="user-link" onclick="event.stopPropagation()">u/${escapeHtml(author)}</a>`;
}

function buildTagChips() {
  const mWrap = document.getElementById("member-tags");
  MEMBERS.forEach((m) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = m;
    btn.onclick = () => {
      btn.classList.toggle("selected");
      selectedMembers.has(m) ? selectedMembers.delete(m) : selectedMembers.add(m);
      applyFilters();
    };
    mWrap.appendChild(btn);
  });

  const tWrap = document.getElementById("topic-tags");
  TOPICS.forEach((t) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = t;
    btn.onclick = () => {
      btn.classList.toggle("selected");
      selectedTopics.has(t) ? selectedTopics.delete(t) : selectedTopics.add(t);
      applyFilters();
    };
    tWrap.appendChild(btn);
  });
}

function populateYears() {
  const years = [...new Set(allPosts.map((p) => p._year).filter((y) => y > 0))].sort((a, b) => b - a);
  const sel = document.getElementById("year-filter");
  years.forEach((y) => {
    const opt = document.createElement("option");
    opt.value = y;
    opt.textContent = y;
    sel.appendChild(opt);
  });
}

function applyFilters() {
  const q = document.getElementById("title-filter").value.trim().toLowerCase();
  const year = document.getElementById("year-filter").value;
  const sortBy = document.getElementById("sort-filter").value;

  const now = new Date();
  const todayMD = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  let list = allPosts.filter((p) => {
    if (currentMode === "on-this-day" && p._md !== todayMD) return false;
    if (currentMode === "deep" && (p.comment_count || 0) < 25) return false;
    if (year && String(p._year) !== year) return false;

    if (q) {
      const inTitle = (p.title || "").toLowerCase().includes(q);
      const inAuthor = `u/${p.author}`.toLowerCase().includes(q);
      if (!inTitle && !inAuthor) return false;
    }

    if (selectedMembers.size > 0) {
      const pm = p.tags?.members || [];
      for (const m of selectedMembers) {
        if (!pm.includes(m)) return false;
      }
    }

    if (selectedTopics.size > 0) {
      const pt = p.tags?.topics || [];
      for (const t of selectedTopics) {
        if (!pt.includes(t)) return false;
      }
    }

    return true;
  });

  if (currentMode === "random") {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    list = list.slice(0, 25);
  } else {
    list.sort((a, b) => {
      if (sortBy === "score") return (b.score || 0) - (a.score || 0);
      if (sortBy === "comments") return (b.comment_count || 0) - (a.comment_count || 0);
      if (sortBy === "newest") return (b.created_utc || 0) - (a.created_utc || 0);
      if (sortBy === "oldest") return (a.created_utc || 0) - (b.created_utc || 0);
      return 0;
    });
  }

  filteredPosts = list;
  renderedCount = 0;
  document.getElementById("post-list").innerHTML = "";
  document.getElementById("results-count").textContent =
    currentMode === "on-this-day"
      ? `${filteredPosts.length.toLocaleString()} threads on ${todayMD}`
      : `${filteredPosts.length.toLocaleString()} threads`;

  if (filteredPosts.length === 0) {
    document.getElementById("post-list").innerHTML =
      `<div class="empty-state">No threads match these filters. Try switching modes or resetting filters.</div>`;
    document.getElementById("load-more-btn").classList.add("hidden");
    return;
  }

  renderNextBatch();
}

function renderNextBatch() {
  const container = document.getElementById("post-list");
  const slice = filteredPosts.slice(renderedCount, renderedCount + PAGE_SIZE);

  slice.forEach((p) => {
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
    container.appendChild(card);
  });

  renderedCount += slice.length;
  document.getElementById("load-more-btn").classList.toggle("hidden", renderedCount >= filteredPosts.length);
}

function extractYouTubeId(url) {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function renderMediaEmbed(url) {
  if (!url) return "";
  const safeUrl = escapeHtml(url);
  const linkBar = `<div class="ext-link-box">Media / Link: <a href="${safeUrl}" target="_blank" rel="noopener">${safeUrl} ↗</a></div>`;

  // 1. YouTube embed
  const ytId = extractYouTubeId(url);
  if (ytId) {
    return `${linkBar}
      <div class="media-wrap video-ratio">
        <iframe src="https://youtube-nocookie.com{ytId}" title="YouTube video" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
      </div>`;
  }

  // 2. Direct image (i.redd.it, imgur, jpg/png/gif/webp)
  if (/\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(url) || url.includes("i.redd.it/")) {
    return `${linkBar}
      <div class="media-wrap">
        <img src="${safeUrl}" alt="Post image" class="thread-img" loading="lazy" onerror="this.parentElement.style.display='none'" />
      </div>`;
  }

  // 3. Direct MP4 / Reddit video fallback
  if (/\.mp4(\?.*)?$/i.test(url)) {
    return `${linkBar}
      <div class="media-wrap">
        <video src="${safeUrl}" controls playsinline preload="metadata" class="thread-video" onerror="this.parentElement.style.display='none'"></video>
      </div>`;
  }

  return linkBar;
}

function syncUrlParam(postId, commentId = null) {
  const url = new URL(window.location.href);
  if (postId) {
    url.searchParams.set("r", postId);
    if (commentId) {
      url.searchParams.set("c", commentId);
    } else {
      url.searchParams.delete("c");
    }
  } else {
    url.searchParams.delete("r");
    url.searchParams.delete("c");
  }
  window.history.replaceState({}, "", url);
}

function openThread(post, highlightCommentId = null) {
  activeThreadData = post;
  syncUrlParam(post.id, highlightCommentId);

  const modal = document.getElementById("thread-modal");
  const bodyEl = document.getElementById("modal-body");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";

  document.getElementById("open-reddit-btn").href = buildPostUrl(post.id);

  const extHtml = post.ext_url ? renderMediaEmbed(post.ext_url) : "";

  const bodyHtml = post.selftext
    ? `<div class="post-selftext">${renderMarkdown(post.selftext)}</div>`
    : "";

  const commentsHtml = (post.comments || []).map((c) => {
    const indent = Math.min(c.depth || 0, 6) * 16;
    const cUrl = buildCommentUrl(post.id, c.id);
    const isTarget = highlightCommentId && c.id === highlightCommentId;
    return `
      <div id="comment-${c.id}" class="comment-item ${isTarget ? "highlight-comment" : ""}" style="margin-left: ${indent}px">
        <div class="comment-meta">
          ${renderAuthorHtml(c.author)}
          <span>• ${escapeHtml(c.date)}</span>
          <span>• ▲ ${c.score}</span>
          <a href="${cUrl}" target="_blank" rel="noopener" class="comment-permalink">#</a>
        </div>
        <div class="comment-body">${renderMarkdown(c.body)}</div>
      </div>
    `;
  }).join("");

  bodyEl.innerHTML = `
    <div class="thread-header">
      <div class="card-meta">
        <span>${escapeHtml(post.date)}</span>
        <span>• Posted by ${renderAuthorHtml(post.author)}</span>
        <span>• ▲ ${post.score}</span>
      </div>
      <h2 id="modal-title">${renderMarkdown(post.title)}</h2>
      ${extHtml}
      ${bodyHtml}
    </div>
    <hr class="divider" />
    <h4 class="comments-heading">Comments (${post.comment_count})</h4>
    <div class="comments-list">
      ${commentsHtml || '<p class="muted">No comments on this post.</p>'}
    </div>
  `;

  if (highlightCommentId) {
    const targetEl = document.getElementById(`comment-${highlightCommentId}`);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

function closeModal() {
  document.getElementById("thread-modal").classList.add("hidden");
  document.body.style.overflow = "";
  activeThreadData = null;
  syncUrlParam(null);
}

async function copyAndOpenGemini() {
  if (!activeThreadData) return;
  const promptText = formatGeminiPrompt(activeThreadData);
  try {
    await navigator.clipboard.writeText(promptText);
    const toast = document.getElementById("toast");
    toast.classList.remove("hidden");
    setTimeout(() => toast.classList.add("hidden"), 3000);
  } catch (e) { /* Ignore clipboard errors */ }

  window.open("https://google.com", "_blank", "noopener");
}

function bindEvents() {
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentMode = btn.dataset.mode;
      document.getElementById("reshuffle-btn").classList.toggle("hidden", currentMode !== "random");
      applyFilters();
    };
  });

  document.getElementById("title-filter").oninput = applyFilters;
  document.getElementById("year-filter").onchange = applyFilters;
  document.getElementById("sort-filter").onchange = applyFilters;
  document.getElementById("reshuffle-btn").onclick = applyFilters;

  document.getElementById("clear-filters").onclick = () => {
    document.getElementById("title-filter").value = "";
    document.getElementById("year-filter").value = "";
    document.getElementById("sort-filter").value = "score";
    selectedMembers.clear();
    selectedTopics.clear();
    document.querySelectorAll(".chip.selected").forEach((c) => c.classList.remove("selected"));
    applyFilters();
  };

  document.getElementById("load-more-btn").onclick = renderNextBatch;
  document.getElementById("close-modal-btn").onclick = closeModal;
  document.getElementById("modal-backdrop").onclick = closeModal;
  document.getElementById("copy-gemini-btn").onclick = copyAndOpenGemini;
}

function renderMarkdown(text) {
  if (!text) return "";
  let html = escapeHtml(text);

  // Code blocks and inline code
  html = html.replace(/```([\s\(\S\)]*?)```/g, "<pre><code>$1</code></pre>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");

  // Links: [label](https://...) and bare URLs
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  html = html.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');

  // Bold, italic, and strikethrough
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  // Blockquotes (&gt; at start of line)
  html = html.replace(/^&gt;\s?(.*)$/gm, "<blockquote>$1</blockquote>");

  return html;
}

function handleInitialQuery() {
  const params = new URLSearchParams(window.location.search);
  const rParam = (params.get("r") || "").trim();
  const cParam = (params.get("c") || "").trim();
  if (!rParam) return;

  // 1. Match by post ID (?r=1yf3o8k or ?r=1yf3o8k&c=abc1234)
  const postMatch = allPosts.find((p) => p.id === rParam);
  if (postMatch) {
    openThread(postMatch, cParam || null);
    return;
  }

  // 2. Fallback: Match if ?r= was given a comment ID directly
  for (const p of allPosts) {
    if ((p.comments || []).some((c) => c.id === rParam)) {
      openThread(p, rParam);
      return;
    }
  }
}

async function init() {
  buildTagChips();
  bindEvents();

  const badge = document.getElementById("status-badge");
  try {
    allPosts = await loadAllShards((current) => {
      badge.textContent =  `Loading shard ${current}...`;
    });
    badge.textContent = formatStatusBadge(allPosts);
    populateYears();
    applyFilters();
    handleInitialQuery();
  } catch (err) {
    badge.textContent = "Load error";
    document.getElementById("post-list").innerHTML 
        = '<div class="empty-state"> Could not load dataset JSON files. Serve this folder over HTTP (e.g. <code>python -m http.server 8000</code> or GitHub Pages). </div>';
    document.getElementById("post-list").innerHTML = err
  }
}
init();
