import { fileURLToPath } from "node:url";
// The relay itself: storage (store.mjs), page serving (page.mjs), the worker's fetch handler and the dev relay, without
// Cloudflare. `sql` is node:sqlite behind the same exec()/toArray() as a Durable Object; those tests need Node 22.13+.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { register } from "node:module";
import * as db from "../src/store.mjs";
import { answer, matches, pageOf } from "../src/page.mjs";
import { cspFor } from "../src/csp.mjs";
import { Memory, sqlNotes } from "../src/memory.mjs";

const sqlite = await import("node:sqlite").catch(() => null), skip = sqlite ? false : "needs node:sqlite";
const DAY = 86400, NOW = 1_800_000_000;
function memory() {
  const d = new sqlite.DatabaseSync(":memory:"), log = [];
  const exec = (q, ...b) => { log.push(q); const st = d.prepare(q); if (!/^\s*SELECT/i.test(q)) { st.run(...b); return { toArray: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() }; }
    return { toArray: () => st.all(...b).map((r) => ({ ...r })), [Symbol.iterator]: () => st.iterate(...b) }; };
  return { exec, log, d };
}
const fresh = () => { const sql = memory(); db.init(sql); return sql; };
const ev = (n, session = "s1", more = {}) => ({ hook_event_name: "PreToolUse", session_id: session, n, ...more });
const rowAt = (ts, n = 0, session = "s1") => ({ ts, session, body: JSON.stringify({ ts, event: ev(n, session) }) });
const seqs = (sql) => sql.exec("SELECT seq FROM events ORDER BY seq").toArray().map((r) => r.seq);
// what GET /events returned before the bodies were joined as text
const before = (rows, since, limit) => JSON.stringify({ events: rows.map((r) => ({ seq: r.seq, ...JSON.parse(r.body) })), next: rows.length ? rows[rows.length - 1].seq : since, more: rows.length === limit });

test("store: a page is byte for byte what parsing and serialising again gave", { skip }, () => {
  const sql = fresh(), odd = ['quote " back \\ slash', "line\nbreak\u2028\u2029", "emoji 🧠 é 漢", "lone \ud800 half", "</script>", "\u0000\u0007"];
  const items = odd.map((s, i) => ({ ts: NOW - 100 + i + .123456, event: ev(i, i % 2 ? "a" : "b", { text: s, [s]: [null, true, -0, 1e21, 1e-7, 0.1, { 2: "x", 1: "y" }] }) }));
  const parsed = JSON.parse(JSON.stringify(items).replace('"n":3', '"n":3,"__proto__":{"x":1},"big":1e999'));
  db.append(sql, db.rowsFrom(parsed, NOW), NOW);
  const all = sql.exec("SELECT seq, body, session FROM events ORDER BY seq").toArray(); assert.equal(all.length, odd.length);
  for (const since of [0, 2, 5, 6, 99]) for (const limit of [1, 2, 6, 7, 2000]) for (const s of ["", "a", "b", "none"]) {
    const rows = all.filter((r) => r.seq > since && (!s || r.session === s)).slice(0, limit);
    assert.equal(db.read(sql, since, limit, s), before(rows, since, limit), `since ${since} limit ${limit} session ${s}`);
  }
  const first = JSON.parse(db.read(sql, 0, 1, "")).events[0]; assert.deepEqual(Object.keys(first), ["seq", "ts", "event"]); assert.equal(first.event.text, odd[0]);
});

test("store: paging with next and more returns every event once; a page of huge events ends early with more", { skip }, () => {
  const sql = fresh(); db.append(sql, Array.from({ length: 25 }, (_, i) => rowAt(NOW, i)), NOW);
  let since = 0, got = [], pages = 0; for (;;) { const p = JSON.parse(db.read(sql, since, 10, "")); got.push(...p.events.map((e) => e.event.n)); since = p.next; pages++; if (!p.more) break; }
  assert.deepEqual(got, Array.from({ length: 25 }, (_, i) => i)); assert.equal(pages, 3);
  const big = { seq: 0, body: JSON.stringify({ ts: 1, event: { x: "y".repeat(60_000) } }) }, rows = Array.from({ length: 400 }, (_, i) => ({ ...big, seq: i + 1 }));
  const text = db.page(rows, 0, 2000), p = JSON.parse(text);
  assert.ok(text.length < db.MAX_PAGE_CHARS + db.MAX_EVENT_CHARS + 100 && p.events.length < 400); assert.equal(p.more, true); assert.equal(p.next, p.events.length);
});

