// Tests of how the chip view tells things (relay/src/chip.html): the names setting and the other choices, the words in Claude's mixture, the subagents' drones and holograms, the small screens on the machines, and the watchtower over the files.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load({ calm = false, phone = false, kept = {} } = {}) {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1], errors = [], clock = { t: 1e6 };
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : k === "matches" ? calm : stub()), apply: () => stub(), set: () => true });
  const con = { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: (k) => kept[k] ?? null, setItem(k, v) { kept[k] = String(v); }, removeItem(k) { delete kept[k]; } }, history: { replaceState() {} }, matchMedia: () => ({ matches: calm, addEventListener() {} }),
    innerWidth: phone ? 390 : 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: con, fetch: async () => ({}) });
  const C = vm.runInContext(src + "\n;({ setNames, setOpt, OPTS, opt, get calm() { return calm; }, get spin() { return spin; }, get budget() { return budget; }, DIST, fitOf, get naming() { return naming; }, ROOMS, L: () => M.ext.life, MODS, REC, SKINS, packets, trucks, addRow, show, frame, goInside, openRoom, balls, under, isOver, nextSession, HOLD_ON, DEPOT, now: () => now, F: MODS.find((m) => m.id === 'factory')._, A: MODS.find((m) => m.id === 'agents'), get M() { return M; } })", ctx); let ms = 0, n = 0, sid = "s";
  const ev = (o, ts = clock.t) => C.addRow({ seq: ++n, ts, event: { session_id: sid, cwd: "/r", ...o } }, true);
  const call = (tool_name, tool_input, x = {}) => { const tool_use_id = "u" + ++n; ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...x }); return (r = {}, bad) => ev(bad ? { hook_event_name: "PostToolUseFailure", tool_name, tool_input, tool_use_id, error: "exit 1", ...x } : { hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id, tool_response: r, ...x }); };
  return { C, errors, ev, call, clock, show: (id) => C.show((sid = id)), step: (k = 1, dt = 1 / 60) => { for (let i = 0; i < k; i++) { ms += dt * 1000; clock.t += dt; C.frame(ms); } } };
}
const agent = (id) => ({ agent_id: id, agent_type: "Explore" }), said = (L) => L.flatMap((o) => o.L).join(" | ");

