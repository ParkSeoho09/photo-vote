const CATS = [
  { key: "solo", label: "1명" },
  { key: "small", label: "2~5명" },
  { key: "large", label: "6명 이상" },
  { key: "none", label: "기타" },
];
const CAT_LABEL = Object.fromEntries(CATS.map((c) => [c.key, c.label]));
const $ = (s) => document.querySelector(s);

let photos = []; // 지금 회차의 사진 (no = 회차 안 번호)
let round = { id: 1, maxPicks: null };
let rounds = [];
let current = null; // 보고 있는 카테고리
const picked = new Set(); // photo id
let lastVoted = new Set();
let viewerId = null;
let detailData = null; // 자세히 보기에 띄운 회차의 전체 순위

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}

const roundName = (r) => (r.id === 1 ? "1차 투표" : `${r.id}차 재투표`);

function show(view) {
  for (const v of ["vote", "result", "detail"]) $(`#${v}-view`).hidden = v !== view;
  $("#tabs").hidden = view !== "vote";
  $("footer").hidden = view !== "vote";
  window.scrollTo({ top: 0 });
}

function renderHeader() {
  $("#round-badge").textContent = round.id === 1 ? "" : roundName(round);
  const intro = $("#intro");
  intro.replaceChildren();
  if (round.id === 1) {
    intro.append("마음에 드는 사진을 개수 제한 없이 고르고 ");
  } else {
    intro.append(`${round.sourceRound}차에서 ${round.threshold}표 이상 받은 사진 ${photos.length}장으로 다시 투표해요. `);
    intro.append(round.maxPicks ? `한 사람당 최대 ${round.maxPicks}장까지 고르고 ` : "개수 제한 없이 고르고 ");
  }
  const b = document.createElement("b");
  b.textContent = "제출";
  intro.append(b, "을 누르세요.");
}

function renderTabs() {
  const nav = $("#tabs");
  nav.replaceChildren();
  const avail = CATS.filter((c) => photos.some((p) => p.category === c.key));
  if (!avail.some((c) => c.key === current)) current = avail[0]?.key ?? null;
  for (const c of avail) {
    const n = photos.filter((p) => p.category === c.key).length;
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
    b.onclick = () => { current = c.key; renderTabs(); renderGrid(); };
    nav.append(b);
  }
}

function full() {
  return round.maxPicks != null && picked.size >= round.maxPicks;
}

function paintCell(cell, id) {
  const on = picked.has(id);
  cell.classList.toggle("on", on);
  cell.classList.toggle("locked", !on && full());
  cell.setAttribute("aria-checked", String(on));
  cell.querySelector(".check").textContent = on ? "✓" : "";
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
    cell.className = "cell";
    cell.dataset.id = p.id;
    cell.tabIndex = 0;
    cell.setAttribute("role", "checkbox");
    cell.setAttribute("aria-label", `사진 ${p.no}번`);
    const img = document.createElement("img");
    img.src = `/thumbs/${p.file}`;
    img.loading = "lazy";
    img.alt = `사진 ${p.no}번`;
    const no = document.createElement("span");
    no.className = "no";
    no.textContent = `#${p.no}`;
    const check = document.createElement("span");
    check.className = "check";
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.className = "zoom";
    zoom.title = "크게 보기";
    zoom.textContent = "⤢";
    zoom.onclick = (e) => { e.stopPropagation(); openViewer(p.id, true); };
    cell.append(img, no, check, zoom);
    cell.onclick = () => toggle(p.id);
    cell.onkeydown = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(p.id); } };
    paintCell(cell, p.id);
    grid.append(cell);
  }
}

function toggle(id) {
  if (picked.has(id)) {
    picked.delete(id);
  } else {
    if (full()) {
      toast(`최대 ${round.maxPicks}장까지 고를 수 있어요. 다른 사진을 빼고 골라주세요.`);
      return;
    }
    picked.add(id);
  }
  updateBar();
  renderTabs();
  for (const cell of $("#grid").children) if (cell.dataset.id) paintCell(cell, Number(cell.dataset.id));
  if (viewerId === id) $("#viewer-pick").textContent = picked.has(id) ? "선택 취소" : "선택";
}

function updateBar() {
  $("#count").textContent = round.maxPicks ? `${picked.size}/${round.maxPicks}장 선택` : `${picked.size}장 선택`;
  $("#submit").disabled = picked.size === 0;
  $("#clear").disabled = picked.size === 0;
}