test("store: retention removes expired rows from the front, never one within its 7 days", { skip }, () => {
  const sql = fresh(), old = NOW - 8 * DAY, put = (r) => sql.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", r.ts, r.session, r.body);
  for (const ts of [old, old + 1, NOW - 7 * DAY - 1, NOW - 7 * DAY, NOW - 5, old, NOW]) put(rowAt(ts));
  db.sweep(sql, NOW - db.RETENTION_SECONDS); assert.deepEqual(seqs(sql), [4, 5, 6, 7], "exactly 7 days old stays; an expired row behind younger ones waits for them");
  db.sweep(sql, NOW + 1 - db.RETENTION_SECONDS); assert.deepEqual(seqs(sql), [5, 6, 7]);
  db.sweep(sql, NOW - 4 - 0); assert.deepEqual(seqs(sql), [7], "then it goes with them");
  db.sweep(sql, NOW + 1); assert.deepEqual(seqs(sql), []); db.sweep(sql, NOW + 1);   // an empty table is fine
  put(rowAt(NOW)); assert.deepEqual(seqs(sql), [8], "seq is never used again, so a viewer's since stays right");
});

test("store: random order of ts: nothing goes early, and nothing stays past 7 days and 5 minutes after it arrived", { skip }, () => {
  const sql = fresh(); let t = NOW, x = 7; const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647, all = [], arrived = [];
  for (let k = 0; k < 600; k++) {
    t += rnd() * 3 * 3600;   // about 37 days
    const rows = db.rowsFrom(Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({ ts: rnd() < .2 ? t - rnd() * 6.9 * DAY : t + rnd() * 299, event: ev(k) })), t);
    for (const r of rows) { all.push(r); arrived.push(t); }
    db.append(sql, rows, t);
    const have = new Set(seqs(sql));
    all.forEach((r, i) => { if (!have.has(i + 1)) assert.ok(r.ts < t - db.RETENTION_SECONDS, "deleted early"); else assert.ok(arrived[i] >= t - db.RETENTION_SECONDS - 300, "kept too long"); });
  }
  assert.ok(seqs(sql).length < all.length / 2);
});

test("store: a sweep is bounded, keeps up with appends, and walks the table by seq without a scan", { skip }, () => {
  const sql = fresh(); sql.d.exec("BEGIN"); for (let i = 0; i < 4000; i++) sql.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", NOW - 8 * DAY, "s", "{}"); sql.d.exec("COMMIT");
  db.append(sql, [rowAt(NOW)], NOW); assert.equal(seqs(sql).length, 4001 - db.SWEEP_ROWS - 1);
  for (let i = 0; i < 4; i++) db.append(sql, [rowAt(NOW)], NOW); assert.equal(seqs(sql).length, 5);
  sql.log.length = 0; db.sweep(sql, 0); assert.ok(!sql.log.some((q) => /DELETE/.test(q)), "nothing expired: no delete");
  sql.log.length = 0; db.sweep(sql, NOW + 1); assert.equal(sql.log.length, 3);
  for (const q of sql.log) { const plan = sql.d.prepare("EXPLAIN QUERY PLAN " + q).all(...Array(q.split("?").length - 1).fill(1)).map((r) => r.detail).join("; ");
    assert.ok(/USING INTEGER PRIMARY KEY/.test(plan) || /LIMIT 1$/.test(q), q + " → " + plan); assert.ok(!/TEMP B-TREE/.test(plan), plan); }
});

