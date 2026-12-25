// Tests of the small rooms inside the subagents' chips (relay/src/chip.html, slot "agent rooms"): the page's script runs in a vm with a do-nothing DOM.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load() {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date, Math, console, fetch: async () => ({}) });
  return vm.runInContext(src + "\n;({ apply, newModel, MODS, ROOMS, openAgentRoom: (id) => openAgentRoom(id), roomOpen: () => roomOpen(), closeRoom: () => closeRoom(), tick: (s) => { now += s; }, setClock(f) { clock = f; }, get M() { return M; }, set M(m) { M = m; } })", ctx);
}
const C = load(), R = C.MODS.find((m) => m.id === "agentrooms"), S = () => C.M.ext.agentrooms, A = (id) => S().ag.get(id), plain = (x) => JSON.parse(JSON.stringify(x));
let t = 1000, n = 0; C.setClock(() => t);
const fresh = () => { C.M = C.newModel("s"); t = 1000; C.tick(2); };
const ev = (hook_event_name, x = {}, dt = 1) => C.apply({ ts: (t += dt), event: { hook_event_name, session_id: "s", cwd: "/r", ...x } }, true);
const pre = (ag, tool_name, tool_input = {}) => { const tool_use_id = "u" + ++n; ev("PreToolUse", { tool_name, tool_input, tool_use_id, ...(ag ? { agent_id: ag } : {}) }); return tool_use_id; };
const post = (ag, id, tool_name, x = {}) => ev(x.error ? "PostToolUseFailure" : "PostToolUse", { tool_name, tool_use_id: id, tool_response: {}, ...x, ...(ag ? { agent_id: ag } : {}) });
const spawn = (by, id, kind, description, tie = true) => { const u = pre(by, "Agent", { subagent_type: kind, description, prompt: "the whole secret prompt" }); ev("SubagentStart", { agent_id: id, agent_type: kind, ...(tie ? { parent_tool_use_id: u } : {}) }); return u; };
const now = (id) => R.nowOf(S(), A(id), t);