function openViewer(id, canPick) {
  viewerId = id;
  const p = photos.find((x) => x.id === id) || detailData?.ranking.find((x) => x.id === id);
  if (!p) return;
  $("#viewer-img").src = `/photos/${p.file}`;
  $("#viewer-img").alt = `사진 ${p.no}번`;
  $("#viewer-pick").hidden = !canPick;
  $("#viewer-pick").textContent = picked.has(id) ? "선택 취소" : "선택";
  $("#viewer").showModal();
}

function showResult(data) {
  show("result");
  const top = Math.min(30, data.total ?? data.ranking.length);
  $("#result-title").textContent = `${roundName(rounds.find((r) => r.id === data.round) || round)} 결과 TOP ${top}`;
  $("#result-meta").textContent =
    `지금까지 ${data.voters}명이 투표했어요. 표가 같으면 번호가 앞인 사진이 더 높은 순위예요.`;
  const ol = $("#ranking");
  ol.replaceChildren();
  for (const r of data.ranking) {
    const li = document.createElement("li");
    if (r.rank <= 3) li.className = `r${r.rank}`;
    const img = document.createElement("img");
    img.src = `/thumbs/${r.file}`;
    img.alt = `${r.rank}위 사진 ${r.no}번`;
    img.loading = "lazy";
    img.onclick = () => openViewer(r.id, false);
    const meta = document.createElement("div");
    meta.className = "meta";
    const rank = document.createElement("span");
    rank.className = "rank";
    rank.textContent = `${r.rank}위`;
    const no = document.createElement("span");
    no.textContent = `#${r.no}`;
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
}

// ---------- 자세히 보기 ----------

function renderRoundSelect(selected) {
  const sel = $("#round-select");
  sel.replaceChildren();
  for (const r of rounds) {
    const o = document.createElement("option");
    o.value = r.id;
    o.textContent = r.id === 1 ? `1차 투표 (${r.size}장)` : `${r.id}차 재투표 (${r.sourceRound}차 ${r.threshold}표 이상, ${r.size}장)`;
    if (r.id === selected) o.selected = true;
    sel.append(o);
  }
}

async function openDetail(roundId = round.id) {
  try {
    const res = await fetch(`/api/ranking?round=${roundId}&all=1`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    detailData = data;
  } catch (e) {
    toast(e.message || "표수를 불러오지 못했어요.");
    return;
  }
  show("detail");
  renderRoundSelect(roundId);
  $("#detail-meta").textContent = `${detailData.voters}명 투표 · 사진 ${detailData.total}장`;
  const tbody = $("#detail-table tbody");
  tbody.replaceChildren();
  for (const r of detailData.ranking) {
    const tr = document.createElement("tr");
    tr.dataset.votes = r.votes;
    const cells = [
      `${r.rank}위`, null, `#${r.no}` + (detailData.round !== 1 ? ` (원래 #${r.id})` : ""),
      CAT_LABEL[r.category] ?? "", null,
    ];
    cells.forEach((text, i) => {
      const td = document.createElement("td");
      if (i === 1) {
        const img = document.createElement("img");
        img.src = `/thumbs/${r.file}`;
        img.alt = `사진 ${r.no}번`;
        img.loading = "lazy";
        img.onclick = () => openViewer(r.id, false);
        td.append(img);
      } else if (i === 4) {
        td.className = "num";
        const b = document.createElement("span");
        b.className = "votes-big";
        b.textContent = `${r.votes}표`;
        td.append(b);
      } else {
        td.textContent = text;
      }
      tr.append(td);
    });
    tbody.append(tr);
  }
  const isCurrent = detailData.round === round.id;
  $("#revote-form").hidden = !isCurrent;
  $("#revote-from").textContent = isCurrent ? `${roundName(round)}의 표수를 기준으로 새 재투표를 만들어요.` : "";
  updatePreview();
}

function readForm() {
  const threshold = Number($("#threshold").value);
  const limited = document.querySelector('input[name="limit"]:checked').value === "some";
  const maxPicks = limited ? Number($("#max-picks").value) : null;
  return { threshold, limited, maxPicks };
}

function updatePreview() {
  if (!detailData) return;
  const { threshold, limited, maxPicks } = readForm();
  $("#max-wrap").hidden = !limited;
  const p = $("#revote-preview");
  const btn = $("#revote");
  let msg = "";
  let ok = true;
  if (!Number.isInteger(threshold) || threshold < 1) {
    msg = "기준 표수는 1 이상의 정수로 입력해 주세요.";
    ok = false;
  } else if (limited && (!Number.isInteger(maxPicks) || maxPicks < 1)) {
    msg = "표수 제한은 1 이상의 정수로 입력해 주세요.";
    ok = false;
  }
  const n = detailData.ranking.filter((r) => r.votes >= threshold).length;
  for (const tr of $("#detail-table tbody").children) tr.classList.toggle("hit", ok && Number(tr.dataset.votes) >= threshold);
  if (ok) {
    if (n < 2) {
      msg = `${threshold}표 이상인 사진이 ${n}장이라 재투표를 할 수 없어요. 기준을 낮춰 주세요.`;
      ok = false;
    } else {
      msg = `${threshold}표 이상인 사진 ${n}장(표시된 줄)을 1번부터 다시 번호를 매겨 재투표해요. ` +
        (limited ? `한 사람당 최대 ${Math.min(maxPicks, n)}장까지 고를 수 있어요.` : "고를 수 있는 사진 수는 제한 없어요.");
    }
  }
  p.textContent = msg;
  p.classList.toggle("bad", !ok);
  btn.disabled = !ok;
}

async function startRevote(e) {
  e.preventDefault();
  const { threshold, maxPicks } = readForm();
  const btn = $("#revote");
  btn.disabled = true;
  btn.textContent = "재투표 만드는 중…";
  try {
    const res = await fetch("/api/revote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: round.id, threshold, maxPicks }),
    });
    const data = await res.json();
    if (res.status === 409) {
      toast(data.error);
      await loadState();
      show("vote");
      return;
    }
    if (!res.ok) throw new Error(data.error || "재투표를 만들지 못했어요.");
    applyState(data);
    show("vote");
    toast(`${roundName(round)}가 시작됐어요! 사진 ${photos.length}장`);
  } catch (err) {
    toast(err.message || "재투표를 만들지 못했어요.");
  } finally {
    btn.textContent = "재투표";
    updatePreview();
  }
}

// ---------- 제출 / 상태 ----------

async function submit() {
  if (!picked.size) return;
  const btn = $("#submit");
  btn.disabled = true;
  btn.textContent = "제출 중…";
  try {
    const res = await fetch("/api/vote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ round: round.id, ids: [...picked] }),
    });
    const data = await res.json();
    if (res.status === 409) {
      toast(data.error);
      await loadState();
      return;
    }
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
    const res = await fetch(`/api/ranking?round=${round.id}`);
    showResult(await res.json());
  } catch {
    toast("순위를 불러오지 못했어요.");
  }
}