test("store: a table made by the first version is read and swept as it is", { skip }, () => {
  const sql = memory(); sql.exec("CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, session TEXT NOT NULL, body TEXT NOT NULL)"); sql.exec("CREATE INDEX events_session ON events(session, seq)");
  sql.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", NOW - 5, "s1", rowAt(NOW - 5, 1).body);
  db.init(sql); db.append(sql, [rowAt(NOW, 2)], NOW); assert.deepEqual(JSON.parse(db.read(sql, 0, 10, "")).events.map((e) => e.event.n), [1, 2]);
  const m = new Memory({ store: sqlNotes(sql), now: () => NOW }); assert.deepEqual(JSON.parse(m.sessions()).sessions.map(({ session, first, last, events }) => ({ session, first, last, events })), [{ session: "s1", first: NOW - 5, last: NOW, events: 2 }], "and its sessions get their notes");
});

test("store: what a POST may hold: one event, {ts, event}, arrays; a bad item loses only itself", () => {
  const one = (d) => db.rowsFrom(d, NOW);
  assert.deepEqual(one(ev(1)), [{ ts: NOW, session: "s1", body: JSON.stringify({ ts: NOW, event: ev(1) }) }]);
  assert.equal(one({ ts: NOW - 60, event: ev(1) })[0].ts, NOW - 60);
  for (const ts of [NOW - 8 * DAY, NOW + 301, "5", null, NaN]) assert.equal(one({ ts, event: ev(1) })[0].ts, NOW, "ts " + ts);
  assert.equal(db.rowsFrom({ ts: 5, event: ev(1) }, NOW, Infinity)[0].ts, 5, "the dev relay keeps any age");
  assert.equal(one({ event: { a: 1 } })[0].session, "default"); assert.equal(one({ session_id: "x".repeat(300) })[0].session.length, 100);
  let deep = "1"; for (let i = 0; i < 200_000; i++) deep = "[" + deep + "]";
  const mixed = [ev(1), null, 7, "text", { session_id: { toString: 1, valueOf: 1 } }, JSON.parse(`{"d":${deep}}`), { big: "x".repeat(db.MAX_EVENT_CHARS) }, ev(2)];
  assert.deepEqual(one(mixed).map((r) => JSON.parse(r.body).event.n), [1, 2]);
  assert.equal(one(Array.from({ length: 3000 }, (_, i) => ev(i))).length, 3000, "a first look at a long transcript is stored whole");
});

// ---------- pages ----------
test("page: the ETag follows the page and its policy; weak, strong and listed tags match", async () => {
  const p = await pageOf("<p>1", "csp"), tag = p.headers.ETag; assert.match(tag, /^W\/"[A-Za-z0-9+/=]+"$/);
  assert.notEqual((await pageOf("<p>2", "csp")).headers.ETag, tag); assert.notEqual((await pageOf("<p>1", "csp2")).headers.ETag, tag); assert.equal((await pageOf("<p>1", "csp")).headers.ETag, tag);
  for (const h of [tag, tag.slice(2), `"a", ${tag}`, `W/"a,b",${tag} , "c"`, "*", " * "]) assert.ok(matches(h, tag), h);
  for (const h of [undefined, null, "", '"a"', 'W/"a", "b"', tag.slice(3, -1), tag.slice(0, -2) + '"']) assert.ok(!matches(h, tag), String(h));
  const full = answer(p, null), none = answer(p, tag); assert.equal(full.status, 200); assert.equal(full.body, "<p>1"); assert.equal(none.status, 304); assert.equal(none.body, null);
  const { "Content-Type": type, ...rest } = full.headers; assert.match(type, /text\/html/); assert.deepEqual(none.headers, rest); assert.equal(rest["Cache-Control"], "no-cache");
});

