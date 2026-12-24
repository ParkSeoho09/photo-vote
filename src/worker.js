// 사진 투표 서버 (Cloudflare Workers + D1)
// 투표는 D1(SQLite)에 저장되고, 순위는 서버에서 계산합니다.
import photos from "../public/photos.json";

// 사진 순서(번호가 앞일수록 먼저). 동점일 때 이 순서로 순위를 가립니다.
const order = new Map(photos.map((p, i) => [p.id, i]));
let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS votes (photo_id INTEGER PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)"),
  ]);
  schemaReady = true;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function ranking(db, limit = 30) {
  const [votesRes, metaRes] = await db.batch([
    db.prepare("SELECT photo_id, count FROM votes"),
    db.prepare("SELECT v FROM meta WHERE k = 'voters'"),
  ]);
  const votes = new Map(votesRes.results.map((r) => [r.photo_id, r.count]));
  const voters = metaRes.results[0]?.v ?? 0;
  const list = photos
    .map((p) => ({ ...p, votes: votes.get(p.id) ?? 0 }))
    .sort((a, b) => b.votes - a.votes || order.get(a.id) - order.get(b.id))
    .slice(0, limit)
    .map((p, i) => ({ rank: i + 1, ...p })); // 같은 표라도 순위는 겹치지 않음
  return { voters, ranking: list };
}

async function vote(req, db) {
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "잘못된 요청입니다." }, 400);
  }
  if (!Array.isArray(body?.ids)) return json({ error: "ids 배열이 필요합니다." }, 400);
  const ids = [...new Set(body.ids.map(Number))].filter((n) => order.has(n));
  if (ids.length === 0) return json({ error: "사진을 한 장 이상 선택해 주세요." }, 400);

  const up = db.prepare(
    "INSERT INTO votes (photo_id, count) VALUES (?, 1) ON CONFLICT(photo_id) DO UPDATE SET count = count + 1",
  );
  // batch는 한 트랜잭션으로 실행되어 동시에 투표해도 표가 사라지지 않습니다.
  await db.batch([
    ...ids.map((id) => up.bind(id)),
    db.prepare("INSERT INTO meta (k, v) VALUES ('voters', 1) ON CONFLICT(k) DO UPDATE SET v = v + 1"),
  ]);
  return json({ ok: true, counted: ids.length, ...(await ranking(db)) });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      if (url.pathname === "/api/photos" && req.method === "GET") return json(photos);
      await ensureSchema(env.DB);
      if (url.pathname === "/api/ranking" && req.method === "GET") return json(await ranking(env.DB));
      if (url.pathname === "/api/vote") {
        if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
        return await vote(req, env.DB);
      }
      if (url.pathname === "/api/health") return json({ ok: true });
      return json({ error: "없는 주소입니다." }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "서버 오류가 났어요. 잠시 후 다시 시도해 주세요." }, 500);
    }
  },
};
