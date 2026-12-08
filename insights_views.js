import { MEMBERS, buildUserUrl } from "./data.js";

export async function loadDiscography() {
  const res = await fetch("discography.json");
  if (!res.ok) throw new Error("Failed to load discography.json");
  const disco = await res.json();

  const major = disco
    .filter((d) => d.type === "Album" || d.type === "EP")
    .sort((a, b) => a.ts - b.ts);

  const eras = major.map((item, idx) => {
    const nextItem = major[idx + 1];
    const endDate = nextItem
      ? new Date((nextItem.ts - 86400) * 1000).toISOString().slice(0, 10)
      : "Present";
    return {
      title: item.title,
      type: item.type,
      releaseDate: item.date,
      endDate,
      startTs: item.ts,
      endTs: nextItem ? nextItem.ts - 1 : Infinity
    };
  });

  const singles = disco
    .filter((d) => d.type === "Single")
    .sort((a, b) => a.ts - b.ts);

  return { eras, singles };
}

function clearTimelineChips() {
  document.querySelectorAll(".spike-bar.active, .era-row .chip.selected").forEach((el) => {
    el.classList.remove("active", "selected");
  });
}

function renderTimelinePosts(label, posts, createPostCard) {
  document.getElementById("timeline-label").textContent = label;
  const list = document.getElementById("timeline-posts");
  list.innerHTML = "";
  posts.forEach((p) => list.appendChild(createPostCard(p)));
}

export function initTimeline(allPosts, eras, singles, createPostCard) {
  const monthCounts = {};
  allPosts.forEach((p) => {
    const ym = (p.date || "").slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) monthCounts[ym] = (monthCounts[ym] || 0) + 1;
  });

  const months = Object.keys(monthCounts).sort();
  const maxVal = Math.max(...Object.values(monthCounts), 1);
  const chart = document.getElementById("spike-chart");

  months.forEach((ym) => {
    const count = monthCounts[ym];
    const bar = document.createElement("div");
    bar.className = "spike-bar";
    bar.style.height = `${Math.max(8, Math.round((count / maxVal) * 100))}%`;
    bar.title = `${ym}: ${count} posts`;
    bar.onclick = () => {
      clearTimelineChips();
      bar.classList.add("active");
      const matches = allPosts
        .filter((p) => (p.date || "").startsWith(ym))
        .sort((a, b) => (b.score || 0) - (a.score || 0));
      renderTimelinePosts(`Month: ${ym} (${matches.length} posts)`, matches.slice(0, 30), createPostCard);
    };
    chart.appendChild(bar);
  });

  const eraWrap = document.getElementById("era-pills");
  const activeEras = eras.filter((e) => e.endTs >= 1435795200);
  activeEras.forEach((era, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = `${era.title} (${era.releaseDate.slice(0, 4)})`;
    btn.onclick = () => {
      clearTimelineChips();
      btn.classList.add("selected");
      const matches = allPosts
        .filter((p) => (p.created_utc || 0) >= era.startTs && (p.created_utc || 0) <= era.endTs)
        .sort((a, b) => (b.score || 0) - (a.score || 0));
      renderTimelinePosts(
        `${era.title} [${era.type}] (${era.releaseDate} → ${era.endDate}) — Top 30 of ${matches.length.toLocaleString()}`,
        matches.slice(0, 30),
        createPostCard
      );
    };
    eraWrap.appendChild(btn);
    if (idx === activeEras.length - 1) btn.click();
  });

  const singleWrap = document.getElementById("single-pills");
  const WINDOW_SEC = 14 * 86400;
  singles
    .filter((s) => s.ts + WINDOW_SEC >= 1435795200)
    .forEach((single) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = `${single.title} (${single.date.slice(0, 7)})`;
      btn.onclick = () => {
        clearTimelineChips();
        btn.classList.add("selected");
        const matches = allPosts
          .filter((p) => {
            const ts = p.created_utc || 0;
            return ts >= single.ts - WINDOW_SEC && ts <= single.ts + WINDOW_SEC;
          })
          .sort((a, b) => (b.score || 0) - (a.score || 0));
        renderTimelinePosts(
          `Single: "${single.title}" (${single.date} ±14d) — ${matches.length} threads`,
          matches.slice(0, 30),
          createPostCard
        );
      };
      singleWrap.appendChild(btn);
    });
}

