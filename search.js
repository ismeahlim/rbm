// search.js — Hybrid Search UI, Multi-Turn Gemini RAG & Thread Modal
import { hybridSearch, initSearchEngine } from "./search_engine.js";
import {
  DATASET_VERSION,
  loadReaderIndex,
  loadPostFromShard,
  buildPostUrl,
  buildUserUrl,
  formatStatusBadge,
  formatGeminiPrompt,
} from "./data.js";

const STORAGE_KEY = "bandmaid_gemini_api_key";
const HOST = "generativelanguage" + ".googleapis.com";
const GEMINI_ENDPOINT = `https://${HOST}/v1beta/models/gemini-3.5-flash-lite:generateContent`;

let readerIndex = [];
let retrievedThreads = [];
let chatHistory = [];

const els = {
  statusBadge: document.getElementById("statusBadge"),
  engineStatus: document.getElementById("engineStatus"),
  searchForm: document.getElementById("searchForm"),
  queryInput: document.getElementById("queryInput"),
  topKSelect: document.getElementById("topKSelect"),
  searchBtn: document.getElementById("searchBtn"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  saveKeyBtn: document.getElementById("saveKeyBtn"),
  clearKeyBtn: document.getElementById("clearKeyBtn"),
  chatSection: document.getElementById("chatSection"),
  chatMessages: document.getElementById("chatMessages"),
  followupForm: document.getElementById("followupForm"),
  followupInput: document.getElementById("followupInput"),
  followupBtn: document.getElementById("followupBtn"),
  copyPromptBtn: document.getElementById("copyPromptBtn"),
  resetChatBtn: document.getElementById("resetChatBtn"),
  resultsSection: document.getElementById("resultsSection"),
  resultsCount: document.getElementById("resultsCount"),
  resultsList: document.getElementById("resultsList"),
  threadModal: document.getElementById("threadModal"),
  modalBackdrop: document.getElementById("modalBackdrop"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  modalCopyBtn: document.getElementById("modalCopyBtn"),
  modalRedditLink: document.getElementById("modalRedditLink"),
  modalBody: document.getElementById("modalBody"),
  toast: document.getElementById("toast"),
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatThreadForRAG(thread, totalCount = 8) {
  const isLargeBatch = totalCount > 15;
  const bodyLimit = isLargeBatch ? 800 : 2500;
  const commentLimit = isLargeBatch ? 5 : 18;
  const commentCharLimit = isLargeBatch ? 250 : 450;

  const lines = [
    `[Post ID: ${thread.id}] (${thread.date || ""}) Title: ${thread.title}`,
    `Author: u/${thread.author || "[deleted]"} | Score: ${thread.score ?? 0} | Comments: ${thread.num_comments ?? 0}`,
  ];
  if (thread.ext_url) lines.push(`External URL: ${thread.ext_url}`);
  if (thread.selftext) lines.push(`Post Body:\n${thread.selftext.slice(0, bodyLimit)}`);

  const comments = (thread.comments || []).slice(0, commentLimit);
  if (comments.length) {
    lines.push("Top Comments:");
    for (const c of comments) {
      const body = (c.body || "").replace(/\s+/g, " ").slice(0, commentCharLimit);
      lines.push(`- u/${c.author || "[deleted]"} (${c.score ?? 0} pts): ${body}`);
    }
  }
  return lines.join("\n");
}

function buildInitialPrompt(userQuery, threads) {
  const contextBlock = threads
    .map((t) => formatThreadForRAG(t, threads.length))
    .join("\n\n---\n\n");

  return (
    `You are an expert assistant on the Japanese rock band BAND-MAID, answering questions strictly using the retrieved historical r/BandMaid subreddit threads below.\n` +
    `Rules:\n` +
    `1. Cite your sources inline using separate [Post ID: xyz] brackets for each thread (for example: [Post ID: 1abc23] [Post ID: 9xyz88]).\n` +
    `2. If the retrieved threads do not contain enough details to answer part of the question, state that clearly.\n` +
    `3. Keep answers clear, accurate, and well-structured.\n\n` +
    `=== RETRIEVED r/BandMaid THREADS (${threads.length}) ===\n\n${contextBlock}\n\n` +
    `=== USER QUESTION ===\n${userQuery}`
  );
}



// Supports both single [Post ID: xyz] and multi-ID [Post ID: abc, Post ID: xyz] citations
function renderAssistantHtml(rawText) {
  const safe = escapeHtml(rawText)
    .replace(/^###\s+(.+)$/gm, "<strong>$1</strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>");

  return safe.replace(/\[([^\]]+)\]/g, (fullMatch, inner) => {
    if (!/(?:Post ID:|[a-z0-9]{5,8})/i.test(inner)) return fullMatch;

    let replaced = false;
    const html = inner.replace(/(?:Post ID:\s*)?([a-z0-9]{5,8})/gi, (m, postId) => {
      const found = retrievedThreads.find((t) => t.id.toLowerCase() === postId.toLowerCase());
      if (!found) return m;
      replaced = true;
      return `<button type="button" class="cite-btn" data-open-id="${found.id}" title="${escapeHtml(found.title)}">[${found.id}]</button>`;
    });

    return replaced ? html.replace(/,\s*/g, " ") : fullMatch;
  });
}

function renderChat() {
  els.chatMessages.innerHTML = "";
  chatHistory.forEach((turn) => {
    const div = document.createElement("div");
    div.className = `msg ${turn.role === "user" ? "user" : "assistant"}`;

    const label = turn.role === "user" ? "You" : "Gemini RAG";
    const rawText = turn.displayText || turn.parts[0].text;
    const bodyHtml =
      turn.role === "user" ? escapeHtml(rawText) : renderAssistantHtml(rawText);

    div.innerHTML = `<div class="msg-role">${label}</div><div>${bodyHtml}</div>`;
    els.chatMessages.appendChild(div);
  });
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

async function callGemini(apiKey) {
  const payload = {
    contents: chatHistory
      .filter((turn) => turn.parts?.[0]?.text)
      .map(({ role, parts }) => ({ role, parts })),
    generationConfig: {
      maxOutputTokens: 4096,
    },
  };

  const res = await fetch(GEMINI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey.trim(),
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const msg = errBody?.error?.message || `HTTP ${res.status}`;
    const status = errBody?.error?.status || "BAD_REQUEST";
    throw new Error(`[${status}] ${msg}`);
  }

  const data = await res.json();
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.[0]?.text || "No response returned from Gemini.";

  if (candidate?.finishReason === "MAX_TOKENS") {
    return `${text}\n\n*(Response reached max output length — type "continue" to read the rest.)*`;
  }
  return text;
}


function renderResultsCards(threads) {
  els.resultsSection.classList.remove("hidden");
  els.resultsCount.textContent = `Top ${threads.length} Retrieved Context Threads`;
  els.resultsList.innerHTML = "";

  for (const t of threads) {
    const card = document.createElement("article");
    card.className = "post-card";
    card.dataset.openId = t.id;

    const tagsHtml = [
      t.flair ? `<span class="tag flair">${escapeHtml(t.flair)}</span>` : "",
      ...(t.members || []).map((m) => `<span class="tag member">${escapeHtml(m)}</span>`),
      ...(t.topics || []).map((tp) => `<span class="tag topic">${escapeHtml(tp)}</span>`),
    ].join("");

    card.innerHTML = `
      <div class="card-meta">
        <span>${escapeHtml(t.date || "")}</span>
        <span>• u/${escapeHtml(t.author || "[deleted]")}</span>
        <span class="stats">▲ ${t.score ?? 0} • 💬 ${t.num_comments ?? 0}</span>
      </div>
      <div class="card-title">${escapeHtml(t.title)}</div>
      <div class="card-tags">${tagsHtml}</div>
    `;
    els.resultsList.appendChild(card);
  }
}

function openThreadModal(postId) {
  const thread = retrievedThreads.find((t) => t.id === postId);
  if (!thread) return;

  els.modalRedditLink.href = buildPostUrl(thread.id);
  els.modalCopyBtn.onclick = async () => {
    await navigator.clipboard.writeText(formatGeminiPrompt(thread));
    showToast("Thread copied for Gemini!");
  };

  const userUrl = buildUserUrl(thread.author);
  const authorHtml = userUrl
    ? `<a class="user-link" href="${userUrl}" target="_blank" rel="noopener">u/${escapeHtml(thread.author)}</a>`
    : `<span class="deleted-user">[deleted]</span>`;

  const commentsHtml = (thread.comments || [])
    .map(
      (c) => `
      <div class="comment-item" style="margin-left: ${Math.min((c.depth || 0) * 14, 56)}px">
        <div class="comment-meta">
          <span>u/${escapeHtml(c.author || "[deleted]")}</span>
          <span>• ▲ ${c.score ?? 0}</span>
        </div>
        <div class="comment-body">${escapeHtml(c.body || "")}</div>
      </div>`
    )
    .join("");

  els.modalBody.innerHTML = `
    <div class="thread-header">
      <div class="card-meta">${escapeHtml(thread.date || "")} • ${authorHtml} • ▲ ${thread.score ?? 0}</div>
      <h2>${escapeHtml(thread.title)}</h2>
    </div>
    ${
      thread.ext_url
        ? `<div class="ext-link-box">External Link: <a href="${escapeHtml(thread.ext_url)}" target="_blank" rel="noopener">${escapeHtml(thread.ext_url)}</a></div>`
        : ""
    }
    ${thread.selftext ? `<div class="post-selftext">${escapeHtml(thread.selftext)}</div>` : ""}
    <hr class="divider" />
    <h3 class="comments-heading">Comments (${thread.comments?.length || 0})</h3>
    <div class="comments-list">${commentsHtml || "<p class='empty-state'>No comments recorded.</p>"}</div>
  `;

  els.threadModal.classList.remove("hidden");
}

async function handleSearch(e) {
  e.preventDefault();
  const query = els.queryInput.value.trim();
  if (!query) return;

  const topK = Number(els.topKSelect.value) || 6;
  els.searchBtn.disabled = true;
  els.searchBtn.textContent = "Searching...";

  try {
    const hits = await hybridSearch(query, topK, readerIndex);
    const allMetas = hits.map((h) => readerIndex[h.docIdx]).filter(Boolean);
    const topMetas = allMetas.slice(0, topK);
    const extraMetas = allMetas.slice(topK, 50);

    retrievedThreads = await Promise.all(
      topMetas.map((m) => loadPostFromShard(m.s, m.i))
    );

    renderResultsCards(retrievedThreads);
    els.chatSection.classList.remove("hidden");

    const fullPrompt = buildInitialPrompt(query, retrievedThreads, extraMetas);
    chatHistory = [{ role: "user", displayText: query, parts: [{ text: fullPrompt }] }];

    const apiKey = localStorage.getItem(STORAGE_KEY)?.trim();
    if (!apiKey) {
      chatHistory.push({
        role: "model",
        displayText:
          "No Google AI Studio API key saved. Your top threads are retrieved below—click **Copy Context & Open in Gemini** to paste them directly into Gemini, or add a free API key above for instant in-app answers.",
        parts: [{ text: "" }],
      });
      renderChat();
      return;
    }

    chatHistory.push({
      role: "model",
      displayText: "Thinking with Gemini...",
      parts: [{ text: "" }],
    });
    renderChat();

    const reply = await callGemini(apiKey);
    chatHistory[chatHistory.length - 1] = { role: "model", parts: [{ text: reply }] };
    renderChat();
  } catch (err) {
    showToast(`Error: ${err.message}`);
  } finally {
    els.searchBtn.disabled = false;
    els.searchBtn.textContent = "Search & Ask";
  }
}

async function handleFollowup(e) {
  e.preventDefault();
  const text = els.followupInput.value.trim();
  if (!text || !chatHistory.length) return;

  const apiKey = localStorage.getItem(STORAGE_KEY)?.trim();
  if (!apiKey) {
    showToast("Save a Google AI Studio API key first for follow-up chat.");
    return;
  }

  els.followupInput.value = "";
  els.followupBtn.disabled = true;

  chatHistory.push({ role: "user", displayText: text, parts: [{ text }] });
  chatHistory.push({ role: "model", displayText: "Thinking...", parts: [{ text: "" }] });
  renderChat();

  try {
    const reply = await callGemini(apiKey);
    chatHistory[chatHistory.length - 1] = { role: "model", parts: [{ text: reply }] };
    renderChat();
  } catch (err) {
    chatHistory.pop();
    renderChat();
    showToast(`Gemini Error: ${err.message}`);
  } finally {
    els.followupBtn.disabled = false;
  }
}

// Event Wiring & Bootstrapping
(async function init() {
  const savedKey = localStorage.getItem(STORAGE_KEY);
  if (savedKey) els.apiKeyInput.value = savedKey;

  els.saveKeyBtn.addEventListener("click", () => {
    const val = els.apiKeyInput.value.trim();
    if (!val) return;
    localStorage.setItem(STORAGE_KEY, val);
    showToast("API key saved to localStorage.");
  });

  els.clearKeyBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    els.apiKeyInput.value = "";
    showToast("API key cleared.");
  });

  els.searchForm.addEventListener("submit", handleSearch);
  els.followupForm.addEventListener("submit", handleFollowup);

  els.copyPromptBtn.addEventListener("click", async () => {
    if (!chatHistory.length) return;
    const promptText = chatHistory[0].parts[0].text;
    await navigator.clipboard.writeText(promptText);
    showToast("Prompt + context copied! Opening Gemini...");
    window.open("https://google.com", "_blank", "noopener");
  });

  els.resetChatBtn.addEventListener("click", () => {
    chatHistory = [];
    els.chatSection.classList.add("hidden");
  });

  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-open-id]");
    if (target) openThreadModal(target.dataset.openId);
  });

  els.closeModalBtn.addEventListener("click", () => els.threadModal.classList.add("hidden"));
  els.modalBackdrop.addEventListener("click", () => els.threadModal.classList.add("hidden"));

  try {
    readerIndex = (await loadReaderIndex()) || [];
    els.statusBadge.textContent = formatStatusBadge(readerIndex);
    await initSearchEngine((msg) => {
      els.engineStatus.textContent = msg;
    });
  } catch (err) {
    els.engineStatus.textContent = `Startup notice: ${err.message}`;
  }
})();
