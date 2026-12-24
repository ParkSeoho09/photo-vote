// 사진 투표 서버 (Deno). 투표는 Deno KV에 저장되고, 순위는 서버에서 계산합니다.

type Photo = { id: number; file: string; category: string; w: number; h: number };

const photos: Photo[] = JSON.parse(
  await Deno.readTextFile(new URL("./public/photos.json", import.meta.url)),
);
// 사진 순서(번호가 앞일수록 먼저). 동점일 때 이 순서로 순위를 가릅니다.
const order = new Map(photos.map((p, i) => [p.id, i]));

let kv: Deno.Kv | null = null;
try {
  kv = await Deno.openKv();
} catch (e) {
  console.warn("Deno KV를 열 수 없어 메모리에 저장합니다(서버가 재시작되면 초기화됨):", e);
}
const memVotes = new Map<number, number>();
let memVoters = 0;

async function readVotes(): Promise<{ votes: Map<number, number>; voters: number }> {
  if (!kv) return { votes: new Map(memVotes), voters: memVoters };
  const votes = new Map<number, number>();
  for await (const e of kv.list<Deno.KvU64>({ prefix: ["votes"] })) {
    votes.set(e.key[1] as number, Number(e.value.value));
  }
  const v = await kv.get<Deno.KvU64>(["meta", "voters"]);
  return { votes, voters: v.value ? Number(v.value.value) : 0 };
}

async function ranking(limit = 30) {
  const { votes, voters } = await readVotes();
  const list = photos
    .map((p) => ({ ...p, votes: votes.get(p.id) ?? 0 }))
    .sort((a, b) => b.votes - a.votes || order.get(a.id)! - order.get(b.id)!)
    .slice(0, limit)
    .map((p, i) => ({ rank: i + 1, ...p })); // 같은 표라도 순위는 겹치지 않음
  return { voters, ranking: list };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handleVote(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "잘못된 요청입니다." }, 400);
  }
  const raw = (body as { ids?: unknown })?.ids;
  if (!Array.isArray(raw)) return json({ error: "ids 배열이 필요합니다." }, 400);
  const ids = [...new Set(raw.map(Number))].filter((n) => order.has(n));
  if (ids.length === 0) return json({ error: "사진을 한 장 이상 선택해 주세요." }, 400);

  if (kv) {
    const op = kv.atomic();
    for (const id of ids) op.sum(["votes", id], 1n);
    op.sum(["meta", "voters"], 1n);
    const r = await op.commit();
    if (!r.ok) return json({ error: "저장에 실패했습니다. 다시 시도해 주세요." }, 500);
  } else {
    for (const id of ids) memVotes.set(id, (memVotes.get(id) ?? 0) + 1);
    memVoters++;
  }
  return json({ ok: true, counted: ids.length, ...(await ranking()) });
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8", jpg: "image/jpeg", png: "image/png", svg: "image/svg+xml", ico: "image/x-icon",
};
const PUBLIC = new URL("./public/", import.meta.url);

async function serveStatic(pathname: string): Promise<Response> {
  let path = decodeURIComponent(pathname);
  if (path.endsWith("/")) path += "index.html";
  if (path.split("/").some((seg) => seg === ".." || seg.startsWith("."))) return new Response("Not found", { status: 404 });
  try {
    const file = await Deno.open(new URL("." + path, PUBLIC), { read: true });
    const ext = path.split(".").pop()!.toLowerCase();
    const longCache = path.startsWith("/photos/") || path.startsWith("/thumbs/");
    return new Response(file.readable, {
      headers: {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "cache-control": longCache ? "public, max-age=86400" : "no-cache",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/api/photos" && req.method === "GET") return json(photos);
  if (url.pathname === "/api/ranking" && req.method === "GET") return json(await ranking());
  if (url.pathname === "/api/vote") {
    if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
    return handleVote(req);
  }
  if (url.pathname === "/api/health") return json({ ok: true, storage: kv ? "kv" : "memory" });
  return serveStatic(url.pathname);
}

if (import.meta.main) Deno.serve(handler);
