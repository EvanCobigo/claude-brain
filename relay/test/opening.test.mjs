// How a page opens (the OPENING block, the same in viewer.html and chip.html): notes first, then only the sessions that are looked at or running, every event once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";
import { rng } from "./gen.mjs";
import { Memory, listNotes } from "../src/memory.mjs";
import { page } from "../src/store.mjs";

const block = (f) => fs.readFileSync(new URL("../src/" + f, import.meta.url), "utf8").match(/\/\/ ---- OPENING[\s\S]*?\/\/ ---- END OPENING ----/)[0], T = Math.floor(Date.now() / 1000);
test("the OPENING block is the same in both pages", () => assert.equal(block("viewer.html"), block("chip.html")));
const { opening, openFirst } = new Function(block("viewer.html") + "\nreturn { opening, openFirst };")();

// a relay in memory; `slow` lets other things happen while an answer is on its way
function relay(now = () => T) {
  const rows = [], asked = [], R = { rows, asked, slow: null, fail: null, memory: new Memory({ store: listNotes(rows), now }),
    post(session, event = {}, ts = T) { rows.push({ seq: rows.length + 1, ts, session, body: JSON.stringify({ ts, event: { hook_event_name: "PreToolUse", tool_name: "Read", session_id: session, ...event } }) }); R.memory.append(1); },
    async get(path) { asked.push(path); if (R.fail && R.fail(path)) throw new Error("offline"); const u = new URL("http://x" + path), q = u.searchParams, id = q.get("session"), lim = Math.min(+q.get("limit"), R.page || 2000);
      const out = u.pathname === "/sessions" ? R.memory.sessions() : page(rows.filter((r) => r.seq > +q.get("since") && (!id || r.session === id)), +q.get("since"), lim); if (R.slow) await R.slow(path); return JSON.parse(out); } };
  return R;
}
function reader(R) { const known = new Map(), got = new Map(), O = opening({ get: R.get, known: (h) => known.set(h.session, h), fill: (id, rows) => got.set(id, rows.map((r) => r.seq)), add: (id, r) => got.get(id).push(r.seq) }); return { O, known, got }; }
const all = (R, id) => R.rows.filter((r) => r.session === id).map((r) => r.seq);

const M = new Function("price", block("viewer.html") + "\nreturn { LIST_USD, noteUsd, rowUsd, inMenu, dateOf };")(() => [5, 25, .5]);
test("the session menu: what runs or is on the screen, and of the past only what cost more than $10, by its date", () => {
  const past = (usd) => ({ id: "x", usd }); assert.equal(M.LIST_USD, 10); assert.ok(!M.inMenu(past(10), "y", false)); assert.ok(!M.inMenu({ id: "x" }, "y", false)); assert.ok(M.inMenu(past(10.01), "y", false)); assert.ok(M.inMenu(past(0), "y", true), "it runs or waits"); assert.ok(M.inMenu(past(0), "x", false), "the one you look at");
  const d = new Date(new Date().getFullYear(), 11, 28, 14, 5).getTime() / 1000; assert.match(M.dateOf(d), /^28 Dec.* 2:05 PM$/); assert.match(M.dateOf(d - 86400 * 800), /20\d\d/, "another year is named");
});
test("the menu's costs: a note says as much as the events do", () => {
  const R = relay(), use = (session, i, more) => { const e = { hook_event_name: "Usage", message_id: "m" + i, model: "claude-opus-5-5", input: 1000 + i, output: 2000, cache_read: 50000, cache_write_5m: 700, cache_write_1h: 30, ...more }; R.post(session, e); return e; }; let sum = 0; for (let i = 0; i < 40; i++) { sum += M.rowUsd(use("a", i)); use("b", "b" + i); }
  const h = JSON.parse(R.memory.sessions()).sessions.find((x) => x.session === "a"); assert.ok(Math.abs(M.noteUsd(h) - sum) < 1e-9 && sum > 1, `${M.noteUsd(h)} ${sum}`); assert.equal(M.noteUsd({}), 0, "a relay that does not send it yet");
});
test("opening: only the notes, then only what is asked for", async () => {
  const R = relay(); for (let i = 0; i < 300; i++) R.post("abc"[i % 3]); const { O, known, got } = reader(R);
  await O.start(); assert.deepEqual([...known.keys()].sort(), ["a", "b", "c"]); assert.equal(got.size, 0); assert.equal(known.get("a").events, 100);
  await O.load("b"); assert.deepEqual(got.get("b"), all(R, "b")); assert.ok(!O.has("a")); assert.equal(await O.news(), 0); R.post("b"); assert.equal(await O.news(), 1); assert.deepEqual(got.get("b"), all(R, "b"));
  const n = R.asked.length; await O.load("b"); assert.equal(R.asked.length, n, "it is not fetched twice");
});
test("opening: an event for a session that is not here fetches all of it; a failure is tried again", async () => {
  const R = relay(); for (let i = 0; i < 50; i++) R.post("a"); const { O, got } = reader(R); await O.start(); R.post("a"); R.post("new"); R.fail = (p) => /session=/.test(p); await O.news(); await new Promise((r) => setImmediate(r)); assert.equal(got.size, 0);
  R.fail = null; await O.news(); await O.load("a"); await O.load("new"); assert.deepEqual(got.get("a"), all(R, "a")); assert.deepEqual(got.get("new"), all(R, "new"));
});
test("opening: whatever arrives while something is being fetched, every event comes once and in order", async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed), R = relay(), ids = ["a", "b", "c", "d"], post = (n) => { for (let i = 0; i < n; i++) R.post(ids[Math.floor(r() * 4)]); }; R.page = 7; post(60);
    R.slow = async () => { post(Math.floor(r() * 3)); for (let i = Math.floor(r() * 6); i > 0; i--) await new Promise((x) => setImmediate(x)); if (R.rows.length > 400) R.slow = null; };
    const { O, got } = reader(R); await O.start(); const jobs = []; for (let i = 0; i < 12; i++) { jobs.push(O.load(ids[Math.floor(r() * 4)])); await O.news(); if (r() < .5) post(2); } await Promise.all(jobs); R.slow = null; await O.news(); await Promise.all(ids.map((id) => O.load(id)));
    for (const id of ids) assert.deepEqual(got.get(id), all(R, id), `seed ${seed}, session ${id}`);
  }
});
test("opening: what is fetched without being asked for: what runs, and what waits for you", () => {
  const h = (o) => ({ last: T, ended: null, wait: 0, ...o }); assert.equal(openFirst(h(), T), true); assert.equal(openFirst(h({ last: T - 3600 }), T), false); assert.equal(openFirst(h({ last: T - 3600, wait: T - 3600 }), T), true); assert.equal(openFirst(h({ ended: T }), T), false); assert.equal(openFirst(h({ last: T - 2 * 86400, wait: 1 }), T), false);
});

