// The page: signs people in through the project's Auth address, then reads and writes todos on our own server.
const $ = (id) => document.getElementById(id);
const KEY = "daily-todo-session";
let cfg = null, session = null, mode = "signin", pendingSignup = null, day = today();

function today() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function shift(iso, by) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + by); return d.toISOString().slice(0, 10); }
function nice(iso) { const t = today(); if (iso === t) return "Today"; if (iso === shift(t, -1)) return "Yesterday"; if (iso === shift(t, 1)) return "Tomorrow"; return new Date(iso + "T12:00:00Z").toLocaleDateString("en", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
function note(el, text, kind) { el.textContent = text || ""; el.className = "note" + (kind ? " " + kind : ""); }
function save(s) { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch {} }

// One call to the project's Auth address. Every request carries the public key.
async function auth(path, body, token) {
  const res = await fetch(cfg.authUrl + path, { method: body ? "POST" : "GET", headers: { apikey: cfg.publicKey, ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  return { ok: !!res && res.ok, status: res ? res.status : 0, data, message: data.message || (res ? "Something went wrong. Try again." : "Could not reach the sign-in service.") };
}

// One call to our own server. When the access token has run out, the refresh token gets a new one, once.
async function api(path, method = "GET", body, again = true) {
  const res = await fetch(path, { method, headers: { authorization: "Bearer " + session.access_token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (res && res.status === 401 && again && session.refresh_token) {
    const r = await auth("/token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    if (r.ok && r.data.access_token) { save(r.data); return api(path, method, body, false); }
    save(null); show(); return { ok: false, data: { error: "Your sign-in ran out. Sign in again." } };
  }
  return { ok: !!res && res.ok, data: res ? await res.json().catch(() => ({})) : { error: "Could not reach the server." } };
}

function show() {
  $("auth").hidden = !!session; $("app").hidden = !session; $("signout").hidden = !session;
  if (session) { $("who").textContent = "Signed in as " + session.user.email; load(); }
}

function setMode(m) {
  mode = m;
  $("auth-go").textContent = m === "signin" ? "Sign in" : "Create account";
  $("auth-switch").textContent = m === "signin" ? "New here? Create an account" : "Have an account? Sign in";
  $("password").autocomplete = m === "signin" ? "current-password" : "new-password";
  note($("auth-note"), "");
}

$("auth-switch").onclick = () => setMode(mode === "signin" ? "signup" : "signin");
$("auth-form").onsubmit = async (e) => {
  e.preventDefault();
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || !password) return note($("auth-note"), "Type your email and password.", "bad");
  $("auth-go").disabled = true;
  if (mode === "signin") {
    const r = await auth("/token", { email, password });
    $("auth-go").disabled = false;
    if (r.data.mfa_required) return note($("auth-note"), "This account uses two-step login, which this small app does not ask for.", "bad");
    if (!r.ok) return note($("auth-note"), r.message, "bad");
    save(r.data); $("password").value = ""; return show();
  }
  const r = await auth("/signup", { email, password });
  $("auth-go").disabled = false;
  if (!r.ok) return note($("auth-note"), r.message, "bad");
  if (r.data.session) { save(r.data.session); $("password").value = ""; return show(); }
  // The email must be confirmed first: keep the ticket this sign-up got, and ask for the code.
  pendingSignup = { email, verification_token: r.data.verification_token };
  $("verify-email").textContent = email; $("auth-form").hidden = true; $("verify-form").hidden = false; $("code").focus();
};
$("verify-form").onsubmit = async (e) => {
  e.preventDefault();
  const r = await auth("/verify", { ...pendingSignup, code: $("code").value.trim() });
  if (!r.ok) return note($("verify-note"), r.message, "bad");
  save(r.data); $("verify-form").hidden = true; $("auth-form").hidden = false; $("password").value = ""; $("code").value = ""; show();
};
$("resend").onclick = async () => { const r = await auth("/resend", pendingSignup); note($("verify-note"), r.ok ? "We sent a new code." : r.message, r.ok ? "good" : "bad"); };
$("verify-back").onclick = () => { $("verify-form").hidden = true; $("auth-form").hidden = false; };
$("signout").onclick = async () => { const t = session && session.access_token; save(null); show(); if (t) await auth("/logout", {}, t); };

function render(todos) {
  const list = $("list"); list.textContent = "";
  $("day-label").textContent = nice(day);
  if (!todos.length) { const e = document.createElement("div"); e.className = "empty"; e.textContent = "Nothing for this day yet."; list.append(e); }
  for (const t of todos) {
    const li = document.createElement("li"); if (t.done) li.className = "done";
    const box = document.createElement("input"); box.type = "checkbox"; box.checked = t.done; box.setAttribute("aria-label", "Done: " + t.title);
    box.onchange = async () => { const r = await api("/api/todos/" + t.id, "PATCH", { done: box.checked }); if (!r.ok) note($("app-note"), r.data.error, "bad"); load(); };
    const text = document.createElement("span"); text.textContent = t.title;
    const del = document.createElement("button"); del.textContent = "Delete"; del.setAttribute("aria-label", "Delete: " + t.title);
    del.onclick = async () => { const r = await api("/api/todos/" + t.id, "DELETE"); if (!r.ok) note($("app-note"), r.data.error, "bad"); load(); };
    li.append(box, text, del); list.append(li);
  }
  const done = todos.filter((t) => t.done).length;
  $("count").textContent = todos.length ? `${done} of ${todos.length} done` : "";
}
async function load() {
  const r = await api("/api/todos?day=" + day);
  if (!session) return;
  note($("app-note"), r.ok ? "" : r.data.error, "bad");
  if (r.ok) render(r.data.todos);
}
$("add-form").onsubmit = async (e) => {
  e.preventDefault();
  const title = $("title").value.trim(); if (!title) return;
  const r = await api("/api/todos", "POST", { title, day });
  if (!r.ok) return note($("app-note"), r.data.error, "bad");
  $("title").value = ""; load();
};
$("prev").onclick = () => { day = shift(day, -1); load(); };
$("next").onclick = () => { day = shift(day, 1); load(); };

(async () => {
  cfg = await (await fetch("/config.json")).json();
  $("commit").textContent = "Version " + cfg.commit + ".";
  try { session = JSON.parse(localStorage.getItem(KEY) || "null"); } catch {}
  show();
})();
