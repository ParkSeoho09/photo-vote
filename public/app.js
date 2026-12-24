const CATS = [
  { key: "solo", label: "1명" },
  { key: "small", label: "2~5명" },
  { key: "large", label: "6명 이상" },
  { key: "none", label: "기타" },
];
const $ = (s) => document.querySelector(s);
let photos = [];
let current = "solo";
const picked = new Set();
let lastVoted = new Set();
let viewerId = null;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2200);
}

function renderTabs() {
  const nav = $("#tabs");
  nav.replaceChildren();
  for (const c of CATS) {
    const n = photos.filter((p) => p.category === c.key).length;
    if (!n) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(c.key === current));
    b.append(c.label);
    const s = document.createElement("span");
    s.className = "n";
    const sel = photos.filter((p) => p.category === c.key && picked.has(p.id)).length;
    s.textContent = sel ? `${sel}/${n}` : String(n);
    b.append(s);
    b.onclick = () => { current = c.key; showVote(); renderTabs(); renderGrid(); };
    nav.append(b);
  }
}

function renderGrid() {
  const grid = $("#grid");
  grid.replaceChildren();
  const list = photos.filter((p) => p.category === current);
  if (!list.length) {
    const e = document.createElement("p");
    e.className = "empty";
    e.textContent = "사진이 없어요.";
    grid.append(e);
    return;
  }
  for (const p of list) {
    const cell = document.createElement("div");
    cell.className = "cell" + (picked.has(p.id) ? " on" : "");
    cell.tabIndex = 0;
    cell.setAttribute("role", "checkbox");
    cell.setAttribute("aria-checked", String(picked.has(p.id)));
    cell.setAttribute("aria-label", `사진 ${p.id}번`);
    const img = document.createElement("img");
    img.src = `/thumbs/${p.file}`;
    img.loading = "lazy";
    img.alt = `사진 ${p.id}번`;
    const no = document.createElement("span");
    no.className = "no";
    no.textContent = `#${p.id}`;
    const check = document.createElement("span");
    check.className = "check";
    check.textContent = picked.has(p.id) ? "✓" : "";
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.className = "zoom";
    zoom.title = "크게 보기";
    zoom.textContent = "⤢";
    zoom.onclick = (e) => { e.stopPropagation(); openViewer(p.id); };
    cell.append(img, no, check, zoom);
    cell.onclick = () => toggle(p.id);
    cell.onkeydown = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(p.id); } };
    grid.append(cell);
  }
}

function toggle(id) {
  picked.has(id) ? picked.delete(id) : picked.add(id);
  updateBar();
  renderTabs();
  const cell = [...$("#grid").children].find((c) => c.getAttribute("aria-label") === `사진 ${id}번`);
  if (cell) {
    const on = picked.has(id);
    cell.classList.toggle("on", on);
    cell.setAttribute("aria-checked", String(on));
    cell.querySelector(".check").textContent = on ? "✓" : "";
  }
  if (viewerId === id) $("#viewer-pick").textContent = picked.has(id) ? "선택 취소" : "선택";
}

function updateBar() {
  $("#count").textContent = `${picked.size}장 선택`;
  $("#submit").disabled = picked.size === 0;
  $("#clear").disabled = picked.size === 0;
}

function openViewer(id) {
  viewerId = id;
  const p = photos.find((x) => x.id === id);
  $("#viewer-img").src = `/photos/${p.file}`;
  $("#viewer-img").alt = `사진 ${id}번`;
  $("#viewer-pick").hidden = !$("#result-view").hidden;
  $("#viewer-pick").textContent = picked.has(id) ? "선택 취소" : "선택";
  $("#viewer").showModal();
}

function showVote() {
  $("#vote-view").hidden = false;
  $("#result-view").hidden = true;
  $("#tabs").hidden = false;
  $("footer").hidden = false;
}

function showResult(data) {
  $("#vote-view").hidden = true;
  $("#result-view").hidden = false;
  $("#tabs").hidden = true;
  $("footer").hidden = true;
  $("#result-meta").textContent =
    `지금까지 ${data.voters}명이 투표했어요. 표가 같으면 번호가 앞인 사진이 더 높은 순위예요.`;
  const ol = $("#ranking");
  ol.replaceChildren();
  for (const r of data.ranking) {
    const li = document.createElement("li");
    if (r.rank <= 3) li.className = `r${r.rank}`;
    const img = document.createElement("img");
    img.src = `/thumbs/${r.file}`;
    img.alt = `${r.rank}위 사진 ${r.id}번`;
    img.loading = "lazy";
    img.onclick = () => openViewer(r.id);
    const meta = document.createElement("div");
    meta.className = "meta";
    const rank = document.createElement("span");
    rank.className = "rank";
    rank.textContent = `${r.rank}위`;
    const no = document.createElement("span");
    no.textContent = `#${r.id}`;
    meta.append(rank, no);
    if (lastVoted.has(r.id)) {
      const m = document.createElement("span");
      m.className = "mine";
      m.textContent = "내가 고름";
      meta.append(m);
    }
    const v = document.createElement("span");
    v.className = "votes";
    v.textContent = `${r.votes}표`;
    meta.append(v);
    li.append(img, meta);
    ol.append(li);
  }
  window.scrollTo({ top: 0 });
}

async function submit() {
  if (!picked.size) return;
  const btn = $("#submit");
  btn.disabled = true;
  btn.textContent = "제출 중…";
  try {
    const res = await fetch("/api/vote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [...picked] }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "제출하지 못했어요.");
    lastVoted = new Set(picked);
    picked.clear();
    updateBar();
    renderTabs();
    renderGrid();
    showResult(data);
    toast(`${data.counted}장에 투표했어요!`);
  } catch (e) {
    toast(e.message || "제출하지 못했어요. 다시 시도해 주세요.");
  } finally {
    btn.textContent = "제출";
    updateBar();
  }
}

async function seeRanking() {
  try {
    const res = await fetch("/api/ranking");
    showResult(await res.json());
  } catch {
    toast("순위를 불러오지 못했어요.");
  }
}

async function init() {
  $("#submit").onclick = submit;
  $("#clear").onclick = () => { picked.clear(); updateBar(); renderTabs(); renderGrid(); };
  $("#see").onclick = seeRanking;
  $("#back").onclick = () => { showVote(); renderTabs(); renderGrid(); };
  $("#viewer-close").onclick = () => $("#viewer").close();
  $("#viewer-pick").onclick = () => { if (viewerId != null) toggle(viewerId); };
  $("#viewer").addEventListener("close", () => { viewerId = null; });
  $("#viewer").addEventListener("click", (e) => { if (e.target === $("#viewer")) $("#viewer").close(); });
  try {
    const res = await fetch("/api/photos");
    photos = await res.json();
  } catch {
    $("#grid").textContent = "사진을 불러오지 못했어요. 새로고침해 주세요.";
    return;
  }
  renderTabs();
  renderGrid();
  updateBar();
}
init();