export function initMemberSpotlights(allPosts, createPostCard) {
  const selWrap = document.getElementById("spotlight-selector");
  MEMBERS.forEach((member, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = member;
    btn.onclick = () => {
      selWrap.querySelectorAll(".chip").forEach((c) => c.classList.remove("selected"));
      btn.classList.add("selected");
      renderMemberDossier(allPosts, member, createPostCard);
    };
    selWrap.appendChild(btn);
    if (idx === 0) btn.click();
  });
}

function renderMemberDossier(allPosts, member, createPostCard) {
  const memberPosts = allPosts.filter((p) => (p.tags?.members || []).includes(member));
  const topAll = [...memberPosts].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 8);
  const topGear = memberPosts
    .filter((p) => (p.tags?.topics || []).includes("Gear / Equipment"))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 6);
  const topInterviews = memberPosts
    .filter((p) => (p.tags?.topics || []).includes("Translation / Interview"))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 6);

  document.getElementById("member-dashboard").innerHTML = `
    <div class="filters-panel">
      <h3 class="section-title">${member} — ${memberPosts.length.toLocaleString()} Total Mentions</h3>
      <p class="muted-sub">Top-voted highlights, gear breakdowns, and translated interviews.</p>
    </div>
    <div class="spotlight-cols">
      <div><h4 class="comments-heading">🔥 Top ${member} Moments</h4><div id="sp-top" class="post-list"></div></div>
      <div><h4 class="comments-heading">🌐 ${member} Interviews &amp; Translations</h4><div id="sp-int" class="post-list"></div></div>
      <div><h4 class="comments-heading">🎛️ ${member} Gear &amp; Equipment</h4><div id="sp-gear" class="post-list"></div></div>
    </div>`;

  topAll.forEach((p) => document.getElementById("sp-top").appendChild(createPostCard(p)));
  topInterviews.forEach((p) => document.getElementById("sp-int").appendChild(createPostCard(p)));
  topGear.forEach((p) => document.getElementById("sp-gear").appendChild(createPostCard(p)));
}

export function initHallOfFame(allPosts, openThread, escapeHtml, renderAuthorHtml) {
  const userStats = {};
  const translatorStats = {};

  allPosts.forEach((p) => {
    if (!p.author || p.author === "[deleted]" || p.author === "[removed]") return;
    if (!userStats[p.author]) userStats[p.author] = { posts: 0, score: 0 };
    userStats[p.author].posts += 1;
    userStats[p.author].score += p.score || 0;

    if ((p.tags?.topics || []).includes("Translation / Interview")) {
      if (!translatorStats[p.author]) translatorStats[p.author] = { posts: 0, score: 0, sample: p };
      translatorStats[p.author].posts += 1;
      translatorStats[p.author].score += p.score || 0;
      if ((p.score || 0) > (translatorStats[p.author].sample.score || 0)) {
        translatorStats[p.author].sample = p;
      }
    }
  });

  const transEl = document.getElementById("hof-translators");
  Object.entries(translatorStats)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 10)
    .forEach(([author, st], i) => {
      const row = document.createElement("div");
      row.className = "lb-item";
      row.onclick = () => openThread(st.sample);
      row.innerHTML = `<div><span class="lb-rank">#${i + 1}</span> ${renderAuthorHtml(author)}</div><div class="lb-metric">${st.posts} translations • ▲ ${st.score.toLocaleString()}</div>`;
      transEl.appendChild(row);
    });

  const debEl = document.getElementById("hof-debated");
  allPosts
    .filter((p) => (p.comment_count || 0) >= 40)
    .sort((a, b) => b.comment_count / Math.max(b.score, 1) - a.comment_count / Math.max(a.score, 1))
    .slice(0, 10)
    .forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "lb-item";
      row.onclick = () => openThread(p);
      row.innerHTML = `<div><span class="lb-rank">#${i + 1}</span> ${escapeHtml(p.title)}</div><div class="lb-metric">💬 ${p.comment_count} / ▲ ${p.score}</div>`;
      debEl.appendChild(row);
    });

  const usersEl = document.getElementById("hof-contributors");
  Object.entries(userStats)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 12)
    .forEach(([author, st], i) => {
      const row = document.createElement("div");
      row.className = "lb-item";
      const uUrl = buildUserUrl(author);
      if (uUrl) row.onclick = () => window.open(uUrl, "_blank", "noopener");
      row.innerHTML = `<div><span class="lb-rank">#${i + 1}</span> ${renderAuthorHtml(author)}</div><div class="lb-metric">${st.posts} posts • ▲ ${st.score.toLocaleString()}</div>`;
      usersEl.appendChild(row);
    });
}