// ---------- the worker, with cloudflare:workers and the .html imports stubbed ----------
const hooks = `
export async function resolve(s, c, next) { return s === "cloudflare:workers" ? { url: "stub:cloudflare", shortCircuit: true } : next(s, c); }
export async function load(u, c, next) {
  if (u === "stub:cloudflare") return { format: "module", shortCircuit: true, source: "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }" };
  if (u.endsWith(".html")) return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify((await import("node:fs")).readFileSync(new URL(u), "utf8")) };
  if (u.endsWith("/worker.js")) return { format: "module", shortCircuit: true, source: (await import("node:fs")).readFileSync(new URL(u), "utf8") };
  return next(u, c);
}`;
async function worker() {
  register("data:text/javascript," + encodeURIComponent(hooks));
  crypto.webcrypto.subtle.timingSafeEqual ??= (a, b) => crypto.timingSafeEqual(a, b);   // Cloudflare's own addition
  const { default: w, Store } = await import("../src/worker.js"), sql = memory(), store = new Store({ storage: { sql } }, {});
  const env = { POST_KEY: "p", READ_KEY: "r", STORE: { idFromName: (n) => n, get: () => store } };
  const go = (path, { key, ...o } = {}, e = env) => w.fetch(new Request("https://x" + path, { ...o, headers: { ...(key ? { Authorization: "Bearer " + key } : {}), ...o.headers } }), e);
  return { go, sql, env, post: (body, key = "p") => go("/event", { method: "POST", key, body: typeof body === "string" ? body : JSON.stringify(body) }) };
}
const W = sqlite ? await worker() : null;

test("worker: /sessions and /memory answer only the read key", { skip }, async () => {
  for (const path of ["/sessions", "/memory"]) { for (const key of [undefined, "p", "x"]) assert.equal((await W.go(path, { key })).status, 401); const r = await W.go(path, { key: "r" }); assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /json/); assert.equal((await r.json()).behind, false); assert.equal((await W.go(path, { key: "r", method: "POST" })).status, 404); }
});