const until = async (f, say) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setImmediate(r)); } assert.fail("never: " + say); };
const feed = (R, id, from, n, more = {}) => { R.post(id, { hook_event_name: "UserPromptSubmit", prompt: "work on " + id, cwd: "/r/" + id, ...more }, from); for (let i = 0; i < n; i++) { R.post(id, { file_path: "", tool_use_id: id + i, tool_input: { file_path: `/r/${id}/f${i % 9}.js` } }, from + i); R.post(id, { hook_event_name: "Usage", message_id: id + i, model: "claude-opus-4-6", input: 10, output: 5 }, from + i); } };
test("the viewer opens on the newest session, knows the others by their notes, and fetches one when it is picked", async () => {
  const R = relay(); feed(R, "old", T - 5000, 40); feed(R, "run", T - 60, 30); const V = load(); V.get("console = { ...console, warn() {} }"); V.get('renderPanels = () => {}');
  Object.assign(V.ctx, { fetch: async (p) => ({ ok: true, status: 200, json: () => R.get(p) }), setTimeout: () => 1, clearTimeout() {} });
  await V.get("poll")(); await until(() => V.get('sessions.get("run").note === null'), "run is filled"); assert.equal(V.get("current"), "run"); assert.equal(V.get("state.calls.length"), 30);
  assert.equal(V.get('sessions.get("old").events.length'), 0); assert.equal(V.get('sessions.get("old").goalText'), "work on old"); assert.ok(!R.asked.some((p) => /session=old/.test(p)));
  assert.equal(V.get("windowAt")(T + 400), 70 * 15, "the 5-hour gauge counts the sessions that are not here, too");
  V.get('pick("old", true)'); assert.equal(V.get("state.calls.length"), 0); await until(() => V.get('sessions.get("old").note === null'), "old is filled"); assert.equal(V.get("state.calls.length"), 40); assert.equal(V.get("windowAt")(T + 400), 70 * 15); assert.equal(V.get("state.root ?? sessions.get('old').root"), "/r/old");
});
test("a relay with nothing on it opens an empty page", async () => {
  const R = relay(), V = load(); V.get('renderPanels = () => {}'); Object.assign(V.ctx, { fetch: async (p) => ({ ok: true, status: 200, json: () => R.get(p) }), setTimeout: () => 1, clearTimeout() {} }); await V.get("poll")(); assert.equal(V.get("current"), null); assert.equal(V.get("pollFails"), 0);
});
