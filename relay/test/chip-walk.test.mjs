// Tests of the chip view's tubes, detail setting, coin room, GitHub links and walk mode (relay/src/chip.html).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

const errors = [];
function load(calm = false) {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1], store = new Map(), hand = {}, keys = [];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const canvas = () => new Proxy(function () {}, { get: (t, k) => (k === "addEventListener" ? (type, f) => (hand[type] ??= f) : stub()[k]), set: () => true }); // the board's canvas is the first that listens
  const con = { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, clock = { t: 1e6 }, D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: (tag) => (tag === "canvas" ? canvas() : stub()), body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }, history: { replaceState() {} }, matchMedia: () => ({ matches: calm }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener(type, f) { if (type === "keydown") keys.push(f); }, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: con, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ ROOMS, DEPOT, MODS, tubeWay, setDetail, tune, ghLink, addRow, show, frame, goInside, openRoom, proj, balls, trucks, get aim() { return aim; }, get detail() { return detail; }, get lvl() { return lvl; }, get inside() { return inside; }, get room() { return room; }, get GUEST() { return GUEST; }, get M() { return M; } })", ctx);
  let ms = 0, n = 0; const run = (k) => { for (let i = 0; i < k; i++) { ms += 40; clock.t += .04; api.frame(ms); } }, ev = (o) => api.addRow({ seq: ++n, ts: clock.t, event: { session_id: "s", cwd: "/r", ...o } }, true);
  const drag = (dx, dy) => { const at = (k, n) => hand[k]({ pointerId: 1, button: 0, clientX: 600 + dx * n, clientY: 400 + dy * n, preventDefault() {} }); at("pointerdown", 0); at("pointermove", .2); at("pointermove", 1); at("pointerup", 1); };
  const key = (k) => { for (const f of keys) f({ key: k, target: null, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); };
  return { api, run, ev, drag, key, clock, store, mod: (id) => api.MODS.find((m) => m.id === id) };
}

