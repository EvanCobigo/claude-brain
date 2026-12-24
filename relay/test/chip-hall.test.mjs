// Tests of what the chip view tells about the whole session (relay/src/chip.html): the screens in Claude's hall, the balls' way through its tube, the map in the corner, the agents' lanes, and which session is shown.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load({ calm = false, phone = false } = {}) {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1], errors = [], clock = { t: 1e6 };
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : k === "matches" ? calm : stub()), apply: () => stub(), set: () => true });
  const con = { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} }, matchMedia: () => ({ matches: calm, addEventListener() {} }),
    innerWidth: phone ? 390 : 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: con, fetch: async () => ({}) });
  const C = vm.runInContext(src + "\n;({ REC, SKINS, packets, trucks, addRow, show, frame, goInside, openRoom, balls, under, isOver, nextSession, HOLD_ON, DEPOT, now: () => now, F: MODS.find((m) => m.id === 'factory')._, A: MODS.find((m) => m.id === 'agents'), get M() { return M; } })", ctx); let ms = 0, n = 0, sid = "s";
  const ev = (o, ts = clock.t) => C.addRow({ seq: ++n, ts, event: { session_id: sid, cwd: "/r", ...o } }, true);
  const call = (tool_name, tool_input, x = {}) => { const tool_use_id = "u" + ++n; ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...x }); return (r = {}, bad) => ev(bad ? { hook_event_name: "PostToolUseFailure", tool_name, tool_input, tool_use_id, error: "exit 1", ...x } : { hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id, tool_response: r, ...x }); };
  return { C, errors, ev, call, clock, show: (id) => C.show((sid = id)), step: (k = 1, dt = 1 / 60) => { for (let i = 0; i < k; i++) { ms += dt * 1000; clock.t += dt; C.frame(ms); } } };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test("the screens: goal, what runs, what was done, thinking, context and this turn beside the one before, all from the events", () => {
  const { C, errors, ev, call, clock, show } = load(); show("a"); const s = () => C.M.ext.factory, get = (id) => plain(C.F.boards(s(), clock.t)).find((b) => b.id === id); assert.equal(get("goal").text, "no prompt yet"); assert.equal(get("now").big, "at rest"); assert.equal(get("think").rows[1].r, "");
  ev({ hook_event_name: "UserPromptSubmit", prompt: "Fix the **cache meter** in `usage.rs`" }); assert.equal(get("goal").text, "Fix the cache meter in usage.rs"); clock.t += 12; assert.equal(get("think").big, "12s"); assert.equal(get("think").unit, "now 12s");
  const read = call("Read", { file_path: "/r/src/usage.rs" }); assert.equal(get("think").big, "12s"); assert.equal(get("think").unit, "1 thought"); assert.equal(get("now").big, "working"); assert.match(get("now").rows[0].l, /usage\.rs/); clock.t += 2; read(); clock.t += 30; call("Edit", { file_path: "/r/src/usage.rs", old_string: "a", new_string: "b" })(); call("Bash", { command: "cargo test" })({}, true);
  let m = plain(C.F.mindNow(s(), clock.t)); assert.deepEqual([m.n, m.turn, m.all, m.longest], [2, 42, 42, 30]); const did = get("did").rows; assert.deepEqual(did.slice(0, 3).map((r) => r.m[0]), ["✗", "✓", "✓"]); assert.match(did[1].l, /^Edit usage\.rs/);
  ev({ hook_event_name: "Usage", message_id: "1", model: "claude-opus-5-5", input: 40000, output: 900, think: 700 }); ev({ hook_event_name: "Usage", message_id: "1", model: "claude-opus-5-5", input: 40000, output: 900, think: 700 }); assert.equal(C.M.thought, 700, "an answer counts once"); assert.equal(get("ctx").big, "20%"); assert.equal(get("think").rows[1].r, "700 tok");
  ev({ hook_event_name: "Stop" }); const t1 = get("turn"); assert.equal(t1.h, "LAST TURN"); assert.equal(t1.rows.find((r) => r.l === "commands").r, "1 1✗"); ev({ hook_event_name: "UserPromptSubmit", prompt: "ok, go on" }); assert.equal(get("goal").text, "Fix the cache meter in usage.rs", "a nod keeps the goal"); assert.equal(get("think").rows[0].r, "2×"); const t2 = get("turn"); assert.deepEqual([t2.h, t2.rows[1].r, t2.rows[1].d], ["THIS TURN", "0", "1 +1−1"]);
  ev({ hook_event_name: "UserPromptSubmit", prompt: "<system-reminder>SECRET</system-reminder>Now write the docs" }); assert.equal(get("goal").text, "Now write the docs"); assert.deepEqual(errors, []);
});
test("a reply's words are never on a screen, nor a prompt beyond its one short line", () => {
  const { C, ev, call, clock, show } = load(); show("w"); ev({ hook_event_name: "UserPromptSubmit", prompt: "word ".repeat(60) + "ENDOFPROMPT" }); ev({ hook_event_name: "Typed", text: "REPLYWORD here" }); call("Bash", { command: "ls" })(); const s = C.M.ext.factory, all = JSON.stringify([C.F.boards(s, clock.t), ...["goal", "now", "did", "think", "ctx", "turn"].map((id) => C.F.boardCard(s, id))]); assert.doesNotMatch(all, /REPLYWORD|ENDOFPROMPT/); assert.ok(s.goal.text.length <= 140);
});
test("thinking is counted the same when a session is read back, and an hour away is no thought", () => {
  const { C, ev, clock, show } = load(); show("x"); ev({ hook_event_name: "UserPromptSubmit", prompt: "one" }); clock.t += 5000; ev({ hook_event_name: "Stop" }); ev({ hook_event_name: "UserPromptSubmit", prompt: "two" }); clock.t += 8; ev({ hook_event_name: "Stop" }); const a = plain(C.F.mindNow(C.M.ext.factory, clock.t)); assert.deepEqual([a.n, a.all], [1, 8]); show("y"); show("x"); assert.deepEqual(plain(C.F.mindNow(C.M.ext.factory, clock.t)), a);
});
for (const phone of [false, true]) test(`every screen can be tapped, from every side of the hall${phone ? ", on a phone" : ""}`, () => {
  const { C, errors, ev, step, show } = load({ phone }); show("t"); ev({ hook_event_name: "UserPromptSubmit", prompt: "Look at the walls" }); C.goInside(true); step(90, .05); const seats = C.F.seats(); assert.equal(seats.length, 6); assert.deepEqual(plain(seats.map((s) => s[0])), [0, 1, 2, 3, 4, 5]); assert.equal(new Set(seats.map((s) => s.slice(1).join())).size, 6);
  const heads = new Set(); for (let x = 0; x < (phone ? 390 : 1280); x += 6) for (let y = 40; y < 560; y += 6) { const o = C.under(x, y); if (o?.card && !o.who) heads.add(o.card().h); } for (const h of phone ? ["context", "now"] : ["goal", "now", "just did", "thinking", "context"]) assert.ok(heads.has(h), h + " in " + [...heads].join()); assert.deepEqual(errors, []);
});
test("a ball's way through Claude's cylinder has no jump in it: down a chute into the floor, up inside the glass, and it melts in the mixture", () => {
  const at = load().C.F.marbleAt; for (const out of [true, false]) for (const i of [0, 1, 2, 3]) { let was = null, low = 9, glass = 0; for (let x = 0; x <= 1; x += .005) { const p = at({ out, i }, x); if (was) assert.ok(Math.hypot(p[0] - was[0], p[1] - was[1], p[2] - was[2]) < .075, `${out ? "out" : "in"} ${i}, at ${x.toFixed(3)}`); was = p; low = Math.min(low, p[2]); if (Math.hypot(p[0], p[1]) < .05 && p[2] > .05) glass++; if (p[2] > .5) assert.fail("never over the crown"); } assert.ok(low < 0, "through the floor"); assert.ok(glass > 20, "and in the glass"); if (!out) { assert.ok(was[3] < .02, "melted"); assert.ok(was[2] > .05, "in the mixture"); } }
  for (const calm of [false, true]) { const { C, errors, call, step, show } = load({ calm }); show("b"); C.goInside(true); step(90); const s = C.M.ext.factory; let out = 0, inn = 0, high = 0; const ends = []; let seen = 0;
    const real = C.REC.ball; C.REC.ball = (a, b, c, r, col, ...x) => { if (c > .08 && c < .5 && r < .02 && Math.hypot(a, b) < .05) high++; seen++; return real?.(a, b, c, r, col, ...x); };
    for (let i = 0; i < 700; i++) { if (i % 50 === 0 && i < 300) ends.push(call("Bash", { command: "ls " + i })); if (i % 50 === 40 && ends.length) ends.shift()(); step(); for (const o of s.surge) { if (o.out && o.hit) out++; if (!o.out && o.hit) inn++; } }
    let more = 0; while ((s.orbs.length || s.sock.length) && more < 1200) { step(); more++; } assert.ok(out && inn, "both ways"); assert.ok(calm || high > 5, "in the mixture: " + high); assert.equal(s.orbs.length, 0, "every one was taken"); assert.equal(s.sock.length, 0); assert.deepEqual(errors, []); }
});
test("the chamber: its hoops are where the mixture stands after 10 seconds and a minute, and a ball never touches the lid", () => {
  const { C, errors, ev, step, show, clock } = load(); show("c"); C.goInside(true); step(90); const s = C.M.ext.factory, F = C.F, level = () => .085 + (.42 - .085) * s.brew; ev({ hook_event_name: "UserPromptSubmit", prompt: "Think it over" }); const t0 = clock.t;
  for (const m of F.MARKS) { while (clock.t < t0 + m.sec) step(1, 1 / 10); if (m.sec >= 10) assert.ok(Math.abs(level() - m.c) < .006, `${m.sec} s: ${level()} and ${m.c}`); } step(60, .1); assert.ok(level() <= F.BREWMAX + 1e-6); assert.ok(level() >= F.MARKS.at(-1).c, "a minute is reached");
  for (let i = 0; i < 4; i++) for (let x = .33; x <= 1; x += .002) { const p = F.marbleAt({ out: false, i }, x); if (Math.hypot(p[0], p[1]) < .05) assert.ok(p[2] + .031 * p[3] < .418, `under the lid at ${x}: ${p[2]}`); } assert.deepEqual(errors, []);
});
test("the last three answers wind through the mixture in their own colours, unmixed, and are gone after a while", () => {
  for (const calm of [false, true]) { const { C, errors, call, step, show } = load({ calm }); show("d"); C.goInside(true); step(90); const s = C.M.ext.factory, real = new Set(), seen = new Set(); let most = 0;
    call("Read", { file_path: "/r/a.rs" })(); call("Bash", { command: "ls" })(); call("Grep", { pattern: "x" })(); call("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" })();
    for (let i = 0; i < 700; i++) { step(1, 1 / 20); for (const o of s.surge) if (!o.out) real.add(o.col); const on = (s.dye || []).filter((d) => d.k > 0); most = Math.max(most, on.length); for (const d of on) { seen.add(d.col); assert.ok(d.k <= 1); } assert.equal(new Set(on.map((d) => d.col)).size, on.length, "one thread a colour"); }
    assert.ok(seen.size > 1, "threads: " + seen.size); for (const c of seen) assert.ok(real.has(c), c + " is a ball's own colour"); assert.ok(most <= 3); assert.ok(s.dye.every((d) => d.k === 0), "gone"); assert.deepEqual(errors, []); }
});
test("nothing in the middle of the hall stands higher than its lid", () => {
  const { C, errors, ev, step, show } = load(); show("e"); ev({ hook_event_name: "UserPromptSubmit", prompt: "Think" }); C.goInside(true); step(200); let high = 0; const snake = C.REC.snake; C.REC.snake = (L, ...x) => { if (L.every((p) => Math.hypot(p[0], p[1]) < .09)) high = Math.max(high, ...L.map((p) => p[2])); return snake(L, ...x); }; step(3); assert.ok(high > .4 && high <= C.F.TOPZ + 1e-6, "" + high); assert.deepEqual(errors, []);
});
test("the map: a running call leads from who made it to its room, a ball under way to where it arrives", () => {
  const { C, errors, ev, call, step, show, clock } = load(); show("m"); ev({ hook_event_name: "UserPromptSubmit", prompt: "Go and look" }); step(5); const done = call("Bash", { command: "cargo test" }); ev({ hook_event_name: "SubagentStart", agent_id: "z", agent_type: "Explore" }); call("Grep", { pattern: "q" }, { agent_id: "z" }); step(1);
  const go = () => C.A.headed(C.A.whoDoes(C.M.ext.agents, clock.t)), L = go(); assert.deepEqual(plain(L.filter((o) => o.run).map((o) => [o.id, o.to])), [["main", "shell"], ["z", "search"]]); let ways = new Set(); for (let i = 0; i < 60; i++) { step(); for (const o of go()) if (!o.run) { ways.add(o.to); assert.ok(o.k >= 0 && o.k <= 1.001); } } assert.ok(ways.has("shell") && ways.has("search"), [...ways].join());
  for (const o of L.filter((o) => o.run)) { const e = o.path[o.path.length - 1], d = C.DEPOT[o.to]; assert.ok(Math.hypot(e[0] - d.u, e[1] - d.v) < .2); } done(); step(3); assert.ok(!go().some((o) => o.run && o.id === "main")); assert.deepEqual(errors, []);
});
test("the lanes: one an agent, under the one that started it, on one clock; following one forgets itself when it is gone", () => {
  const { C, ev, call, clock, show } = load(); show("l"); const S = () => C.M.ext.agents; assert.equal(C.A.lanesOf(S(), clock.t), null); ev({ hook_event_name: "UserPromptSubmit", prompt: "Send them out" }); for (let i = 0; i < 100; i++) { ev({ hook_event_name: "SubagentStart", agent_id: "a" + i, agent_type: "Explore" }); clock.t += .1; }
  const g = call("Grep", { pattern: "x" }, { agent_id: "a3" }); clock.t += 20; g(); const L = C.A.lanesOf(S(), clock.t); assert.equal(L.rows.length, 100, "nobody is left out"); const r = L.rows.find((x) => x.a.id === "a3"); assert.equal(r.blocks.length, 1); assert.equal(r.blocks[0][2], "search"); assert.ok(r.blocks[0][1] - r.blocks[0][0] > .5); for (const x of L.rows) assert.ok(x.x0 >= 0 && x.x1 <= 1 && x.x0 <= x.x1);
  C.A.focus("a3"); assert.equal(C.A.focused(), "a3"); show("other"); assert.equal(C.A.focused(), null);
});
test("which session is shown: a live one takes over from a dead one, but not from a pick, a question or a long command", () => {
  const { C } = load(), T = 5000, mk = (id, quiet, x = {}) => ({ id, last: T - quiet, ended: false, turn: false, waits: new Set(), ...x }), go = (a, b, o = {}) => C.nextSession([a, b], a.id, T, { pinned: false, stay: null, touched: 0, ...o }), live = mk("live", 2);
  assert.equal(go(mk("old", 200), live), "live"); assert.equal(go(mk("old", 5, { ended: true }), live), "live"); assert.equal(go(mk("old", 10), live), null, "still fresh"); assert.equal(go(mk("old", 100, { turn: true }), live), null, "in the middle of a turn"); assert.equal(go(mk("old", 1000, { waits: new Set(["q"]) }), live), null, "it waits for you");
  assert.equal(go(mk("old", 60), live, { pinned: true, touched: T - 300 }), null, "you chose it"); assert.equal(go(mk("old", 300, { turn: true }), live, { pinned: true }), null, "a long command"); assert.equal(go(mk("old", 700, { turn: true }), live, { pinned: true }), "live"); assert.equal(go(mk("old", 700), live, { pinned: true, touched: T - 10 }), null, "you are looking round in it");
  assert.equal(go(mk("old", 700), live, { stay: "old" }), null, "you went back to it"); assert.equal(go(mk("old", 700), mk("dead", 400), { pinned: true }), null, "nothing better"); assert.equal(C.nextSession([live], "gone", T), "live"); assert.equal(C.nextSession([], "gone", T), null);
});