test("worker: / and /chip send the page with its CSP, then 304 for the same version", { skip }, async () => {
  for (const [path, file] of [["/", "viewer.html"], ["/index.html", "viewer.html"], ["/chip", "chip.html"]]) {
    const html = fs.readFileSync(new URL("../src/" + file, import.meta.url), "utf8"), r = await W.go(path); assert.equal(r.status, 200); assert.equal(await r.text(), html);
    const want = { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "content-security-policy": await cspFor(html), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
    for (const [k, v] of Object.entries(want)) assert.equal(r.headers.get(k), v, k);
    const c = await W.go(path, { headers: { "If-None-Match": `"other", ${r.headers.get("etag")}` } }); assert.equal(c.status, 304); assert.equal(await c.text(), "");
    assert.equal(c.headers.get("etag"), r.headers.get("etag")); assert.equal(c.headers.get("content-security-policy"), want["content-security-policy"]); assert.equal(c.headers.get("cache-control"), "no-cache");
    assert.equal((await W.go(path, { headers: { "If-None-Match": '"other"' } })).status, 200);
  }
});

test("worker: keys, sizes and bad input", { skip }, async () => {
  for (const [path, o] of [["/event", { method: "POST", body: "{}" }], ["/events", {}], ["/sessions", {}]]) for (const key of [undefined, "wrong", "x", o.method ? "r" : "p"]) assert.equal((await W.go(path, { ...o, key })).status, 401, path + " " + key);
  assert.equal((await W.go("/events", { key: "r" }, { ...W.env, READ_KEY: "" })).status, 401); assert.equal((await W.go("/event", { method: "POST", body: "{}", headers: { Authorization: "Bearer " } }, { ...W.env, POST_KEY: undefined })).status, 401);
  assert.equal((await W.post("{nope")).status, 400); assert.equal((await W.go("/nope")).status, 404); assert.equal((await W.go("/event")).status, 404);
  assert.equal((await W.post(JSON.stringify([{ a: "x".repeat(999_000) }]))).status, 200, "under the limit"); assert.equal((await W.post("x".repeat(1_000_001))).status, 413);
  assert.equal((await W.post(JSON.stringify({ a: "漢".repeat(400_000) }))).status, 413, "1.2 MB in 400,000 characters");
  assert.equal((await W.go("/event", { method: "POST", key: "p", body: "{}", headers: { "Content-Length": "1000001" } })).status, 413, "refused before it is read");
});

test("worker: what is posted comes back from /events and /sessions", { skip }, async () => {
  const now = Date.now() / 1000, r = await W.post([{ ts: now - 9, event: ev(1, "a") }, null, { ts: now - 8, event: ev(2, "b", { text: "é🧠" }) }, ev(3, "a")]); assert.deepEqual(await r.json(), { stored: 3 });
  const get = async (q) => { const x = await W.go("/events" + q, { key: "r" }); assert.equal(x.headers.get("content-type"), "application/json"); assert.equal(x.headers.get("cache-control"), "no-store"); return x.json(); };
  const all = await get("?since=0&limit=2000"); assert.deepEqual(all.events.map((e) => [e.seq, e.event.n]), [[1, 1], [2, 2], [3, 3]]); assert.equal(all.next, 3); assert.equal(all.more, false); assert.equal(all.events[1].ts, now - 8); assert.equal(all.events[1].event.text, "é🧠");
  assert.deepEqual((await get("?session=a&limit=1")).more, true); assert.deepEqual(await get("?since=3"), { events: [], next: 3, more: false }); assert.equal((await get("?since=junk&limit=-4")).events.length, 1);
  const s = (await (await W.go("/sessions", { key: "r" })).json()).sessions; assert.deepEqual(s.map((x) => [x.session, x.events]), [["a", 2], ["b", 1]]); assert.equal(s[0].first, now - 9);
});

// ---------- the dev relay ----------
test("dev relay: the same pages and events as the worker", async (t) => {
  const port = 20000 + process.pid % 40000, base = `http://127.0.0.1:${port}`, p = spawn(process.execPath, [fileURLToPath(new URL("../dev-relay.mjs", import.meta.url)), String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => p.kill()); await new Promise((ok, no) => { p.stdout.once("data", ok); p.once("exit", () => no(new Error("the dev relay did not start"))); });
  for (const path of ["/", "/chip"]) { const r = await fetch(base + path), tag = r.headers.get("etag"); assert.equal(r.status, 200); const html = await r.text(); assert.equal(r.headers.get("content-security-policy"), await cspFor(html)); assert.equal((await fetch(base + path, { headers: { "If-None-Match": tag } })).status, 304); }
  assert.equal((await fetch(base + "/factory/")).status, 200);
  const post = (body) => fetch(base + "/event", { method: "POST", body }).then((r) => r.json());
  assert.deepEqual(await post(JSON.stringify([ev(1, "a"), null, { ts: 5, event: ev(2, "b", { text: "漢🧠".repeat(5000) }) }])), { stored: 2 }); assert.deepEqual(await post("{no"), { error: "bad json" }); assert.deepEqual(await post(JSON.stringify(ev(3, "a"))), { stored: 1 });
  const get = (q) => fetch(base + "/events" + q).then((r) => r.json()), all = await get("?since=0"); assert.deepEqual(all.events.map((e) => [e.seq, e.event.n]), [[1, 1], [2, 2], [3, 3]]); assert.equal(all.events[1].ts, 5); assert.equal(all.events[1].event.text, "漢🧠".repeat(5000));
  const two = await get("?since=1&limit=1"); assert.deepEqual([two.events[0].seq, two.next, two.more], [2, 2, true]); assert.deepEqual(await get("?since=9"), { events: [], next: 9, more: false }); assert.equal((await get("?session=a")).events.length, 2);
});

test("one design on every page: the viewer and the chip pages share their colours, their view switch and their tokens", () => {
  const V = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), C = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8"), token = (s, k) => (s.match(new RegExp(`--${k}:(#[0-9a-f]+|\\d+px)`)) || [])[1];
  for (const [a, b] of [["bg", "mask"], ["panel", "panel"], ["raise", "raise"], ["line", "line"], ["hot", "silk"], ["text", "text"], ["dim", "dim"], ["red", "red"], ["c", "green"], ["y", "wait"], ["side", "side"]]) { assert.ok(token(V, a), a); assert.equal(token(C, b), token(V, a), `--${a}`); }
  const nav = (s) => [...s.match(/<nav id="views"[^>]*>(.*?)<\/nav>/s)[1].matchAll(/>([a-z]+)<\/(?:a|button)>/g)].map((m) => m[1]); assert.deepEqual(nav(V), ["web", "prism", "brain", "office", "board", "factory", "rooms", "walk"]); assert.deepEqual(nav(C), nav(V));
});
