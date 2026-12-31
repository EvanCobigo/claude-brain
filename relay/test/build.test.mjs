// The viewer keeps one builder per session and feeds it only new events (advance). It must give exactly what a full build gives, at every step.
import test from "node:test";
import assert from "node:assert/strict";
import { init, load, session } from "./harness.mjs";
import { genSession, diff, rng } from "./gen.mjs";

const D = load(), get = D.get, use = get("({ costSplit, timeline, reportOf, latencyOf, attentionOf, searchHits, summaryMd, stallOf, routeOf, delegation, stepNodes })");
get("console = { ...console, warn() {} }");   // broken events are skipped with one warning
const paths = (S) => { for (const p of [...S.layers.pulses, ...S.talk.waves]) use.routeOf(p); };   // routes are worked out when first drawn; do it in both

// the same events reach two sessions in polls of up to `size`; one is always built from scratch, the other goes on
// what the drawing leaves on nodes, pulses and the session's own store; compared once both have been drawn
const drawn = (k) => /^(wp|vx|st|tree|_wr|_wx)$/.test(k), memo = (k) => k === "tree" || k === "_wx";
function steps(seed, evs, size, { trim = 0, phone = false, look = "web", deep = false } = {}) {
  const V = phone || look !== "web" || deep ? load({ phone }) : D, step = V.get("stepAny"), web = V.get("(S) => { for (const p of [...S.layers.pulses, ...S.talk.waves]) webRoute(S, p); }"); V.get(`look = "${look}", deep = ${deep}`); V.ctx.Date = class extends Date { static now() { return clock; } }; let clock = 1.8e12;
  const r = rng(seed), a = V.api.newSession("s1"), b = V.api.newSession("s1"), advance = V.get("advance"), kept = { going: 0, back: 0, again: 0 };
  for (let i = 0; i < evs.length;) {
    const m = 1 + Math.floor(r() * size), I = b.inc, was = I && I.b; for (const s of [a, b]) { s.events.push(...evs.slice(i, i + m)); if (trim && s.events.length > trim) s.events.splice(0, trim >> 2); } i += m;
    const full = V.api.build(a), S = advance(b); kept[b.inc !== I ? "again" : b.inc.b !== was ? "back" : "going"]++;
    clock += 700; for (const n of full.layers.sets[1].nodes) if (n.kind === "d") delete n.zone; for (const n of S.layers.sets[1].nodes) if (n.kind === "d") delete n.zone;   // a folder's zone is worked out when it is placed
    paths(full); paths(S); assert.equal(diff(full, S, drawn), "", `seed ${seed}, after event ${i}`);
    step(full, S.last + 1); step(S, S.last + 1); if (look !== "prism") { web(full); web(S); } assert.equal(diff(full, S, memo), "", `drawn, seed ${seed}, after event ${i}`);
    const now = S.last + 1, read = (X) => [use.costSplit(X), use.timeline(X, now), use.reportOf(X, now), use.latencyOf(X, now), use.attentionOf(X, now), use.searchHits(X, "f1"), use.summaryMd(X, "x", now), use.stallOf(X, now), use.delegation(X, now)];
    assert.equal(diff(read(full), read(S)), "", `panels, seed ${seed}, after event ${i}`);   // reading it changes nothing: the next steps would differ
  }
  return kept;
}
test("feeding only new events gives exactly what a full build gives, after every poll", () => {
  const k = steps(1, genSession(1, 900, { files: 40 }), 25); assert.ok(k.going > 40 && k.again <= 2, JSON.stringify(k));
});
test("the folder is known from the first event on: the second build goes on from the first, and does not begin again", () => {
  const evs = genSession(3, 200, {}).map((x) => ({ ...x, event: { cwd: "/r", ...x.event } })), s = D.api.newSession("s1"); assert.ok(!s.root); s.events.push(...evs.slice(0, 150)); const advance = get("advance"); advance(s); const was = s.inc.b; assert.ok(s.root); s.events.push(...evs.slice(150)); const S = advance(s); assert.equal(s.inc.b, was, "all of it was read twice");
  const all = D.api.newSession("s1"); all.phys = s.phys; all.events.push(...evs); assert.equal(diff(D.api.build(all), S), "");
});
test("the same when events arrive late (it goes back to a saved copy), and with broken events", () => {
  const k = steps(2, genSession(2, 1500, { files: 60, late: .03 }), 30); assert.ok(k.back > 4, JSON.stringify(k));
  steps(3, genSession(3, 500, { files: 30, late: .05, odd: true }), 20);
});
test("the same when the history is trimmed, and on a phone", () => { steps(4, genSession(4, 900, { files: 50, late: .02 }), 40, { trim: 400, phone: true }); });
for (const [i, o] of [{ look: "prism" }, { look: "brain" }, { deep: true }].entries()) test("the same in the other views: " + JSON.stringify(o), () => { steps(9 + i, genSession(9 + i, 700, { files: 50, late: .03 }), 30, o); });
test("the project's folder known only after the first events: earlier paths are read again with it", () => {
  const e = (ts, o) => ({ ts, event: { session_id: "s1", hook_event_name: "PreToolUse", tool_name: "Read", tool_use_id: "u" + ts, ...o } });
  steps(5, [e(1, { tool_input: { file_path: "/r/a.rs" } }), e(2, { cwd: "/r", tool_input: { file_path: "/r/b.rs" } }), e(3, { tool_input: { file_path: "/r/a.rs" } }), e(4, { tool_input: { file_path: "/r/c.rs" } })], 1);
});
test("the comparison itself notices a changed number, order or sharing", () => {
  const mk = () => ({ m: new Map([["a", 1], ["b", 2]]), l: [{ x: 1 }] }); assert.equal(diff(mk(), mk()), "");
  const a = mk(); a.l[0].x = 2; assert.notEqual(diff(a, mk()), ""); const b = mk(); b.m = new Map([["b", 2], ["a", 1]]); assert.notEqual(diff(b, mk()), "");
  const o = {}, p = { x: o, y: o }, q = { x: {}, y: {} }; assert.notEqual(diff(p, q), "");
});
test("one broken event does not stop the session", () => {
  const s = D.api.newSession("s1"), e = (ts, o) => ({ ts, event: { hook_event_name: "PreToolUse", cwd: "/r", tool_use_id: "u" + ts, ...o } });
  s.events = [e(1, { tool_name: "TodoWrite", tool_input: { todos: [null] } }), e(2, { tool_name: "Read", tool_input: { file_path: "/r/a.rs" } })];
  assert.ok(D.api.build(s).layers.sets[1].nodes.some((n) => n.key === "f:a.rs"));
});
test("replaying the past goes on event by event and equals a build of the events up to that moment", () => {
  const evs = genSession(6, 900, { files: 40, late: .05 }), src = { id: "s1", root: "/r", events: [] }, R = { phys: new Map() }, phys = new Map(), replayTo = get("replayTo"), t0 = evs[0].ts, t1 = Math.max(...evs.map((x) => x.ts)); let n = 0;
  for (let k = 1; k <= 60; k++) { while (n < evs.length && n < k * 20) src.events.push(evs[n++]); const at = t0 + (t1 - t0) * k / 62, want = D.api.build({ id: "s1", root: "/r", phys, events: src.events.filter((x) => x.ts <= at) }), S = replayTo(R, src, at); paths(want); paths(S); assert.equal(diff(want, S), "", "step " + k); }
});
test("the hash in two halves is 64-bit FNV-1a", () => {
  const big = (s) => { let h = 0xcbf29ce484222325n; for (const b of new TextEncoder().encode(s)) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; } return h; }, fnv = get("fnv"), mod = get("(s, sh, m) => { hash2(s); return hashMod(fnvHi, fnvLo, sh, m); }"), r = rng(7);
  for (let i = 0; i < 3000; i++) { let s = ""; for (let k = r() * 30; k > 0; k--) s += String.fromCharCode(r() * (i % 4 ? 128 : 65536)); const h = big(s), sh = [0, 8, 16, 24][i % 4], m = 1 + Math.floor(r() * 5000); assert.equal(fnv(s), h); assert.equal(mod(s, sh, m), Number((h >> BigInt(sh)) % BigInt(m))); }
});
test("token samples and learned limits: read event by event, the same as from the start", () => {
  const V = load(), evs = genSession(8, 1200, { late: .05 }), s = V.api.newSession("s1"), store = {}; V.get("localStorage").getItem = (k) => store[k] ?? null; V.get("localStorage").setItem = (k, v) => { store[k] = v; }; V.get("sessions").set("s1", s);
  const plain = (list) => { const seen = new Set(), out = []; for (const { ts, event: e } of list) { if (e.hook_event_name !== "Usage" || e.model === "<synthetic>" || (e.message_id && seen.has(e.message_id))) continue; seen.add(e.message_id); out.push([ts, (e.input || 0) + (e.output || 0) + (e.cache_write_5m || 0) + (e.cache_write_1h || 0) + (e.cache_read || 0)]); } return out; };
  let hits = []; for (let i = 0; i < evs.length; i += 40) { s.events.push(...evs.slice(i, i + 40)); if (i === 800) s.events.splice(0, 500); V.get("learnCeiling")(); const sm = plain(s.events); assert.equal(JSON.stringify(V.get("usageSamples")(s)), JSON.stringify(sm));
    let ch = false; for (const { ts, event: e } of s.events) { if (e.hook_event_name !== "Limit" || hits.some((h) => Math.abs(h[0] - ts) < 60)) continue; const n = sm.reduce((x, [t, k]) => t > ts - 18000 && t <= ts ? x + k : x, 0); if (n > 0) { hits.push([ts, n]); ch = true; } } if (ch) hits = hits.slice(-50); assert.equal(store.cbCeil || "[]", JSON.stringify(hits)); }
  assert.ok(hits.length > 0);
});
test("the poll: every 2 s, 10 s while hidden, backing off to 30 s on errors, at once when the page is back; never two at a time", async () => {
  const V = load(), waits = []; let calls = 0, ok = true, hold = null;
  Object.assign(V.ctx, { fetch: async () => { calls++; if (hold) await hold; if (!ok) throw new Error("offline"); return { ok: true, status: 200, json: async () => ({ events: [], next: 0, more: false, sessions: [], head: 0 }) }; }, setTimeout: (f, ms) => { waits.push(ms); return 1; }, clearTimeout() {} }); V.get("console = { ...console, warn() {} }");
  const poll = V.get("poll"); await poll(); assert.equal(waits.pop(), 2000);
  V.ctx.document.hidden = true; await poll(); assert.equal(waits.pop(), 10000);
  ok = false; V.ctx.document.hidden = false; const back = []; for (let i = 0; i < 6; i++) { await poll(); back.push(waits.pop()); } assert.deepEqual(back, [4000, 8000, 16000, 30000, 30000, 30000]);
  ok = true; const n = calls; V.get("wake")(); assert.equal(calls, n + 1); await new Promise((r) => setImmediate(r)); assert.equal(waits.pop(), 2000);
  let go; hold = new Promise((r) => { go = r; }); const p = poll(); await poll(); assert.equal(calls, n + 2); go(); await p;
});

