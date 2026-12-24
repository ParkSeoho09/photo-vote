// 사진 투표 서버 (Cloudflare Workers + D1)
// 1차 투표는 기존 votes/meta 테이블을 그대로 쓰고, 재투표(2차부터)는 rounds/round_* 테이블에 저장합니다.
import photos from "../public/photos.json";

const byId = new Map(photos.map((p) => [p.id, p]));
let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    // 1차 투표 (기존 테이블, 그대로 유지)
    db.prepare("CREATE TABLE IF NOT EXISTS votes (photo_id INTEGER PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)"),
    // 재투표
    db.prepare(`CREATE TABLE IF NOT EXISTS rounds (
      id INTEGER PRIMARY KEY, source_round INTEGER NOT NULL, threshold INTEGER NOT NULL,
      max_picks INTEGER, created_at TEXT NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS round_photos (
      round_id INTEGER NOT NULL, no INTEGER NOT NULL, photo_id INTEGER NOT NULL,
      PRIMARY KEY (round_id, no))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS round_votes (
      round_id INTEGER NOT NULL, photo_id INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (round_id, photo_id))`),
    db.prepare("CREATE TABLE IF NOT EXISTS round_voters (round_id INTEGER PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)"),
  ]);
  schemaReady = true;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function listRounds(db) {
  const { results } = await db.prepare(
    "SELECT r.id, r.source_round, r.threshold, r.max_picks, r.created_at, COUNT(p.no) AS size " +
      "FROM rounds r LEFT JOIN round_photos p ON p.round_id = r.id GROUP BY r.id ORDER BY r.id",
  ).all();
  const first = { id: 1, sourceRound: null, threshold: null, maxPicks: null, createdAt: null, size: photos.length };
  return [
    first,
    ...results.map((r) => ({
      id: r.id, sourceRound: r.source_round, threshold: r.threshold,
      maxPicks: r.max_picks, createdAt: r.created_at, size: r.size,
    })),
  ];
}

// 한 회차의 사진(회차 안 번호 포함)을 번호 순으로 돌려줍니다. 1차는 원래 번호 그대로입니다.
async function roundPhotos(db, roundId) {
  if (roundId === 1) return photos.map((p) => ({ ...p, no: p.id }));
  const { results } = await db.prepare(
    "SELECT no, photo_id FROM round_photos WHERE round_id = ? ORDER BY no",
  ).bind(roundId).all();
  return results.filter((r) => byId.has(r.photo_id)).map((r) => ({ ...byId.get(r.photo_id), no: r.no }));
}

async function roundVotes(db, roundId) {
  if (roundId === 1) {
    const [v, m] = await db.batch([
      db.prepare("SELECT photo_id, count FROM votes"),
      db.prepare("SELECT v FROM meta WHERE k = 'voters'"),
    ]);
    return { votes: new Map(v.results.map((r) => [r.photo_id, r.count])), voters: m.results[0]?.v ?? 0 };
  }
  const [v, m] = await db.batch([
    db.prepare("SELECT photo_id, count FROM round_votes WHERE round_id = ?").bind(roundId),
    db.prepare("SELECT v FROM round_voters WHERE round_id = ?").bind(roundId),
  ]);
  return { votes: new Map(v.results.map((r) => [r.photo_id, r.count])), voters: m.results[0]?.v ?? 0 };
}

// 표가 많은 순, 같으면 회차 안 번호가 앞인 사진이 먼저. 순위는 겹치지 않습니다.
async function ranking(db, roundId, limit) {
  const [list, { votes, voters }] = await Promise.all([roundPhotos(db, roundId), roundVotes(db, roundId)]);
  const ranked = list
    .map((p) => ({ ...p, votes: votes.get(p.id) ?? 0 }))
    .sort((a, b) => b.votes - a.votes || a.no - b.no)
    .map((p, i) => ({ rank: i + 1, ...p }));
  return { round: roundId, voters, total: ranked.length, ranking: limit ? ranked.slice(0, limit) : ranked };
}

async function currentRoundInfo(db) {
  const rounds = await listRounds(db);
  return { rounds, current: rounds[rounds.length - 1] };
}

