// Tests of how the chip view tells things (relay/src/chip.html): the names setting, the text round Claude's cylinder, the subagents' holograms, the small screens on the machines, and the watchtower over the files.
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
  const C = vm.runInContext(src + "\n;({ setNames, DIST, fitOf, get naming() { return naming; }, ROOMS, L: () => M.ext.life, MODS, REC, SKINS, packets, trucks, addRow, show, frame, goInside, openRoom, balls, under, isOver, nextSession, HOLD_ON, DEPOT, now: () => now, F: MODS.find((m) => m.id === 'factory')._, A: MODS.find((m) => m.id === 'agents'), get M() { return M; } })", ctx); let ms = 0, n = 0, sid = "s";
  const ev = (o, ts = clock.t) => C.addRow({ seq: ++n, ts, event: { session_id: sid, cwd: "/r", ...o } }, true);
  const call = (tool_name, tool_input, x = {}) => { const tool_use_id = "u" + ++n; ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...x }); return (r = {}, bad) => ev(bad ? { hook_event_name: "PostToolUseFailure", tool_name, tool_input, tool_use_id, error: "exit 1", ...x } : { hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id, tool_response: r, ...x }); };
  return { C, errors, ev, call, clock, show: (id) => C.show((sid = id)), step: (k = 1, dt = 1 / 60) => { for (let i = 0; i < k; i++) { ms += dt * 1000; clock.t += dt; C.frame(ms); } } };
}
const agent = (id) => ({ agent_id: id, agent_type: "Explore" }), said = (L) => L.flatMap((o) => o.L).join(" | ");