// ----- the loader, the packages, and machines that feel their operators
test("tube hands take two balls at a time, from where they lie: nothing appears in a hand", () => {
  const { C, errors, call, step, show } = load(); show("two"); C.goInside(true); step(90); const s = C.M.ext.factory, hands = s.men.filter((w) => w.r === "tube"); for (let i = 0; i < 2; i++) { call("Bash", { command: "ls " + i }); call("Read", { file_path: "/r/a" + i }); call("Grep", { pattern: "p" + i }); } let most = 0, n = 0; const was = new Map();
  for (let i = 0; i < 700 && most < 2; i++) { step(1, 1 / 40); for (const w of hands) { const c = w.carry?.k === "orb" ? w.carry : null; if (c && was.get(w) !== c) { n++; most = Math.max(most, c.cols.length); assert.equal(c.from?.length, c.cols.length, "each ball comes from a place"); for (const p of c.from) assert.ok(Math.hypot(p[0] - w.a, p[1] - w.b) < .2, "within reach"); } was.set(w, c); } } assert.ok(n > 0); assert.equal(most, 2); assert.deepEqual(errors, []);
});
test("a prompt comes as packages: one a phrase, off the truck three at a time, and every one through the press", () => {
  const { C, errors, ev, step, show } = load(); show("pk"); C.goInside(true); step(90); const s = C.M.ext.factory, text = "please look at the cache meter and tell me why it drops so much when the relay starts again after a long night", want = C.packets(text).length; assert.ok(want > 4); C.trucks.length = 0; s.belt.length = 0; ev({ hook_event_name: "UserPromptSubmit", prompt: text }); assert.equal(C.trucks.filter((t) => t.up).reduce((n, t) => n + t.n, 0), want, JSON.stringify(C.trucks.map((t) => [t.n, t.up, t.t0])));
  let was = s.belt.length, all = 0, jump = 0; for (let i = 0; i < 900 && (all < want || s.belt.length); i++) { step(1, 1 / 30); const d = s.belt.length - was; if (d > 0) { all += d; jump = Math.max(jump, d); } was = s.belt.length; } assert.equal(all, want, "every package reached the belt"); assert.ok(jump <= 3, "at most three at a time"); assert.equal(s.belt.length, 0, "and went through the press"); assert.deepEqual(errors, []);
});
test("a machine follows its operator: the reels turn when the lever is pulled, not before", () => {
  const { C, errors, call, step, show } = load(); show("op"); C.goInside(true); step(60); const s = C.M.ext.factory, w = s.men.find((x) => x.r === "shell"); w.keep = null; const o = C.F.feel(s, "shell"); const t0 = o.turn; call("Bash", { command: "cargo build" }); let first = null; for (let i = 0; i < 900 && first == null; i++) { step(); if (o.turn > t0 + .5) first = i; } assert.ok(first != null, "the reels turn"); assert.ok(o.spin > 0); assert.deepEqual(errors, []);
});
test("every room has a house of its own look, and none is told by its colour alone", () => { const { C } = load(); for (const id of Object.keys(C.DEPOT)) assert.ok(C.SKINS[id]?.top, id); });
test("a slow chain of dots travels as one capsule, and none is lost", () => {
  const { C, errors, call, step, show } = load(); show("pod"); step(5); for (let i = 0; i < 12; i++) { call("Read", { file_path: `/r/f${i}.rs` }); step(2); } const L = C.balls, n = L.reduce((k, b) => k + (b.cols?.length || 1), 0); assert.ok(L.length < 12, "bundled: " + L.length); assert.ok(n >= 12, "none lost: " + n); assert.ok(L.length <= n / 2); assert.deepEqual(errors, []);
});