function applyState(data) {
  const changed = data.round.id !== round.id;
  round = data.round;
  rounds = data.rounds;
  photos = data.photos;
  if (changed) {
    picked.clear();
    lastVoted = new Set();
  }
  for (const id of [...picked]) if (!photos.some((p) => p.id === id)) picked.delete(id);
  renderHeader();
  renderTabs();
  renderGrid();
  updateBar();
}

async function loadState() {
  const res = await fetch("/api/state");
  if (!res.ok) throw new Error("load");
  applyState(await res.json());
}

async function init() {
  $("#submit").onclick = submit;
  $("#clear").onclick = () => { picked.clear(); updateBar(); renderTabs(); renderGrid(); };
  $("#see").onclick = seeRanking;
  $("#back").onclick = () => { show("vote"); renderTabs(); renderGrid(); };
  $("#detail").onclick = () => openDetail(round.id);
  $("#detail-back").onclick = () => { show("vote"); renderTabs(); renderGrid(); };
  $("#round-select").onchange = (e) => openDetail(Number(e.target.value));
  $("#revote-form").addEventListener("input", updatePreview);
  $("#revote-form").addEventListener("change", updatePreview);
  $("#revote-form").addEventListener("submit", startRevote);
  $("#viewer-close").onclick = () => $("#viewer").close();
  $("#viewer-pick").onclick = () => { if (viewerId != null) toggle(viewerId); };
  $("#viewer").addEventListener("close", () => { viewerId = null; });
  $("#viewer").addEventListener("click", (e) => { if (e.target === $("#viewer")) $("#viewer").close(); });
  try {
    await loadState();
  } catch {
    $("#grid").textContent = "사진을 불러오지 못했어요. 새로고침해 주세요.";
  }
}
init();