test("names are off until you ask for them, and the choice is one of three", () => {
  const { C } = load(); assert.equal(C.naming, 0); C.setNames("partial"); assert.equal(C.naming, 1); C.setNames("full"); assert.equal(C.naming, 2); C.setNames("nonsense"); assert.equal(C.naming, 0);
});
test("the cylinder says what Claude does now, its last step and the goal, never a reply's words", () => {
  const { C, errors, ev, call, clock, show, step } = load(); show("a"); C.goInside(true); step(20, .05); const s = () => C.M.ext.factory, two = () => C.F.mindWords(s(), clock.t).map((w) => w.text);
  assert.match(two()[0], /at rest/); ev({ hook_event_name: "UserPromptSubmit", prompt: "Fix the cache meter " + "word ".repeat(60) + "ENDOFPROMPT" }); step(20, .05); assert.match(two()[0], /thinking/); assert.match(two()[1], /goal: Fix the cache meter/);
  const end = call("Bash", { command: "npm test" }); step(20, .05); assert.match(two()[0], /npm test/); assert.ok(C.F.mindWords(s(), clock.t)[0].key === C.F.mindWords(s(), clock.t + 5)[0].key, "a second that passes starts nothing again"); end(); ev({ hook_event_name: "Typed", text: "REPLYWORD here" }); step(20, .05);
  assert.match(two()[1], /last step/); assert.ok(!two().join().includes("REPLYWORD")); assert.ok(!two().join().includes("ENDOFPROMPT")); assert.deepEqual(errors, []);
});
for (const calm of [false, true]) test(`one hologram a running subagent, none left out${calm ? ", with reduced motion" : ""}`, () => {
  const { C, errors, ev, call, show, step } = load({ calm }); show("h"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20, .05); for (let i = 0; i < 30; i++) { ev({ hook_event_name: "SubagentStart", ...agent("x" + i) }); call("Read", { file_path: "/r/f" + i + ".rs" }, agent("x" + i)); }
  step(60, .05); const f = C.M.ext.factory.fleet; assert.equal(f.size, 30); const at = [...f.values()].map((o) => [o.x, o.y, o.z].map((v) => v.toFixed(3)).join()); assert.equal(new Set(at).size, 30, "each has its own place");
  for (let i = 0; i < 30; i++) ev({ hook_event_name: "SubagentStop", ...agent("x" + i) }); step(400, .05); assert.equal(C.M.ext.factory.fleet.size, 0); assert.deepEqual(errors, []);
});
test("in the hall the machine at work says its task, and every background command has its sign", () => {
  const { C, errors, ev, call, clock, show, step } = load(); show("m"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20, .05); const at = () => said(C.F.hallSlates(C.M.ext.factory, clock.t)); assert.equal(at(), "");
  const a = call("Grep", { pattern: "HOP_DELAY" }), b = call("Bash", { command: "npm test" }); step(5, .05); assert.match(at(), /HOP_DELAY/); assert.match(at(), /npm test \| ▸/); a(); b({}, true); step(5, .05); assert.match(at(), /npm test \| ✗ failed/); step(200, .05); assert.equal(at(), "");
  for (const c of ["npm run dev", "cargo watch"]) call("Bash", { command: c, run_in_background: true })({ backgroundTaskId: c }); step(400, .05); assert.match(at(), /npm run dev/); assert.match(at(), /cargo watch/); assert.deepEqual(errors, []);
});
for (const phone of [false, true]) test(`in the rooms too, and nothing stands over a machine without a call${phone ? ", on a phone" : ""}`, () => {
  const { C, errors, call, ev, clock, show, step } = load({ phone }); show("r"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); const jobs = [["shell", "Bash", { command: "cargo build" }, /cargo build/], ["search", "Grep", { pattern: "needle" }, /needle/], ["web", "WebFetch", { url: "https://docs.rs/x" }, /docs\.rs/], ["mcp", "mcp__github__list_pulls", {}, /list.pulls/], ["skill", "Skill", { skill: "dataviz" }, /dataviz/], ["files", "Edit", { file_path: "/r/src/a.rs", old_string: "a", new_string: "b" }, /a\.rs/]];
  for (const [id, tool, input, want] of jobs) { C.openRoom(id); step(40, .05); const r = C.ROOMS.get(id); if (id !== "files") assert.equal(said(r.sl || []), "", id + " at rest"); const end = call(tool, input); step(160, .05); assert.match(said(r.sl), want, id); end(); step(20, .05); assert.match(said(r.sl), /✓|file/, id); for (const o of r.sl) assert.ok([o.a, o.b, o.c, o.h, o.w1].every(Number.isFinite), id); }
  assert.deepEqual(errors, []);
});
test("the watchtower lights the files in use, and only those", () => {
  const { C, errors, ev, call, show, step } = load(); show("t"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); for (let i = 0; i < 12; i++) call("Read", { file_path: `/r/f${i}.rs` })(); step(300, .05); const L = () => [...C.L().watch.L].filter(([, o]) => o.k > .5).map(([k]) => k).sort(); assert.deepEqual(L(), []);
  const a = call("Read", { file_path: "/r/f3.rs" }), b = call("Edit", { file_path: "/r/f7.rs", old_string: "a", new_string: "b" }); step(200, .05); assert.deepEqual(L(), ["f:/r/f3.rs", "f:/r/f7.rs"]); for (const [k, o] of C.L().watch.L) { const f = C.M.blocks.get(k); assert.ok(Math.hypot(o.u - f.u, o.v - f.v) < .01, "the light stands on it"); }
  const tower = C.MODS.flatMap((m) => (m.id === "life" ? m.items(0) : [])).find((o) => o.card && o.card().h === "watchtower"); assert.match(tower.card().m, /f7\.rs and 1 other file/); a(); b(); step(200, .05); assert.deepEqual(L(), []); assert.match(tower.card().m, /no file is in use/); assert.deepEqual(errors, []);
});
test("the tower stands in the middle of the files, and no block is ever under it", () => {
  const { C, errors, call, show, step } = load(); show("m"); for (let i = 0; i < 400; i++) call("Read", { file_path: `/r/f${i}.rs` })(); step(5); const d = C.DIST.files, all = [...C.M.blocks.values()].filter((b) => b.d === d); assert.equal(all.length, 400);
  for (const b of all) assert.ok(Math.max(Math.abs(b.u - d.u), Math.abs(b.v - d.v)) - .026 * b.k > .035, `${b.label} at ${b.u - d.u}, ${b.v - d.v}`); assert.equal(new Set(all.map((b) => b.u + "," + b.v)).size, 400); assert.deepEqual(errors, []);
});