test("names are off until you ask for them, and the choice is one of three", () => {
  const { C } = load(); assert.equal(C.naming, 0); C.setNames("partial"); assert.equal(C.naming, 1); C.setNames("full"); assert.equal(C.naming, 2); C.setNames("nonsense"); assert.equal(C.naming, 0);
});
test("the words in the mixture are verbs: what Claude does now, what you asked for, what it just did, never a sentence or a reply's words", () => {
  const { C, errors, ev, call, clock, show, step } = load(); show("a"); C.goInside(true); step(20, .05); const s = () => C.M.ext.factory, W = () => C.F.brewVerbs(s(), clock.t).map((w) => w.text); assert.deepEqual([...W()], ["resting"]);
  ev({ hook_event_name: "UserPromptSubmit", prompt: "Fix the cache meter and add a test for the build. " + "word ".repeat(60) + "delete ENDOFPROMPT" }); step(20, .05); assert.ok(W().includes("fixing") && W().includes("adding")); assert.ok(!W().includes("building") && !W().includes("testing"), "the build and a test are things here"); assert.ok(!W().includes("deleting"), "only the goal line counts");
  const end = call("Bash", { command: "npm test" }); step(20, .05); assert.equal(W()[0], "testing"); end(); call("Read", { file_path: "/r/a.rs" })(); ev({ hook_event_name: "Typed", text: "REPLYWORD here" }); step(20, .05); assert.ok(W().includes("testing") && W().includes("reading"));
  for (const c of ["git commit -m x", "cargo build", "curl https://x.dev", "rm a", "ls"]) call("Bash", { command: c })(); step(20, .05); for (const w of W()) assert.match(w, /^[a-z]+ing$/); assert.equal(new Set(W()).size, W().length, "no word twice"); step(60, .05); for (const w of W().slice(1)) assert.ok(s().mash.has(w), w); assert.ok(s().mash.size <= 6); /* the first is the thinking word, which changes every few seconds */ assert.equal(new Set([...s().mash.values()].map((q) => q.slot)).size, s().mash.size, "a place each");
  C.setOpt("verbs", "off"); step(60, .05); assert.equal(s().mash.size, 0, "they melt away when you turn them off"); assert.deepEqual(errors, []);
});
test("the verbs of a goal are formed as one writes them", () => {
  const { C } = load(), w = (t) => [...C.F.wished(t)]; assert.deepEqual(w("Hide it, then move, stop and run"), ["hiding", "moving", "stopping", "running"]); assert.deepEqual(w("add, show, fix, explain"), ["adding", "showing", "fixing", "explaining"]); assert.deepEqual(w("plan and debug, clean up, keep"), ["planning", "debugging", "cleaning", "keeping"]); assert.deepEqual(w("the review of my plan"), []);
});
for (const calm of [false, true]) test(`one drone with a hologram for each running subagent, none left out${calm ? ", with reduced motion" : ""}`, () => {
  const { C, errors, ev, call, show, step } = load({ calm }); show("h"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20, .05); for (let i = 0; i < 30; i++) { ev({ hook_event_name: "SubagentStart", ...agent("x" + i) }); call("Read", { file_path: "/r/f" + i + ".rs" }, agent("x" + i)); }
  step(200, .05); const f = C.M.ext.factory.fleet; assert.equal(f.size, 30); assert.ok([...f.values()].every((o) => o.holo === 1)); const at = [...f.values()].map((o) => [o.x, o.y, o.z].map((v) => v.toFixed(3)).join()); assert.equal(new Set(at).size, 30, "each has its own place");
  for (let i = 0; i < 30; i++) ev({ hook_event_name: "SubagentStop", ...agent("x" + i) }); step(400, .05); assert.equal(C.M.ext.factory.fleet.size, 0); assert.deepEqual(errors, []);
});
test("a drone never moves while its hologram stands, and floats off when the work is done", () => {
  const { C, errors, ev, call, show, step } = load(); show("d"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20); const F = () => C.M.ext.factory.fleet, was = new Map(); let seen = 0, fell = 0;
  const run = (n) => { for (let i = 0; i < n; i++) { step(); for (const [id, f] of F()) { const o = was.get(id); if (o) { const d = Math.hypot(f.x - o[0], f.y - o[1], f.z - o[2]); if (d > 1e-6) assert.ok(f.holo === 0 || d < .003 && f.holo < .05, `${id} moved ${d} with holo ${f.holo}`); assert.ok(d < .02, "no jump: " + d); assert.ok(Math.abs(f.holo - o[3]) < .05, "it fades, it does not blink"); if (f.holo > 0 && f.holo < o[3]) fell++; } was.set(id, [f.x, f.y, f.z, f.holo]); if (f.holo === 1) seen++; } } };
  ev({ hook_event_name: "SubagentStart", ...agent("a") }); call("Read", { file_path: "/r/a.rs" }, agent("a")); run(200); assert.equal(F().get("a").holo, 1); ev({ hook_event_name: "SubagentStart", ...agent("b") }); call("Read", { file_path: "/r/b.rs" }, agent("b")); run(300); assert.equal(F().get("a").holo, 1); assert.equal(F().get("b").holo, 1); assert.ok(seen);
  fell = 0; ev({ hook_event_name: "SubagentStop", ...agent("a") }); run(20); assert.ok(F().has("a"), "the answer goes to Claude first"); run(900); assert.ok(fell > 10, "it fades before its drone goes"); assert.ok(!F().has("a")); assert.ok(F().has("b")); assert.deepEqual(errors, []);
});
test("the gnomes of light walk to the station of their call, never through a machine, and work there beside the crew", () => {
  const { C, errors, ev, call, show, step } = load(); show("w"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20); const s = () => C.M.ext.factory, was = new Map(); let walked = 0;
  const run = (n) => { for (let i = 0; i < n; i++) { step(); for (const [id, f] of s().fleet) { if (!f.dest) continue; const o = was.get(id); if (o) { const d = Math.hypot(f.w.a - o[0], f.w.b - o[1]); assert.ok(d < .03, `${id} jumped ${d}`); if (d > .001) walked++; } was.set(id, [f.w.a, f.w.b]); assert.ok(C.F.free(f.w.a, f.w.b) || f.w.path, "stands on free floor"); } } };
  const J = { a: ["Bash", { command: "cargo build" }, "shell"], b: ["WebFetch", { url: "https://x.dev" }, "web"], c: ["Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, "write"], d: ["Bash", { command: "npm test" }, "shell"] };
  for (const id in J) ev({ hook_event_name: "SubagentStart", ...agent(id) }); run(150); const ends = Object.entries(J).map(([id, [t, i]]) => call(t, i, agent(id))); run(500); assert.ok(walked > 60);
  for (const id in J) { const f = s().fleet.get(id), st = C.F.ST[J[id][2]]; assert.ok(f.on, id + " is at work"); assert.equal(f.w.at, J[id][2]); assert.ok(Math.hypot(f.w.a - st.spot[0], f.w.b - st.spot[1]) < .3, id); } const L = [...s().fleet.values()]; for (const p of L) for (const q of L) if (p !== q) assert.ok(Math.hypot(p.w.a - q.w.a, p.w.b - q.w.b) > .09, "a place each");
  for (const e of ends) e(); call("Grep", { pattern: "x" }, agent("a")); run(500); assert.equal(s().fleet.get("a").w.at, "search", "on to the next one"); assert.deepEqual(errors, []);
});
test("a gnome of light lives its subagent's errand: the task from Claude, the call, what came out to its drone, the answer to Claude, and gone", () => {
  const { C, errors, ev, call, show, step } = load(); show("w"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20); const s = () => C.M.ext.factory, f = () => s().fleet.get("a"), seen = [], until = (what, ok, n = 900) => { for (let i = 0; i < n; i++) { if (ok()) return seen.push(what); step(); } assert.fail(what + " never came"); };
  ev({ hook_event_name: "SubagentStart", ...agent("a") }); until("takes the task from Claude", () => f()?.w.act === "reach" && Math.hypot(f().w.a, f().w.b) < .45);
  const end = call("Bash", { command: "cargo build" }, agent("a")); until("works", () => f().on && f().w.at === "shell"); end(); until("carries it off", () => f().w.carry?.k === "slip"); until("gives it to its drone", () => f().w.act === "drop" && Math.hypot(f().w.a - f().x, f().w.b - f().y) < .3); until("empty hands", () => !f().w.carry && !f().bring);
  ev({ hook_event_name: "SubagentStop", ...agent("a") }); until("the answer in hand", () => f().w.carry?.k === "report"); until("hands it to Claude", () => f().w.act === "drop" && Math.hypot(f().w.a, f().w.b) < .45); until("fades before the drone goes", () => f().holo === 0); until("the drone is gone", () => !f()); assert.equal(seen.length, 9); assert.deepEqual(errors, []);
});
test("a subagent that is no longer at work has no hologram: ended without its own event, or quiet for two minutes", () => {
  const { C, errors, ev, call, clock, show, step } = load(); show("q"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); step(20, .05); const F = () => C.M.ext.factory.fleet;
  const end = call("Agent", { subagent_type: "Explore", description: "look" }); ev({ hook_event_name: "SubagentStart", ...agent("lost") }); step(100, .05); assert.equal(F().get("lost").holo, 1); end({ agentId: "lost" }); step(200, .05); assert.equal(F().size, 0, "its answer came, though no SubagentStop did");
  ev({ hook_event_name: "SubagentStart", ...agent("slow") }); const done = call("Bash", { command: "sleep 200" }, agent("slow")); step(100, .05); clock.t += 180; step(100, .05); assert.equal(F().get("slow").go, "air", "a long call is work"); done(); clock.t += 130; step(100, .05); const f = F().get("slow"); assert.equal(f.go, "rack"); assert.equal(f.holo, 0); assert.ok(!f.move, "it stands on the rack");
  call("Read", { file_path: "/r/a.rs" }, agent("slow")); step(100, .05); assert.equal(F().get("slow").holo, 1, "it is back as soon as something is heard"); assert.deepEqual(errors, []);
});
test("finished drones stay on the rack if you want them to", () => {
  const { C, errors, ev, show, step } = load({ kept: { cbDrones: "rack" } }); show("k"); ev({ hook_event_name: "UserPromptSubmit", prompt: "go" }); C.goInside(true); for (let i = 0; i < 20; i++) ev({ hook_event_name: "SubagentStart", ...agent("x" + i) }); step(200, .05); for (let i = 0; i < 20; i++) ev({ hook_event_name: "SubagentStop", ...agent("x" + i) }); step(300, .05);
  const f = [...C.M.ext.factory.fleet.values()]; assert.equal(f.length, 20); assert.ok(f.every((o) => o.holo === 0 && !o.move)); assert.equal(new Set(f.map((o) => [o.x, o.y, o.z].map((v) => v.toFixed(3)).join())).size, 20, "a place each"); C.setOpt("drones", "fly"); step(200, .05); assert.equal(C.M.ext.factory.fleet.size, 0); assert.deepEqual(errors, []);
});
test("the choices are kept on the device, and an unknown one is the default", () => {
  const kept = { cbMotion: "calm", cbVerbs: "nonsense", cbBudget: "40", cbChipTurn: "on" }, { C, errors, show, step, call } = load({ kept }); assert.equal(C.calm, true); assert.equal(C.opt.verbs, "on"); assert.equal(C.budget, 40); assert.equal(C.spin, true);
  C.setOpt("motion", "full"); assert.equal(C.calm, false); assert.equal(kept.cbMotion, "full"); C.setOpt("motion"); assert.ok(!("cbMotion" in kept)); C.setOpt("turn", "off"); assert.equal(C.spin, false); show("o"); C.goInside(true); for (const id in C.OPTS) for (const v of C.OPTS[id].slice(1)) { C.setOpt(id, v); call("Grep", { pattern: "x" }); step(5, .05); } assert.deepEqual(errors, []);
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
test("only what gives light has a soft glow: lights, projections and letters on a screen, never a pale solid", () => {
  const { C, errors } = load(), R = C.REC, mesh = () => { const m = { n: 0, cap: 3072, fresh: true, f: null, u: null, room() {} }, b = new ArrayBuffer(3072 * 36); m.f = new Float32Array(b); m.u = new Uint32Array(b); return m; };
  const light = (draw) => { const L = { o: mesh(), t: mesh() }, was = R.into(L, { wipe: true }); draw(); R.back(was); const out = []; for (const M of [L.o, L.t]) for (let i = 0; i < M.n; i++) out.push(M.u[i * 9 + 3] >>> 24); assert.ok(out.length); return Math.max(...out); };
  const flat = (f) => R.on([0, 0, .1], [1, 0, 0], [0, 0, -1], f), quad = (col) => R.face3([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], col);
  assert.equal(light(() => quad("#ffffff")), 0, "a white solid"); assert.equal(light(() => R.snake([[0, 0, 0, .1], [0, 0, 1, .1]], "#ffffff", { n: 6 })), 0, "a beard"); assert.ok(light(() => R.glow(0, 0, 0, .1, "#36d3a2", .5)) > 0);
  assert.ok(light(() => { R.mono("#36d3a2"); quad("#ffffff"); R.mono(null); }) > 0, "a projection"); assert.ok(light(() => flat(() => { R.shine = .4; R.fillStyle = "#d9a63a"; R.fillRect(0, 0, 1, 1); R.shine = null; })) > 0, "a lit edge"); assert.equal(light(() => quad("#ffffff")), 0, "and nothing after it");
  assert.equal(C.opt.bloom, "on"); C.setOpt("bloom", "off"); assert.equal(C.opt.bloom, "off"); assert.deepEqual(errors, []);
});