test("the diff opens by itself only when the session ends while you watch, never on opening a page or a session that had ended", () => {
  const run = (endAgo) => { const v = load(), now = Date.now() / 1000; init(v.api); v.get("renderPanels = () => {}"); const s = session([[now - 60, { hook_event_name: "UserPromptSubmit", prompt: "go" }], [now - 40, { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/r/a.js", old_string: "a", new_string: "b" } }]], "e1");
    v.ctx.__s = s; v.get(`sessions.set("e1", __s); __s.dirty = true; __s.last = ${now}; pick("e1")`); assert.equal(v.get("diffOn"), false);
    s.events.push({ ts: now + endAgo, event: { session_id: "e1", cwd: "/r", hook_event_name: "SessionEnd" } }); v.get("__s.dirty = true; __s.inc = null; refreshSessions()"); assert.ok(v.get("state.endedAt"), "the end was read"); return v; };
  const old = run(-20); assert.equal(old.get("diffOn"), false);
  for (const k of ["prism", "brain", "web"]) { old.get(`setLook("${k}", false); refreshSessions()`); assert.equal(old.get("diffOn"), false, k); }
  const live = run(5); assert.equal(live.get("diffOn"), true); live.get(`setLook("prism", false); refreshSessions()`); assert.equal(live.get("diffOn"), false);
});

test("a name never flashes: it fades in and out, and one that lost its place waits before it returns", () => {
  const v = load(), g = v.get("({ wordsFor, wordOf, mayShow, fadeWord, WORD_WAIT })"); g.wordsFor("web", 0); assert.equal(g.fadeWord(g.wordOf("a", 0), true, 0), 1, "what is there when a view opens shows at once");
  let last = 0, t = 1; const step = (on) => { t += .033; const m = g.wordOf("b", t), a = g.fadeWord(m, on && g.mayShow(m, t), t); assert.ok(Math.abs(a - last) < .06, `${last} to ${a}`); last = a; return m; };
  for (let i = 0; i < 40; i++) step(true); assert.equal(last, 1); step(false); for (let i = 0; i < 40; i++) step(true); assert.equal(last, 0, "it waits");
  for (let i = 0; i < 80; i++) step(true); assert.equal(last, 1, "and comes back");
});