test("the tubes join every room and every agent, along the ring and never across Claude's chip", () => {
  const { api: C } = load(), ends = ["claude", ...Object.keys(C.DEPOT), { u: .32, v: -.1 }, { u: -.25, v: .3 }];
  for (const a of ends) for (const b of ends) { if (a === b) continue; const p = C.tubeWay(a, b); assert.ok(p.length >= 2); for (let i = 1; i < p.length; i++) for (let k = 0; k <= 8; k++) { const u = p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / 8, v = p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / 8; assert.ok(Number.isFinite(u + v)); assert.ok(Math.hypot(u, v) > .215, `${JSON.stringify(a)} to ${JSON.stringify(b)}`); } }
});
test("only messages between you and Claude go by truck; the rest are balls, errors red", () => {
  const { api: C, run, ev } = load(); C.show("s"); run(2); ev({ hook_event_name: "UserPromptSubmit", prompt: "please look at this file for me now" }); assert.ok(C.trucks.length > 0); assert.equal(C.balls.length, 0); const t = C.trucks.length;
  ev({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "/r/a.js" }, tool_use_id: "1" }); assert.equal(C.trucks.length, t); run(3); assert.ok(C.balls.length > 0); run(150);
  ev({ hook_event_name: "PostToolUseFailure", tool_name: "Read", tool_input: { file_path: "/r/a.js" }, tool_use_id: "1", error: "no" }); assert.ok(C.balls.some((b) => b.col === "#ff6a5e" || b.bad)); run(200); assert.deepEqual(errors, []);
});
test("the detail level is kept on this device; auto falls when pictures come slowly and does not climb back at once", () => {
  const { api: C, store, run } = load(); assert.equal(C.detail, "auto"); C.setDetail("high"); assert.equal(C.lvl, 2); assert.equal(store.get("cbDetail"), "high"); for (let i = 0; i < 300; i++) C.tune(60, 40); assert.equal(C.lvl, 2);
  C.setDetail("auto"); run(1); for (let i = 0; i < 60; i++) C.tune(40, 30); assert.equal(C.lvl, 1); for (let i = 0; i < 60; i++) C.tune(40, 30); assert.equal(C.lvl, 0); for (let i = 0; i < 1200; i++) C.tune(16, 3); assert.equal(C.lvl, 0);
});
test("a file links to GitHub only when the repository is known", () => {
  const { api: C, ev, run } = load(); C.show("s"); ev({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "/r/src/a b.js" }, tool_use_id: "1" }); let l = C.ghLink("/r/src/a b.js"); assert.ok(!l.url); assert.ok(l.note);
  ev({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git remote -v" }, tool_use_id: "2" }); ev({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "git remote -v" }, tool_use_id: "2", tool_response: { stdout: "origin\thttps://github.com/you/thing.git (fetch)\norigin\thttps://github.com/you/thing.git (push)" } });
  l = C.ghLink("/r/src/a b.js"); assert.match(l.url || "", /^https:\/\/github\.com\/you\/thing\/blob\/.+\/src\/a%20b\.js$/); assert.ok(!C.ghLink("/elsewhere/x.js").url); run(2);
});
test("the coin room counts every token once, keeps when, and splits by room as an estimate", () => {
  const { api: C, ev, clock, mod, run } = load(); C.show("s"); const use = (id, n) => ev({ hook_event_name: "Usage", message_id: id, model: "claude-opus-5-5", input: n, output: 0 }), Z = () => C.M.ext.coins;
  use("a", 1000); assert.equal(Z().rooms.hall, 1000); use("a", 1000); assert.equal(Z().tok, 1000);
  ev({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" }, tool_use_id: "1" }); ev({ hook_event_name: "PreToolUse", tool_name: "Grep", tool_input: { pattern: "x" }, tool_use_id: "2" }); use("b", 3000); assert.equal(Z().rooms.shell, 1500); assert.equal(Z().rooms.search, 1500);
  clock.t += 7200; use("c", 90000); clock.t += 3600; use("d", 500); const c = mod("coins")._.chart(); assert.equal(c.cols.reduce((n, o) => n + o.tok, 0), C.M.tokens); assert.ok(c.cols.length <= 24); assert.equal(c.top.tok, 90000); assert.equal(c.who, "hall"); assert.ok(c.spike); assert.match(mod("coins")._.saysSpike(c), /estimate/);
  assert.equal(Math.round(Object.values(Z().rooms).reduce((a, b) => a + b, 0)), C.M.tokens); C.openRoom("coins"); run(60); for (const n of [0, 5e4, 5e6, 5e8]) assert.ok(n / mod("coins")._.worth(n) <= 160); assert.deepEqual(errors, []);
});
for (const calm of [false, true]) test("walk mode: through a door, by tube, into the hall and out again" + (calm ? ", with reduced motion" : ""), () => {
  const { api: C, ev, run, mod } = load(calm), W = mod("walk")._; C.setDetail("high"); C.show("s"); ev({ hook_event_name: "SubagentStart", agent_id: "ag", agent_type: "Explore" }); run(5); W.start(); assert.equal(W.at, ""); run(60);
  const r = C.ROOMS.get("shell"); W.tapTo(...C.proj(r.u, r.v)); run(400); assert.equal(W.at, "shell"); assert.equal(C.room, r); assert.ok(W.free(W.me.a, W.me.b)); // on foot
  W.keys.add("arrowdown"); for (let i = 0; i < 300; i++) { run(1); assert.ok(W.at !== "shell" || W.free(W.me.a, W.me.b), "never inside a machine"); } W.keys.clear(); if (W.at !== "shell") W.goIn("shell"); run(20);
  for (const id of ["search", "you", "hall", "coins", "agent:ag", "files"]) { W.ride(id); if (!calm) assert.equal(W.at, "ride"); run(calm ? 5 : 130); assert.equal(W.at, id); run(60); assert.ok(W.free(W.me.a, W.me.b), id); W.act(); run(5); }
  W.goIn("hall"); run(30); W.keys.add("w"); W.goOut(); W.keys.clear(); assert.equal(W.at, ""); run(60); assert.equal(C.inside, 0); assert.ok(W.free(W.me.a, W.me.b)); W.act(); run(30); assert.equal(W.at, "hall");
  C.openRoom("web"); run(5); assert.equal(W.at, "web", "you come along when a room is opened another way"); W.stop(); assert.equal(C.GUEST, null); run(20); assert.deepEqual(errors, []);
});
test("a drag turns the other way round: on the board, in the hall and in a room the near side goes against the hand, and the arrow keys agree", () => {
  const { api: C, ev, run, drag, key } = load(); C.show("s"); ev({ hook_event_name: "UserPromptSubmit", prompt: "hi" }); run(5);
  const moves = (act) => { Object.assign(C.aim, { yaw: 0, tilt: 0 }); run(150); const o = C.room ? [C.room.u, C.room.v].map((x) => (typeof x === "function" ? x()[0] : x)) : [0, 0], d = .1 / C.aim.zoom, q = [o[0] + d, o[1] + d], a = C.proj(...q); act(); run(150); const b = C.proj(...q); return [b[0] - a[0], b[1] - a[1]]; };
  for (const [name, go] of [["board", () => C.goInside(false)], ["hall", () => C.goInside(true)], ["room", () => C.openRoom("shell")]]) {
    go(); run(150);
    for (const [how, right, left, down, up] of [["drag", () => drag(120, 0), () => drag(-120, 0), () => drag(0, 60), () => drag(0, -60)], ["key", () => key("ArrowRight"), () => key("ArrowLeft"), () => key("ArrowDown"), () => key("ArrowUp")]]) {
      assert.ok(moves(right)[0] < -1, `${name}, ${how} right: the near side goes left`); assert.ok(moves(left)[0] > 1, `${name}, ${how} left: the near side goes right`);
      assert.ok(moves(down)[1] < -1, `${name}, ${how} down: the near side goes up`); assert.ok(moves(up)[1] > 1, `${name}, ${how} up: the near side goes down`);
    }
  }
  assert.deepEqual(errors, []);
});
test("on foot a drag to the right looks right, and a drag down looks down", () => {
  const { api: C, ev, run, drag, mod } = load(), W = mod("walk")._; C.show("s"); ev({ hook_event_name: "UserPromptSubmit", prompt: "hi" }); run(5); W.start(); run(60);
  for (const at of ["", "hall"]) {
    if (at) { W.goIn(at); run(60); } const look = () => [C.GUEST.yaw, C.GUEST.pitch]; let a = look(); const right = [-Math.sin(a[0]), Math.cos(a[0])]; drag(120, 0); let b = look(); // to the right of where you looked: the eye's own right (`eyeCam`)
    assert.ok(Math.cos(b[0]) * right[0] + Math.sin(b[0]) * right[1] > .05, "right"); assert.equal(b[1], a[1]); a = b; drag(0, 60); b = look(); assert.ok(b[1] < a[1] - .02, "down"); assert.equal(b[0], a[0]);
  }
  W.stop(); assert.deepEqual(errors, []);
});