async function readBody(req) {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

async function vote(req, db) {
  const body = await readBody(req);
  if (!body || !Array.isArray(body.ids)) return json({ error: "ids 배열이 필요합니다." }, 400);
  const { current } = await currentRoundInfo(db);
  const roundId = body.round == null ? current.id : Number(body.round);
  if (roundId !== current.id) {
    return json({ error: "새 재투표가 시작됐어요. 화면을 새로 불러올게요.", code: "round_changed", round: current.id }, 409);
  }
  const inRound = new Set((await roundPhotos(db, roundId)).map((p) => p.id));
  const ids = [...new Set(body.ids.map(Number))].filter((n) => inRound.has(n));
  if (ids.length === 0) return json({ error: "사진을 한 장 이상 선택해 주세요." }, 400);
  if (current.maxPicks && ids.length > current.maxPicks) {
    return json({ error: `이번 투표는 최대 ${current.maxPicks}장까지 고를 수 있어요.` }, 400);
  }

  // batch는 한 트랜잭션으로 실행되어 동시에 투표해도 표가 사라지지 않습니다.
  if (roundId === 1) {
    const up = db.prepare(
      "INSERT INTO votes (photo_id, count) VALUES (?, 1) ON CONFLICT(photo_id) DO UPDATE SET count = count + 1",
    );
    await db.batch([
      ...ids.map((id) => up.bind(id)),
      db.prepare("INSERT INTO meta (k, v) VALUES ('voters', 1) ON CONFLICT(k) DO UPDATE SET v = v + 1"),
    ]);
  } else {
    const up = db.prepare(
      "INSERT INTO round_votes (round_id, photo_id, count) VALUES (?, ?, 1) " +
        "ON CONFLICT(round_id, photo_id) DO UPDATE SET count = count + 1",
    );
    await db.batch([
      ...ids.map((id) => up.bind(roundId, id)),
      db.prepare(
        "INSERT INTO round_voters (round_id, v) VALUES (?, 1) ON CONFLICT(round_id) DO UPDATE SET v = v + 1",
      ).bind(roundId),
    ]);
  }
  return json({ ok: true, counted: ids.length, ...(await ranking(db, roundId, 30)) });
}

async function revote(req, db) {
  const body = await readBody(req);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);
  const threshold = Number(body.threshold);
  if (!Number.isInteger(threshold) || threshold < 1) return json({ error: "기준 표수는 1 이상의 정수로 입력해 주세요." }, 400);
  let maxPicks = null;
  if (body.maxPicks != null && body.maxPicks !== "") {
    maxPicks = Number(body.maxPicks);
    if (!Number.isInteger(maxPicks) || maxPicks < 1) return json({ error: "표수 제한은 1 이상의 정수로 입력해 주세요." }, 400);
  }
  const { current } = await currentRoundInfo(db);
  const from = body.from == null ? current.id : Number(body.from);
  if (from !== current.id) {
    return json({ error: "그사이 다른 재투표가 시작됐어요. 화면을 새로 불러올게요.", code: "round_changed", round: current.id }, 409);
  }

  // 기준 표수 이상인 사진만, 지금 순위 순서대로 1번부터 다시 번호를 매깁니다.
  const { ranking: ranked } = await ranking(db, from, 0);
  const picked = ranked.filter((p) => p.votes >= threshold);
  if (picked.length < 2) {
    return json({ error: `${threshold}표 이상인 사진이 ${picked.length}장뿐이라 재투표를 할 수 없어요. 기준을 낮춰 주세요.` }, 400);
  }
  if (maxPicks && maxPicks >= picked.length) maxPicks = null; // 사진 수보다 크면 제한 없음과 같음

  const newId = from + 1;
  const ins = db.prepare("INSERT INTO round_photos (round_id, no, photo_id) VALUES (?, ?, ?)");
  try {
    await db.batch([
      db.prepare(
        "INSERT INTO rounds (id, source_round, threshold, max_picks, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(newId, from, threshold, maxPicks, new Date().toISOString()),
      ...picked.map((p, i) => ins.bind(newId, i + 1, p.id)),
    ]);
  } catch (e) {
    // 두 사람이 동시에 누르면 한쪽만 만들어집니다.
    if (String(e).includes("UNIQUE") || String(e).includes("constraint")) {
      return json({ error: "다른 사람이 먼저 재투표를 시작했어요. 화면을 새로 불러올게요.", code: "round_changed" }, 409);
    }
    throw e;
  }
  return json({ ok: true, ...(await state(db)) });
}

async function state(db) {
  const { rounds, current } = await currentRoundInfo(db);
  return { round: current, rounds, photos: await roundPhotos(db, current.id) };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      await ensureSchema(env.DB);
      const db = env.DB;
      if (url.pathname === "/api/state" && req.method === "GET") return json(await state(db));
      if (url.pathname === "/api/photos" && req.method === "GET") return json((await state(db)).photos);
      if (url.pathname === "/api/ranking" && req.method === "GET") {
        const { rounds, current } = await currentRoundInfo(db);
        const r = url.searchParams.get("round");
        const roundId = r ? Number(r) : current.id;
        if (!rounds.some((x) => x.id === roundId)) return json({ error: "없는 회차입니다." }, 404);
        const all = url.searchParams.get("all") === "1";
        return json(await ranking(db, roundId, all ? 0 : 30));
      }
      if (url.pathname === "/api/vote") {
        if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
        return await vote(req, db);
      }
      if (url.pathname === "/api/revote") {
        if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
        return await revote(req, db);
      }
      if (url.pathname === "/api/health") return json({ ok: true });
      return json({ error: "없는 주소입니다." }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "서버 오류가 났어요. 잠시 후 다시 시도해 주세요." }, 500);
    }
  },
};