test("each call sends the worker to its station", () => {
  const at = (tool_name, tool_input = {}) => R.tell({ tool_name, tool_input }, "/r").st;
  assert.deepEqual([at("Read", { file_path: "/r/a.rs" }), at("Edit", { file_path: "/r/a.rs" }), at("Bash", { command: "ls -la" }), at("Bash", { command: "cd x && cargo test --quiet" }), at("Bash", { command: "npm run test" }), at("Bash", { command: "rg foo src" }), at("Grep", { pattern: "x" }), at("WebFetch", { url: "https://a.dev/x" }), at("mcp__a__b"), at("Skill", { skill: "x" }), at("Agent"), at("TodoWrite"), at("Whatever")],
    ["read", "edit", "term", "test", "test", "search", "search", "web", "rack", "rack", "door", "board", "rack"]);
  assert.equal(at("Bash", { command: "cat test/latest.txt" }), "term"); assert.equal(at("Bash", {}), "term"); assert.equal(at("Read"), "read");
});
test("task, counters and state come from the agent's own events; the prompt is never kept", () => {
  fresh(); spawn(null, "a", "Explore", "Find the callers"); assert.equal(A("a").desc, "Find the callers"); assert.equal(now("a").word, "thinking");
  const u = pre("a", "Read", { file_path: "/r/src/x.rs" }); assert.deepEqual([now("a").word, now("a").text, now("a").st], ["reading", "src/x.rs", "read"]); post("a", u, "Read"); assert.equal(now("a").word, "thinking");
  const main = pre(null, "Read", { file_path: "/r/src/other.rs" }); post(null, main, "Read"); assert.equal(A("a").calls, 1); assert.equal(A("a").files.size, 1);
  const use = { agent_id: "a", message_id: "m1", model: "claude-opus-5-5", input: 1000, output: 1000, cache_read: 9000 }; ev("Usage", use); ev("Usage", use); assert.equal(A("a").tokens, 11000); assert.ok(Math.abs(A("a").cost - .0258) < 1e-9);
  assert.ok(!JSON.stringify([...S().ag.values(), ...S().spawn.values()]).includes("secret"));
});
test("a failed call lights the lamp until something works again; a failed agent keeps its reason", () => {
  fresh(); const s = spawn(null, "a", "x", "Do it"); post("a", pre("a", "Bash", { command: "npm test" }), "Bash", { error: "Exit code 1\n2 tests failed" }); assert.equal(A("a").fails, 1); assert.equal(A("a").bad.text, "2 tests failed"); assert.match(now("a").text, /the tests failed/);
  post("a", pre("a", "Read", { file_path: "/r/a" }), "Read"); assert.equal(A("a").bad, null);
  ev("SubagentStop", { agent_id: "a" }); assert.equal(now("a").word, "done"); post(null, s, "Agent", { error: "Could not finish" }); assert.deepEqual([now("a").word, now("a").text], ["failed", "Could not finish"]);
});
test("waiting says for what: your OK, your answer, its own agents", () => {
  fresh(); spawn(null, "a", "x", "Do it"); let u = pre("a", "Bash", { command: "git push" }); ev("PermissionRequest", { agent_id: "a", tool_name: "Bash", tool_use_id: u }); assert.deepEqual([now("a").sign, now("a").text], ["YOUR OK", "to use git push"]); post("a", u, "Bash"); assert.equal(A("a").wait, null);
  u = pre("a", "AskUserQuestion"); assert.equal(now("a").sign, "ANSWER"); post("a", u, "AskUserQuestion"); assert.equal(now("a").word, "thinking");
  const s = spawn("a", "b", "y", "A part of it"); assert.equal(A("b").by, "a"); assert.equal(now("a").sign, "AGENTS"); assert.match(now("a").text, /#2 A part of it/); ev("SubagentStop", { agent_id: "b" }); assert.equal(now("b").text, "answer sent to #1"); post("a", s, "Agent", { tool_response: { agentId: "b" } }); assert.equal(now("a").word, "thinking");
});
test("parallel agents of one kind: the result settles whose task was whose", () => {
  fresh(); const u1 = pre(null, "Agent", { subagent_type: "x", description: "one" }), u2 = pre(null, "Agent", { subagent_type: "x", description: "two" }); ev("SubagentStart", { agent_id: "a", agent_type: "x" }); ev("SubagentStart", { agent_id: "b", agent_type: "x" });
  assert.deepEqual([A("a").desc, A("b").desc], ["one", "two"]); post(null, u1, "Agent", { tool_response: { agentId: "b" } }); assert.deepEqual([A("a").desc, A("b").desc], ["two", "one"]); assert.deepEqual([A("a").end, A("b").end], [null, "done"]);
  post(null, u2, "Agent", { tool_response: { agentId: "a", status: "async_launched" } }); assert.equal(A("a").end, null, "a background agent works on");
  ev("SubagentStart", { agent_id: "c", agent_type: "other" }); assert.equal(A("c").desc, "", "no guess when nothing fits");
  pre("b", "Read", { file_path: "/r/a" }); assert.equal(A("b").end, null, "sent out again"); ev("SessionEnd"); assert.equal(now("b").word, "stopped");
});
test("the writing never overlaps and stays on the wall, at any size and with long names", () => {
  fresh(); const long = "an-extremely-long-name-".repeat(9); spawn(null, "a", long, "日本語のとても長い説明文 " + "word ".repeat(60)); for (let i = 0; i < 9; i++) post("a", pre("a", ["Read", "mcp__" + long + "__" + long, "Bash"][i % 3], { file_path: "/r/" + "deep/".repeat(40) + long, command: "x".repeat(300) }), "Bash", i % 2 ? { error: "e".repeat(200) } : {}); pre("a", "WebSearch", { query: "q".repeat(400) }); pre("a", "Read", { file_path: "/r/" + long + "/x.rs" }); ev("Usage", { agent_id: "a", message_id: "z", model: "claude-opus-5-5", input: 9e8, output: 9e7 });
  spawn(null, "b", "x", ""); spawn("b", "c", "y", "part"); const L = (s) => [...s].reduce((q, c) => q + (c.codePointAt(0) > 0x2e7f ? 2 : 1), 0);
  for (const id of ["a", "b", "c"]) for (const cw of [.55, .602, .62]) for (let W = 160; W <= 900; W += 71) for (let H = Math.ceil(Math.max(10.5, Math.min(16, W / (W >= 560 ? 54 : 29))) * 6.63); H <= 420; H += 23) {
    const T = R.plan(S(), A(id), W, H, t + 5000, cw).filter((x) => x.k === "t"); assert.ok(T.some((x) => x.s.startsWith("#")) && T.length > 2);
    for (const x of T) { assert.ok(Math.abs(x.w - L(x.s) * x.f * cw) < 1e-6 && x.f >= 9); assert.ok(x.x >= 0 && x.x + x.w <= W + .5 && x.y >= 0 && x.y + x.h <= H + 1, `${id} ${W}x${H} outside: ${x.s} ${x.x + x.w} ${x.y + x.h}`); }
    for (let i = 0; i < T.length; i++) for (let j = 0; j < i; j++) { const p = T[i], q = T[j]; assert.ok(!(p.x < q.x + q.w - .5 && q.x < p.x + p.w - .5 && p.y < q.y + q.h - 1 && q.y < p.y + p.h - 1), `${id} ${W}x${H}: "${p.s}" on "${q.s}"`); }
  }
});
test("eighteen rooms at once, opened by agent id; they go with the session", () => {
  fresh(); for (let i = 0; i < 18; i++) { spawn(null, "g" + i, "Explore", "job " + i); for (let k = 0; k < 30; k++) post("g" + i, pre("g" + i, "Read", { file_path: "/r/f" + k }), "Read"); }
  for (let i = 0; i < 18; i++) { assert.equal(C.openAgentRoom("g" + i), true); assert.equal(C.roomOpen(), "agent:g" + i); const r = C.ROOMS.get("agent:g" + i); assert.equal(r.title, `#${i + 1} Explore`); assert.ok(r.u().every(Number.isFinite)); r.step(.016, t); r.draw(1, .016, t); r.draw(.4, .016, t); }
  assert.ok(A("g0").steps.length <= 8 && A("g0").at.read.rows.length <= 5 && A("g0").open.size === 0); assert.equal(C.openAgentRoom("nobody"), false);
  const r = C.ROOMS.get("agent:g3"); fresh(); spawn(null, "g3", "Explore", "again"); C.openAgentRoom("g3"); assert.equal(C.ROOMS.get("agent:g3"), r, "the same room when the session is read again"); assert.equal(r.title, "#1 Explore");
  C.closeRoom(); fresh(); C.openAgentRoom("x"); assert.equal([...C.ROOMS.keys()].filter((k) => k.startsWith("agent:")).length, 0);
});
test("the worker walks to the call, brings the answer to the tube, and tidies up with the lights down", () => {
  fresh(); spawn(null, "a", "x", "Do it"); C.openAgentRoom("a"); const r = C.ROOMS.get("agent:a"), run = (s) => { for (let i = 0; i < s * 30; i++) { C.tick(1 / 30); r.step(1 / 30, t); } }; run(4); assert.equal(R.view().at, "board");
  const u = pre("a", "Edit", { file_path: "/r/a.rs" }); run(4); assert.equal(R.view().at, "edit"); assert.ok(R.view().bits.length <= 40); post("a", u, "Edit"); for (let i = 0; i < 40; i++) post("a", pre("a", "Read", { file_path: "/r/b" + i }), "Read"); assert.ok(R.view().q.length <= 3); run(9); assert.equal(R.view().at, "board");
  ev("SubagentStop", { agent_id: "a" }); let tube = false; for (let i = 0; i < 60; i++) { run(.1); tube = tube || R.view().cap != null; } assert.ok(tube); run(4); assert.ok(R.view().dim > .95 && R.view().m.keep && !R.view().job && !["sleep", "sit"].includes(R.view().m.pose), "nobody sleeps: with no call it looks after its workshop"); C.closeRoom();
});
test("the room keeps clear of the corner box, and its wall stays wide enough to read on a phone, upright and on its side", () => {
  for (const [w, top, h, box] of [[844, 92, 246, [618, 208]], [544, 92, 246, [328, 208]], [920, 92, 620, [660, 212]], [1280, 92, 620, [1060, 212]]]) { const r = R.space(w, top, h, box), x1 = r.w / 2 + r.f.S * 1.18, y0 = r.top + Math.max(0, (r.ah - 1.93 * r.f.ty * r.f.S - r.f.H * r.f.z * r.f.S) / 2); assert.ok(x1 <= box[0] || y0 >= box[1], `${w}x${h}: ${x1}, ${y0}`); }
  for (const [w, h] of [[390, 640], [375, 430], [390, 260], [618, 246]]) { const f = R.fit(w, h); assert.ok(2 * f.S >= 220, `${w}x${h}: ${2 * f.S}`); assert.ok(1.93 * f.ty * f.S + f.H * f.z * f.S <= h + 1, "it fits"); assert.ok(2.36 * f.S <= w, "in width too"); }
});
test("the picture of the room has the size of the page, not that of its pixels", () => { // on a phone (more than one pixel a point) its walls and floor were drawn larger than the things in it
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8"); assert.match(src, /hall\.style\.width = w;/); assert.match(src, /hall\.style\.height = h;/);
});
