// Daily todo: a small app on thunderbase. People sign in with thunderbase Auth (the browser talks to the
// project's Auth address itself); this server keeps each person's todos in the project's Postgres database.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const PORT = Number(process.env.PORT || 8080);
const AUTH_URL = (process.env.THUNDERBASE_URL || "").replace(/\/+$/, "");
const PUBLIC_KEY = process.env.THUNDERBASE_PUBLIC_KEY || "";
// thunderbase gives every app DATABASE_URL. Its database server uses a certificate of its own.
const sql = postgres(process.env.DATABASE_URL, { ssl: { rejectUnauthorized: false }, max: 5, idle_timeout: 30, connect_timeout: 10 });

async function prepare() {
  await sql`create table if not exists todos (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    day date not null,
    title text not null check (length(title) between 1 and 200),
    done boolean not null default false,
    created_at timestamptz not null default now())`;
  await sql`create index if not exists todos_user_day on todos (user_id, day)`;
}

// Who is calling: the access token is shown to the project's Auth address, which answers with the user.
// The answer is remembered for a minute, so a busy page does not ask again for every click.
const known = new Map();
async function userOf(req) {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
  if (!token) return null;
  const hit = known.get(token);
  if (hit && hit.until > Date.now()) return hit.user;
  const res = await fetch(`${AUTH_URL}/user`, { headers: { apikey: PUBLIC_KEY, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res || !res.ok) { known.delete(token); return null; }
  const user = (await res.json()).user;
  if (known.size > 5000) known.clear();
  known.set(token, { user, until: Date.now() + 60_000 });
  return user;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
async function bodyOf(req) {
  let text = "";
  for await (const chunk of req) { text += chunk; if (text.length > 10_000) throw new Error("too large"); }
  try { return JSON.parse(text || "{}"); } catch { return {}; }
}

async function api(req, res, url) {
  const user = await userOf(req);
  if (!user) return json(res, 401, { error: "Sign in first." });
  const id = /^\/api\/todos\/(\d{1,15})$/.exec(url.pathname)?.[1];

  if (url.pathname === "/api/todos" && req.method === "GET") {
    const day = url.searchParams.get("day") || "";
    if (!DAY.test(day)) return json(res, 400, { error: "Give a day like 2026-12-12." });
    const todos = await sql`select id::text, title, done from todos where user_id = ${user.id} and day = ${day} order by done, id`;
    return json(res, 200, { day, todos });
  }
  if (url.pathname === "/api/todos" && req.method === "POST") {
    const b = await bodyOf(req), title = typeof b.title === "string" ? b.title.trim() : "";
    if (!DAY.test(b.day || "")) return json(res, 400, { error: "Give a day like 2026-12-12." });
    if (!title || title.length > 200) return json(res, 400, { error: "Write what to do, in up to 200 characters." });
    const [{ count }] = await sql`select count(*)::int as count from todos where user_id = ${user.id} and day = ${b.day}`;
    if (count >= 100) return json(res, 400, { error: "A day holds up to 100 todos." });
    const [todo] = await sql`insert into todos (user_id, day, title) values (${user.id}, ${b.day}, ${title}) returning id::text, title, done`;
    return json(res, 201, { todo });
  }
  if (id && req.method === "PATCH") {
    const b = await bodyOf(req);
    if (typeof b.done !== "boolean") return json(res, 400, { error: "Send done as true or false." });
    const [todo] = await sql`update todos set done = ${b.done} where id = ${id} and user_id = ${user.id} returning id::text, title, done`;
    return todo ? json(res, 200, { todo }) : json(res, 404, { error: "That todo is not yours, or it is gone." });
  }
  if (id && req.method === "DELETE") {
    const gone = await sql`delete from todos where id = ${id} and user_id = ${user.id} returning id`;
    return gone.length ? json(res, 200, { ok: true }) : json(res, 404, { error: "That todo is not yours, or it is gone." });
  }
  return json(res, 404, { error: "No such address." });
}

const page = await readFile(new URL("./public/index.html", import.meta.url), "utf8");
const script = await readFile(new URL("./public/app.js", import.meta.url), "utf8");
// Only our own files and the project's Auth address: nothing else may run or be called from the page.
const authOrigin = AUTH_URL ? new URL(AUTH_URL).origin : "";
const CSP = `default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ${authOrigin}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://app");
    if (url.pathname === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname === "/config.json") return json(res, 200, { authUrl: AUTH_URL, publicKey: PUBLIC_KEY, commit: (process.env.COMMIT_SHA || "unknown").slice(0, 7) });
    if (url.pathname === "/app.js") { res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" }); return res.end(script); }
    if (url.pathname === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" }); return res.end(page); }
    res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found");
  } catch (e) {
    console.error(req.method, req.url, e?.message || e);
    json(res, 500, { error: "Something went wrong on our side. Try again." });
  }
}).listen(PORT, "0.0.0.0", async () => {
  await prepare();
  console.log(`daily-todo listening on ${PORT}`);
});
