// Tests of the chip view's logic (relay/src/chip.html): its script runs in a vm with a do-nothing DOM.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load() {
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8");
  const src = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 },
    URLSearchParams, URL, Date, Math, console, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ FAIL: COL.fail, targets, route, packets, apply, newModel, price, DIST, CHIP, MODS, hitFiles, zoomAt, goInside, proj, depth, moveCam, cam, aim, setP, get inside() { return inside; }, get P() { return P; }, now: () => now, get M() { return M; }, set M(m) { M = m; } })", ctx);
  return api;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const C = load();
const pre = (tool_name, tool_input, extra = {}) => ({ ts: 1000, event: { hook_event_name: "PreToolUse", tool_name, tool_input, session_id: "s", cwd: "/r", ...extra } });

test("Read and Edit go straight to a file block, no tool block", () => {
  assert.deepEqual(plain(C.targets({ tool_name: "Read", tool_input: { file_path: "/r/src/a.rs" } }, "/r").map((t) => [t.d, t.key, t.op])), [["files", "f:/r/src/a.rs", "read"]]);
  assert.equal(C.targets({ tool_name: "Edit", tool_input: { file_path: "/r/b.rs" } }, "/r")[0].op, "write");
});
test("a command names its tool block, flags and the files on its line", () => {
  const t = C.targets({ tool_name: "Bash", tool_input: { command: "sed -i s/a/b/ src/x.rs && cargo test --quiet" } }, "/r");
  assert.deepEqual(plain(t.map((x) => [x.d, x.label, x.op])), [["shell", "sed", "tool"], ["files", "x.rs", "write"], ["shell", "cargo", "tool"]]);
  assert.deepEqual(plain([...t[2].flags]), ["--quiet"]);
  assert.equal(t[1].key, "f:/r/src/x.rs");
  assert.equal(C.targets({ tool_name: "Bash", tool_input: { command: "cat README.md" } }, "/r")[1].op, "read");
});
test("search, web, connectors, skills and you-tools find their districts", () => {
  assert.equal(C.targets({ tool_name: "Grep", tool_input: { pattern: "x" } })[0].d, "search");
  assert.equal(C.targets({ tool_name: "WebFetch", tool_input: { url: "https://docs.rs/a" } })[0].label, "docs.rs");
  assert.equal(C.targets({ tool_name: "mcp__github__get_issue", tool_input: {} })[0].label, "get_issue");
  assert.equal(C.targets({ tool_name: "Skill", tool_input: { skill: "simplify" } })[0].d, "skill");
  assert.equal(C.targets({ tool_name: "TodoWrite", tool_input: { todos: [] } })[0].d, "you");
  assert.equal(C.targets({ tool_name: "Task", tool_input: {} }).length, 0);
});
test("routes are right-angled with 45° chamfers and end on the target", () => {
  const b = { u: .5, v: .3 }, r = C.route(C.CHIP, b, 0, true), last = r[r.length - 1];
  assert.deepEqual(plain(last), [.5, .3]);
  for (let i = 1; i < r.length; i++) { const du = Math.abs(r[i][0] - r[i - 1][0]), dv = Math.abs(r[i][1] - r[i - 1][1]); assert.ok(du < 1e-9 || dv < 1e-9 || Math.abs(du - dv) < 1e-9, "axis or 45°"); }
  assert.ok(Math.abs(r[0][0]) >= .14 - 1e-9 || Math.abs(r[0][1]) >= .14 - 1e-9, "leaves from the chip's edge");
});
test("phrase packets hold 2 to 5 words", () => {
  const p = C.packets("one two three four five six seven eight nine ten eleven twelve");
  assert.equal(p.reduce((a, b) => a + b, 0), 12); for (const n of p.slice(0, -1)) assert.ok(n >= 2 && n <= 5);
});
test("counts are per session and usage is deduplicated by message id", () => {
  C.M = C.newModel("s");
  const u = { ts: 1, event: { hook_event_name: "Usage", message_id: "m1", model: "claude-opus-5-5", input: 1000, output: 1000, cache_read: 9000 } };
  C.apply(u, false); C.apply(u, false);
  assert.equal(C.M.tokens, 11000);
  assert.ok(Math.abs(C.M.cost - (1000 * 4 + 1000 * 20 + 9000 * .2) / 1e6) < 1e-12);
  assert.equal(C.M.ctx, 10000);
  assert.equal(C.M.cache[0].share, .9);
});
test("blocks keep their last five actions, uses and read/write counts; a failure burns the block", () => {
  C.M = C.newModel("s");
  for (let i = 0; i < 7; i++) C.apply(pre("Read", { file_path: "/r/a.rs" }, { tool_use_id: "t" + i }), false);
  C.apply(pre("Edit", { file_path: "/r/a.rs" }, { tool_use_id: "e" }), false);
  const b = C.M.blocks.get("f:/r/a.rs");
  assert.equal(b.uses, 8); assert.equal(b.reads, 7); assert.equal(b.writes, 1); assert.equal(b.hist.length, 5);
  C.apply({ ts: 1001, event: { hook_event_name: "PostToolUseFailure", tool_use_id: "e", error: "boom" } }, false);
  assert.equal(b.burn, 1001);
});
test("subagents get their own small chip; prompts and replies go to the transcript", () => {
  C.M = C.newModel("s");
  C.apply({ ts: 1, event: { hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "Explore" } }, false);
  C.apply(pre("Grep", { pattern: "x" }, { agent_id: "a1" }), false);
  C.apply({ ts: 2, event: { hook_event_name: "SubagentStop", agent_id: "a1" } }, false);
  const s = C.M.subs.get("a1"); assert.equal(s.kind, "Explore"); assert.equal(s.done, 2); assert.ok(s.hist.some((h) => /Grep/.test(h[1])));
  C.apply({ ts: 3, event: { hook_event_name: "UserPromptSubmit", prompt: "hi there" } }, false);
  C.apply({ ts: 4, event: { hook_event_name: "Typed", text: "hello back" } }, false);
  assert.deepEqual(plain(C.M.log.map((m) => m.who)), ["you", "cl"]);
});
test("a full district divides its ground more finely: every block stays, each on a place of its own", () => {
  C.M = C.newModel("s"); const cap = C.DIST.mcp.cells.length, n = cap * 9;
  for (let i = 0; i < n; i++) C.apply({ ts: 10 + i, event: { hook_event_name: "PreToolUse", tool_name: "mcp__x__t" + i, tool_input: {} } }, false);
  const mcp = [...C.M.blocks.values()].filter((b) => b.d.id === "mcp"), at = new Set(mcp.map((b) => b.u.toFixed(4) + "," + b.v.toFixed(4)));
  assert.equal(mcp.length, n); assert.equal(at.size, n); assert.ok(C.M.blocks.has("t:mcp:mcp__x__t0")); assert.ok(mcp.every((b) => b.k === mcp[0].k && b.k < 1));
  const far = (L, d) => Math.max(...L.map(([u, v]) => Math.hypot(u - d.u, v - d.v))); assert.ok(far(mcp.map((b) => [b.u, b.v]), C.DIST.mcp) <= far(C.DIST.mcp.cells, C.DIST.mcp) + .03, "on the same ground");
});
const post = (tool_name, tool_input, tool_response, extra = {}) => ({ ts: 1001, event: { hook_event_name: "PostToolUse", tool_name, tool_input, tool_response, session_id: "s", cwd: "/r", ...extra } });
test("a search's matched files are read from every shape of result", () => {
  const f = (...a) => plain(C.hitFiles(...a)).map((x) => [x.path, x.n]);
  assert.deepEqual(f("Grep", { pattern: "x" }, { mode: "files_with_matches", filenames: ["/r/a.rs", "src/b.rs"] }, "/r"), [["/r/a.rs", 1], ["/r/src/b.rs", 1]]);
  assert.deepEqual(f("Grep", { pattern: "x" }, { mode: "content", filenames: [], content: "src/a.rs:3:let x\nsrc/a.rs:9:x\nb.md:1:x: y.z" }, "/r"), [["/r/src/a.rs", 2], ["/r/b.md", 1]]);
  assert.deepEqual(f("Grep", { pattern: "x" }, { mode: "count", content: "a.rs:12" }, "/r"), [["/r/a.rs", 1]]);
  assert.deepEqual(f("Grep", { pattern: "x", path: "/r/one.rs" }, { mode: "content", content: "4:x\n9:x" }, "/r"), [["/r/one.rs", 2]]);
  assert.deepEqual(f("Glob", { pattern: "*.rs" }, "/r/a.rs\n/r/b.rs", "/r").length, 2);
  assert.deepEqual(f("Bash", { command: "cd x && rg -n foo" }, { stdout: "./src/a.rs:3:foo" }, "/r"), [["/r/src/a.rs", 1]]);
  assert.deepEqual(f("Bash", { command: "cargo test | grep FAILED" }, { stdout: "src/a.rs:3:FAILED" }, "/r"), [], "grep over a pipe searched no files");
  assert.deepEqual(f("Read", { file_path: "/r/a.rs" }, { filenames: ["/r/a.rs"] }, "/r"), []);
  for (const junk of [undefined, null, 5, "", [], [null], { filenames: [null, 3] }]) assert.deepEqual(f("Grep", {}, junk, "/r"), []);
});
test("a search links its block, through the pattern's pad, to each file it matched", () => {
  C.M = C.newModel("s");
  C.apply(pre("Read", { file_path: "/r/a.rs" }), false);
  C.apply(pre("Grep", { pattern: "foo" }, { tool_use_id: "g" }), false);
  C.apply(post("Grep", { pattern: "foo" }, { filenames: ["/r/a.rs", "/r/new.rs"] }, { tool_use_id: "g" }), false);
  const g = C.M.blocks.get("t:search:Grep"), a = C.M.blocks.get("f:/r/a.rs");
  assert.equal(a.hits, 1); assert.equal(a.uses, 1, "a hit is not a use"); assert.equal(a.reads, 1);
  assert.ok(C.M.blocks.has("f:/r/new.rs")); assert.equal(g.pads.get("foo").n, 2);
  const l = [...C.M.links.values()]; assert.equal(l.length, 2); assert.ok(l.every((x) => x.a === g && x.pad === g.pads.get("foo")));
  assert.deepEqual(plain(l[0].route.at(-1)), [a.u, a.v]);
});
test("search hits never push out a file block that is in use", () => {
  C.M = C.newModel("s"); const cap = C.DIST.files.cells.length;
  for (let i = 0; i < cap - 2; i++) C.apply(pre("Read", { file_path: `/r/f${i}.rs` }), false);
  C.apply(post("Grep", { pattern: "x" }, { filenames: Array.from({ length: 30 }, (_, i) => `/r/n${i}.rs`) }), false);
  assert.equal([...C.M.blocks.values()].filter((b) => b.d.id === "files").length, cap - 2 + 8, "a few new ones for each search");
  for (let i = 0; i < cap - 2; i++) assert.ok(C.M.blocks.has(`f:/r/f${i}.rs`));
});
test("turning keeps the nearest block in front; the point under the fingers stays put while zooming; the chip opens", () => {
  const set = (o) => { Object.assign(C.aim, { yaw: 0, tilt: 0, zoom: 1, px: 0, py: 0 }, o); Object.assign(C.cam, C.aim); C.setP(); };
  const f = { u: .5, v: .5 }, k = { u: -.5, v: -.5 };
  C.P.base = 400; C.P.tilt0 = .5; C.P.bx = 500; C.P.by = 400;
  set({}); assert.ok(C.depth(f) > C.depth(k)); set({ yaw: Math.PI }); assert.ok(C.depth(f) < C.depth(k)); assert.ok(C.proj(.5, .5)[1] < C.proj(-.5, -.5)[1]);
  set({ yaw: .4, zoom: 2 }); const q = [.2, .3], before = C.proj(...q); C.zoomAt(1.3, ...before); set({ ...C.aim }); const after = C.proj(...q);
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) < .01);
  set({}); assert.equal(C.inside, 0); C.goInside(true); set({ ...C.aim }); assert.equal(C.inside, 1);
  C.goInside(false); set({ ...C.aim }); assert.equal(C.inside, 0);
});
test("a module that throws never stops the event stream", () => {
  const bad = { id: "bad", event() { throw new Error("boom"); } }; C.MODS.push(bad); const err = console.error; console.error = () => {};
  C.M = C.newModel("s"); C.apply(pre("Read", { file_path: "/r/a.rs" }), false); console.error = err; C.MODS.splice(C.MODS.indexOf(bad), 1);
  assert.equal(C.M.blocks.size, 1);
});
// ---- the page: sessions, replay, the 5-hour estimate, what waits, names
function page(store = {}) { // the whole script again, with a storage and a clock of its own
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null, title: "" }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: (k) => (k === "cbKey" ? "x" : store[k] ?? null), setItem: (k, v) => { store[k] = v; } }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date, Math, console, fetch: () => new Promise(() => {}) });
  return vm.runInContext(src.replace('const ctx = cv.getContext', 'let ctx = cv.getContext') + `\n;({ setNames, addRow, show, sessions, newModel, apply, fork, replayTo, replayStep, goLive, play, speed, after, windowAt, ceiling, learnCeiling, waiting, tag, drawTags, record: () => { const out = []; let box; ctx = { fillRect: (x, y, w, h) => (box = { x, y, w, h }), fillText: (text) => out.push({ ...box, text }) }; return out; }, clock: () => clock(), get RP() { return RP; }, get job() { return job; }, get said() { return said; }, set live(x) { live = x; }, get M() { return M; }, set M(m) { M = m; }, EV_CAP, EV_SPARE, CKPT, })`, ctx);
}
const T0 = 1e6, work = (n, sid = "s") => { const out = []; for (let i = 0; i < n; i++) { const ts = T0 + i * 2 + (i > n / 2 ? 5000 : 0), id = "t" + i, e = (o, d = 0) => out.push({ ts: ts + d, event: { session_id: sid, cwd: "/r", ...o } }), tool = i % 3 ? ["Edit", { file_path: `/r/src/f${i % 80}.rs`, old_string: "a", new_string: `fn g${i % 5}() {}` }] : ["Bash", { command: i % 30 ? "cargo test --quiet" : "git add . && git commit -m x" }];
  if (i % 25 === 0) e({ hook_event_name: "UserPromptSubmit", prompt: "a secret wish " + i }); if (i % 40 === 0) e({ hook_event_name: "SubagentStart", agent_id: "a" + i, agent_type: "Explore" });
  e({ hook_event_name: "PreToolUse", tool_name: tool[0], tool_input: tool[1], tool_use_id: id }); e({ hook_event_name: i % 17 === 4 ? "PostToolUseFailure" : "PostToolUse", tool_name: tool[0], tool_input: tool[1], tool_use_id: id, error: "x", tool_response: tool[0] === "Bash" ? { stdout: i % 30 ? "test a ... ok" : `[main ${(0x1000000 + i).toString(16)}] c${i}` } : {} }, .5);
  e({ hook_event_name: "Usage", message_id: "m" + i, model: "claude-opus-5-5", input: 10, output: 100, cache_read: i % 50 * 3000 }, .6); } return out; };
const sum = (M) => plain({ tokens: M.tokens, cost: +M.cost.toFixed(9), ctx: M.ctx, prompts: M.prompts, log: M.log.length, acts: M.acts.map((a) => [a.n, a.tool, a.text, a.st, a.ts, a.end]), cells: M.cells, last: M.lastTs, think: M.think,
  blocks: [...M.blocks.values()].map((b) => [b.key, b.uses, b.reads, b.writes, b.hits, b.last, b.burn, b.hist, [...b.pads.keys()], [...b.flags]]), subs: [...M.subs.values()].map((s) => [s.id, s.done, s.hist]), links: [...M.links.keys()],
  life: [M.ext.life.fails, M.ext.life.compacts, [...M.ext.life.branches.values()].map((b) => [b.name, b.total, b.commits.map((c) => [c.hash, c.nfiles])])] });
test("replay: the board at a time equals a model built from the events up to that time, backward, forward, from a saved model and while playing", () => {
  const V = page(), rows = work(1500); for (const r of rows) V.addRow(r, false); V.show("s"); const s = V.sessions.get("s"), full = sum(V.M); assert.ok(s.ck.length >= 1, "models were saved on the way");
  const at = (w) => { const n = V.after(s.sq, w), X = page(); X.M = X.newModel("s"); for (const r of rows.slice(0, n)) X.apply(r, false); return sum(X.M); };
  for (const w of [2900, 700.3, 720, 2000, 10]) { V.replayTo(w); assert.equal(V.job, null); assert.deepEqual(sum(V.M), at(w)); }
  V.addRow({ ts: T0 + 1e4, event: { session_id: "s", hook_event_name: "Usage", message_id: "new", model: "claude-opus-5-5", input: 5, output: 5 } }, true); assert.deepEqual(sum(V.M), at(10), "new events are kept, not applied");
  V.replayTo(100); V.play(true); V.speed(16); for (let i = 0; i < 40; i++) V.replayStep(.1); assert.ok(Math.abs(V.RP.w - 164) < 1e-6); assert.deepEqual(sum(V.M), at(V.RP.w));
  V.goLive(); assert.equal(V.RP, null); assert.equal(V.M.tokens, full.tokens + 10); assert.ok(Math.abs(V.clock() - Date.now() / 1000) < 5, "the real clock is back");
});
test("replay: long pauses are shortened, the clock jumps over them", () => {
  const V = page(); for (const ts of [1000, 1010, 9000, 9010]) V.addRow({ ts, event: { session_id: "s", hook_event_name: "Notification" } }, false); V.show("s");
  assert.deepEqual(plain(V.sessions.get("s").sq), [0, 10, 130, 140]); V.replayTo(12); assert.equal(V.clock(), 1012); V.replayTo(131); assert.equal(V.clock(), 9001);
});
test("a copied model shares nothing that changes, and what pointed to the same thing still does", () => {
  const V = page(); V.M = V.newModel("s"); for (const r of work(40)) V.apply(r, false); const before = sum(V.M), copy = V.fork(V.M); assert.deepEqual(sum(copy), before);
  for (const c of copy.byUse.values()) if (c.act && copy.acts.some((a) => a.n === c.act.n)) assert.ok(copy.acts.includes(c.act)); for (const r of work(60).slice(120)) V.apply(r, false); assert.deepEqual(sum(copy), before);
});
test("old events are dropped in batches and the numbers of the rest stay true", () => {
  const V = page(); for (let i = 0; i < V.EV_CAP + V.EV_SPARE + 10; i++) V.addRow({ ts: 1000 + i, event: { session_id: "s", hook_event_name: "Notification", n: i } }, false);
  const s = V.sessions.get("s"); assert.equal(s.events.length, V.EV_CAP + 10); assert.equal(s.off, V.EV_SPARE); assert.equal(s.events[0].event.n, s.off); assert.equal(s.at.length, s.events.length); assert.equal(s.sq.length, s.events.length);
});
test("the 5-hour limit is learned across sessions, once per hit, in the viewer's storage; a big ask only warns", () => {
  const store = {}, V = page(store), now = Date.now() / 1000, use = (sid, id, n, ts) => ({ ts, event: { session_id: sid, hook_event_name: "Usage", message_id: id, model: "claude-opus-5-5", input: n } });
  V.addRow(use("a", "1", 600, now - 900), false); V.addRow(use("b", "2", 400, now - 800), false); V.addRow(use("b", "2", 400, now - 799), false); V.addRow(use("a", "old", 5000, now - 19000), false); V.addRow({ ts: now - 700, event: { session_id: "a", hook_event_name: "Limit" } }, false);
  V.learnCeiling(); V.learnCeiling(); assert.deepEqual(JSON.parse(store.cbCeil).map((h) => h[1]), [1000]); assert.equal(V.ceiling(), 1000); assert.equal(V.windowAt(now), 1000);
  V.live = true; V.addRow({ ts: now - 60, event: { session_id: "a", hook_event_name: "UserPromptSubmit", prompt: "x" } }, false); V.addRow(use("a", "3", 200, now - 50), false); assert.equal(V.said.warn, undefined);
  V.addRow({ ts: now, event: { session_id: "a", hook_event_name: "UserPromptSubmit", prompt: "fix everything" } }, true); assert.match(V.said.warn, /may hit the 5-hour limit \(est\. 120% → 150%\)/);
});
test("a session waits for you from the permission request or the question until the answer, whichever session is viewed", () => {
  const V = page(), now = Date.now() / 1000, ev = (sid, k, o = {}) => V.addRow({ ts: now, event: { session_id: sid, hook_event_name: k, ...o } }, false), who = () => plain(V.waiting().map((s) => s.id));
  ev("a", "PreToolUse", { tool_name: "Bash", tool_use_id: "1", tool_input: {} }); ev("a", "PermissionRequest", { tool_name: "Bash", tool_input: {} }); ev("b", "PreToolUse", { tool_name: "AskUserQuestion", tool_use_id: "2", tool_input: {} }); assert.deepEqual(who(), ["a", "b"]);
  ev("a", "PostToolUse", { tool_name: "Read", tool_use_id: "9" }); assert.deepEqual(who(), ["a", "b"], "another tool's result is no answer"); ev("a", "PostToolUse", { tool_name: "Bash", tool_use_id: "1" }); assert.deepEqual(who(), ["b"]); ev("b", "Stop"); assert.deepEqual(who(), []);
  ev("a", "PermissionRequest", { tool_name: "Bash" }); ev("a", "SessionEnd"); assert.deepEqual(who(), []);
});
test("no name on the board covers another; the important one comes first", () => {
  const V = page(), put = V.record(); V.setNames("full"); for (let i = 0; i < 40; i++) V.tag(.1 + (i % 7) * .02, .4 + (i % 5) * .02, 0, "file" + i + ".rs", "#4fe3ff", 1, i, -8); V.drawTags();
  assert.equal(put[0].text, "file39.rs"); assert.ok(put.length > 3 && put.length < 40);
  put.forEach((a, i) => put.slice(i + 1).forEach((b) => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text} over ${b.text}`)));
});
test("the activity list says what happened, never the words of a prompt or a reply", () => {
  const V = page(); V.M = V.newModel("s"); for (const r of work(30)) V.apply(r, false); V.apply({ ts: T0, event: { hook_event_name: "Typed", text: "another secret" } }, false);
  assert.ok(!JSON.stringify(V.M.acts).includes("secret")); assert.ok(!JSON.stringify(V.M.youHist).includes("secret")); assert.deepEqual(plain(V.M.acts.slice(-1).map((a) => [a.tool, a.text])), [["reply", "2 words"]]); assert.equal(V.M.acts.find((a) => a.tool === "Edit" && a.st === "fail").text, "src/f4.rs");
});

// ---- module: life
// ---------- life module: tests, git, deletions, background commands, machines, weather
{
  const life = () => C.M.ext.life, mod = C.MODS.find((m) => m.id === "life"); let n = 0;
  const fresh = () => { C.M = C.newModel("s"); };
  const call = (tool_name, tool_input, tool_response, { live = false, ts = 1000, error, id = "L" + ++n } = {}) => {
    C.apply({ ts, event: { hook_event_name: "PreToolUse", tool_use_id: id, tool_name, tool_input, cwd: "/r" } }, live);
    C.apply({ ts: ts + 1, event: { hook_event_name: error != null ? "PostToolUseFailure" : "PostToolUse", tool_use_id: id, tool_name, tool_input, cwd: "/r", ...(error != null ? { error } : { tool_response }) } }, live); return id; };
  const bash = (command, out = "", o) => call("Bash", { command }, { stdout: out, stderr: "" }, o);
  const file = (p) => C.M.blocks.get("f:/r/" + p);

  test("life: test output of cargo, node, TAP, pytest and jest is read, with its totals", () => {
    const r = (t) => { const x = mod._.testRun(t); return [x.list.map((y) => y.name + (y.ok ? "+" : "-")).join(" "), x.pass, x.fail]; };
    assert.deepEqual(plain(r("     Running unittests src/lib.rs (t)\ntest usage::tests::adds ... ok\ntest b ... FAILED\ntest result: FAILED. 1 passed; 1 failed; 0 ignored")), ["adds+ b-", 1, 1]);
    assert.deepEqual(plain(r("✔ reads a file (1.25ms)\n✖ breaks (0.3ms)\nℹ pass 1\nℹ fail 1\n✖ failing tests:\n✖ breaks (0.3ms)")), ["reads a file+ breaks-", 1, 1]);
    assert.deepEqual(plain(r("ok 1 - one\nnot ok 2 - two\n# pass 1\n# fail 1")), ["one+ two-", 1, 1]);
    assert.deepEqual(plain(r("tests/test_a.py::test_x PASSED [50%]\ntests/test_a.py::test_y[1] FAILED\n=== 1 failed, 1 passed in 0.10s ===")), ["test_x+ test_y-", 1, 1]);
    assert.deepEqual(plain(r("PASS src/a.test.js\n  ✓ adds (2 ms)\nTests:       1 passed, 1 total")), ["adds+", 1, 0]);
  });
  test("life: an edit's functions and a run's test cases become pads on their file", () => {
    fresh(); call("Edit", { file_path: "/r/src/a.rs", old_string: "fn old() {}", new_string: "fn renamed() {}" }, {});
    assert.deepEqual([...file("src/a.rs").pads.keys()].sort(), ["old", "renamed"]);
    bash("cargo test", "Running tests/p.rs (x)\ntest good ... ok\ntest result: ok. 1 passed; 0 failed");
    call("Bash", { command: "cargo test" }, null, { error: "Exit code 101\nRunning tests/p.rs (x)\ntest good ... FAILED" });
    const pads = file("tests/p.rs").pads; assert.equal(pads.size, 1); assert.equal(pads.get("good").kind, "test"); assert.equal(pads.get("good").fcol, C.FAIL);
  });
  test("life: a unit test is only placed on a file that has a block, never on a guess", () => {
    fresh(); call("Read", { file_path: "/r/src/usage.rs" }, {});
    bash("cargo test", "Running unittests src/main.rs (x)\ntest usage::tests::dedupes ... ok\ntest other::tests::nope ... ok");
    assert.ok(file("src/usage.rs").pads.has("dedupes")); assert.ok(!file("src/main.rs")); assert.ok(!file("src/other.rs"));
  });
  test("life: commits are strung on their branch in order, with the staged files; a push marks them", () => {
    fresh(); call("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, {}); call("Write", { file_path: "/r/b.rs", content: "x" }, { type: "create" });
    bash("git add a.rs && git commit -m 'One'", "[main 1111111] One\n 1 file changed"); bash("git commit -am \"$(cat <<'EOT'\nTwo; rm a.rs\nEOT\n)\" && git push", "[main 2222222] Two\nabc1234..2222222  main -> main");
    const br = life().branches.get("main"); assert.deepEqual(plain(br.commits.map((c) => [c.hash, c.files])), [["1111111", ["f:/r/a.rs"]], ["2222222", ["f:/r/b.rs"]]]);
    assert.ok(br.commits.every((c) => c.pushed)); assert.ok(br.commits[0].u < br.commits[1].u); assert.ok(file("a.rs"), "a heredoc's text is not a command");
    const card = br.commits[0].card(); assert.match(card.h, /1111111 · One/); assert.match(card.m, /main · pushed/); assert.equal(card.rows[0][1], "a.rs");
    bash("git commit --amend --no-edit", "[main 3333333] Two"); assert.deepEqual(plain(br.commits.map((c) => c.hash)), ["1111111", "3333333"]); assert.equal(br.commits[1].pushed, null);
    bash("git push --dry-run", "x"); assert.equal(br.commits[1].pushed, null); bash("git commit -m x", "nothing to commit"); assert.equal(br.commits.length, 2);
  });
  test("life: rm removes the block and frees its cell; a failed rm does not; the file can come back", () => {
    fresh(); for (const p of ["a.rs", "d/x.rs", "d/y.rs"]) call("Read", { file_path: "/r/" + p }, {});
    const used = () => C.M.cells.files.filter(Boolean).length; assert.equal(used(), 3);
    call("Bash", { command: "rm a.rs" }, null, { error: "no" }); assert.ok(file("a.rs"));
    bash("rm a.rs"); assert.ok(!file("a.rs")); assert.equal(used(), 2); assert.equal(life().ghosts.length, 0, "history has no animation");
    bash("cd d && rm x.rs"); assert.ok(!file("d/x.rs")); assert.ok(file("d/y.rs")); bash("rm -rf d", "", { live: true }); assert.equal(used(), 0); assert.equal(life().ghosts.length, 1);
    call("Write", { file_path: "/r/a.rs", content: "x" }, {}); assert.ok(file("a.rs")); bash("git rm --cached a.rs"); assert.ok(file("a.rs"));
  });
  test("life: background commands run until they are stopped, killed or finished", () => {
    fresh(); const bg = () => life().bg.size;
    call("Bash", { command: "npm run dev", run_in_background: true }, { backgroundTaskId: "b1" }); bash("node s.mjs > log 2>&1 &"); bash("ls 2>&1 && ls"); assert.equal(bg(), 2);
    call("TaskStop", { task_id: "b1" }, {}); assert.equal(bg(), 1); assert.equal([...life().bg.values()][0].key, "t:shell:node"); bash("pkill -f other"); assert.equal(bg(), 1); bash("kill 1234"); assert.equal(bg(), 0);
    call("Bash", { command: "sleep 9", run_in_background: true }, "Command running in background with ID: b7"); C.apply({ ts: 2000, event: { hook_event_name: "UserPromptSubmit", prompt: "<task-notification><task-id>b7</task-id><status>completed</status></task-notification>" } }, false); assert.equal(bg(), 0);
  });
  test("life: edits are measured from the patch, or from what changed in the text", () => {
    const s = mod._.editSize; assert.deepEqual(plain(s("Edit", {}, { structuredPatch: [{ lines: ["+a", "+b", "-c", " d"] }] })), { add: 2, del: 1 });
    assert.deepEqual(plain(s("Edit", { old_string: "a\nb\nc", new_string: "a\nx\ny\nc" }, null)), { add: 2, del: 1 }); assert.deepEqual(plain(s("Write", { content: "a\nb\n" }, { type: "create" })), { add: 2, del: 0 });
    assert.deepEqual(plain(s("Write", { content: "a\nb\n" }, "The file has been updated")), { add: 0, del: 0 });
  });
  test("life: weather follows compactions and failures in a row; machines count their district", () => {
    fresh(); const use = (id, cr, ts) => C.apply({ ts, event: { hook_event_name: "Usage", message_id: id, model: "claude-opus-5-5", input: 1, output: 1, cache_read: cr } }, false);
    use("a", 150000, 10); use("b", 140000, 20); assert.equal(life().compacts, 0); C.apply({ ts: 30, event: { hook_event_name: "PreCompact" } }, false); use("c", 30000, 40); assert.equal(life().compacts, 1); use("d", 160000, 500); use("e", 20000, 600); assert.equal(life().compacts, 2);
    for (let i = 0; i < 3; i++) call("Bash", { command: "x" }, null, { error: "e" }); assert.equal(life().fails, 3); call("Grep", { pattern: "x" }, {}); assert.equal(life().fails, 0); assert.equal(life().mach.search.n, 1); assert.equal(life().mach.search.busy.size, 0);
  });
  test("life: malformed events never throw, live or from history", () => {
    fresh(); const cx = { ag: "main", sub: false }, junk = [undefined, null, "", 5, [], [null, "x", { text: 3 }], { stdout: 4 }, { structuredPatch: [null, { lines: null }] }, { file: null }, "{bad", "{\"stdout\":null}"];
    const inputs = [undefined, null, {}, { command: 5 }, { command: "git commit -m \"x && rm" }, { command: "git" }, { command: "rm && kill && cargo test" }, { command: "rm -rf / * ~ ." }, { file_path: 7 }, { file_path: "/r/a_test.rs", edits: [null], content: 9 }, { file_path: "/r/a.rs", edits: "x", new_string: {} }];
    for (const live of [false, true]) for (const tool_name of [undefined, "Bash", "Edit", "MultiEdit", "Write", "Read", "TaskStop", "TaskOutput"]) for (const tool_input of inputs) for (const tool_response of junk) for (const hook_event_name of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) mod.event({ hook_event_name, tool_name, tool_input, tool_response, error: tool_response }, 1, live, cx);
    for (const e of [{}, { hook_event_name: "Usage" }, { hook_event_name: "Git", branch: 4 }, { hook_event_name: "UserPromptSubmit", prompt: "<task-id>" }]) mod.event(e, 1, true, cx);
    assert.ok(life().fx.length <= 20); assert.ok(life().ghosts.length <= 12); C.M = C.newModel("s"); mod.ground(.016, 1); mod.items(1); mod.over(.016, 1);
  });
}
// ---- module: yours
// ---- yours: pages made for you, todos, permissions, questions, pull requests
{
  const ID = "01234567-89ab-4def-8123-456789abcdef", S = () => C.M.ext.yours;
  const ev = (hook_event_name, e = {}, live = false, ts = 1000) => C.apply({ ts, event: { hook_event_name, session_id: "s", cwd: "/r", ...e } }, live);
  const use = (tool_name, tool_input, id, response, live) => { ev("PreToolUse", { tool_name, tool_input, tool_use_id: id }, live); if (response !== undefined) ev("PostToolUse", { tool_name, tool_input, tool_use_id: id, tool_response: response }, live); };
  const fresh = () => { C.M = C.newModel("s"); };
  const draw = () => { const m = C.MODS.find((x) => x.id === "yours"); m.ground(.016, 1000); const it = m.items(1000); for (const o of it) { o.draw(.016, 1000); const c = o.card(); assert.equal(typeof c.h, "string"); assert.ok(c.rows.length <= 5); } m.over(.016, 1000); return it; };

  test("yours: a published page joins the gallery, and publishing it again makes it v2, by slug, url, file or title", () => {
    fresh(); use("mcp__claude-artifacts__publish_version", { title: "Report", content: "x" }, "a", [{ type: "text", text: JSON.stringify({ slug: ID, title: "Report" }) }]);
    assert.equal(S().arts.length, 1); assert.equal(S().arts[0].n, 1); assert.equal(S().arts[0].a, null);
    use("mcp__claude-artifacts__edit_version", { slug: ID, edits: [] }, "b", "ok"); assert.equal(S().arts[0].n, 2);
    use("Artifact", { url: "https://claude.ai/artifact/" + ID + "?x=1", file_path: "/r/p.html" }, "c", "Published"); assert.equal(S().arts[0].n, 3);
    use("Artifact", { file_path: "/r/p.html" }, "d", { url: "https://claude.ai/artifact/" + ID }); assert.equal(S().arts[0].n, 4);
    use("mcp__my_artifacts__publish_files", { title: "report", files: [{ as: "index.html", path: "/r/q/index.html" }] }, "e", {}); assert.equal(S().arts[0].n, 5);
    assert.equal(S().arts.length, 1); assert.ok(S().arts[0].card().m.includes("version 5"));
  });
  test("yours: the result can show that a page is new, or that it is one we have", () => {
    fresh(); const other = ID.replace("0", "f");
    use("Artifact", { title: "A" }, "a", { slug: ID }); use("Artifact", { title: "A" }, "b", { slug: other }); assert.equal(S().arts.length, 2);
    use("Artifact", { file_path: "/r/zzz.html" }, "c", { slug: ID }); assert.equal(S().arts.length, 2); assert.equal(S().arts[0].n, 2);
    use("mcp__claude-artifacts__create_from_type", { slug: ID, title: "From a type" }, "d", { slug: other.replace("1", "e") }); assert.equal(S().arts.length, 3); // that slug is the type's
  });
  test("yours: only calls that make something count; kinds differ", () => {
    fresh(); use("mcp__claude-artifacts__read_artifact", { slug: ID }, "a", {}); use("mcp__Claude_Docs__create", { object: "utterance", container: { kind: "project", id: "d1" }, payload: "hi" }, "b", {}); use("Artifact", { action: "list" }, "c", {});
    assert.equal(S().arts.length, 0);
    use("mcp__Claude_Docs__batch", { batch: [], container: { kind: "project", create: { name: "Plan" } } }, "d", {}); use("SendUserFile", { files: ["/r/a.png", "/r/b.png"] }, "e", {}); use("SendUserFile", { files: ["/r/a.csv"] }, "f", {});
    assert.deepEqual(plain(S().arts.map((a) => [a.title, a.kind])), [["Plan", "doc"], ["a.png +1", "image"], ["a.csv", "file"]]);
  });
  test("yours: a failed or refused call leaves no page, a failed update leaves the version", () => {
    fresh(); use("Artifact", { title: "A" }, "a"); assert.equal(S().calls.size, 1); ev("PostToolUseFailure", { tool_name: "Artifact", tool_use_id: "a", error: "boom" }); assert.equal(S().arts.length, 0); assert.equal(S().calls.size, 0);
    use("Artifact", { title: "A" }, "b", { isError: true }); assert.equal(S().arts.length, 0);
    use("Artifact", { title: "A" }, "c", "ok"); use("Artifact", { title: "A" }, "d"); ev("PostToolUseFailure", { tool_name: "Artifact", tool_use_id: "d", error: "x" }, true); assert.equal(S().arts[0].n, 1);
    use("Artifact", { title: "B" }, "e"); ev("Stop"); assert.equal(S().calls.size, 0); assert.equal(S().arts.length, 1);
  });
  test("yours: the gallery is bounded, each page on its own stand, the oldest leaves", () => {
    fresh(); for (let i = 0; i < 20; i++) { ev("PreToolUse", { tool_name: "Artifact", tool_input: { title: "T" + i }, tool_use_id: "g" + i }, false, 1000 + i); ev("PostToolUse", { tool_name: "Artifact", tool_input: { title: "T" + i }, tool_use_id: "g" + i }, i % 2 === 0, 1000 + i); }
    assert.equal(S().arts.length, 12); assert.equal(new Set(S().arts.map((a) => a.slot)).size, 12); assert.ok(S().arts.some((a) => a.title === "T19")); assert.ok(!S().arts.some((a) => a.title === "T0")); draw();
  });
  test("yours: only files really written this turn feed a page", () => {
    fresh(); use("Write", { file_path: "/r/a.html" }, "a", {}); use("Edit", { file_path: "/r/b.html" }, "b"); ev("PostToolUseFailure", { tool_name: "Edit", tool_use_id: "b", error: "x" }); use("Read", { file_path: "/r/c.html" }, "c", {});
    use("Artifact", { title: "A" }, "d", undefined, true); assert.deepEqual(plain(S().calls.get("d").page.src), ["f:/r/a.html"]);
    ev("UserPromptSubmit", { prompt: "next" }); assert.equal(S().wrote.length, 0);
  });
  test("yours: todos follow TodoWrite and TaskCreate/TaskUpdate; a subagent's list is not yours", () => {
    fresh(); const w = (a, b) => use("TodoWrite", { todos: [{ content: "one", status: a }, { content: "two", status: b }] }, "t", {});
    w("in_progress", "pending"); const first = S().todo[0]; w("completed", "in_progress"); assert.equal(S().todo[0], first); assert.deepEqual(plain(S().todo.map((t) => t.st)), ["completed", "in_progress"]);
    ev("PreToolUse", { tool_name: "TodoWrite", agent_id: "x", tool_input: { todos: [] } }); assert.equal(S().todo.length, 2);
    fresh(); use("TaskCreate", { subject: "a" }, "1", { task: { id: "7" } }); use("TaskCreate", { subject: "b" }, "2", "Task #8 created successfully"); use("TaskUpdate", { taskId: "7", status: "completed" }, "3", {}); use("TaskUpdate", { taskId: "8", status: "deleted" }, "4", {});
    assert.deepEqual(plain(S().todo.map((t) => [t.label, t.st])), [["a", "completed"]]);
    fresh(); use("TodoWrite", { todos: Array.from({ length: 40 }, (_, i) => ({ content: "t" + i, status: i < 30 ? "completed" : "pending" })) }, "l", {}); assert.equal(S().todo.length, 16); assert.ok(S().todo.some((t) => t.label === "t30"));
  });
  test("yours: a permission waits, then is allowed by its own call or denied", () => {
    fresh(); use("Bash", { command: "a" }, "1"); use("Bash", { command: "b" }, "2"); ev("PermissionRequest", { tool_name: "Bash", tool_input: { command: "a" } });
    ev("PostToolUse", { tool_name: "Bash", tool_use_id: "2", tool_input: { command: "b" } }); assert.equal(S().perm[0].st, "waiting");
    ev("PostToolUse", { tool_name: "Bash", tool_use_id: "1", tool_input: { command: "a" } }); assert.equal(S().perm[0].st, "allowed");
    ev("PermissionRequest", { tool_name: "Edit", tool_use_id: "3" }); ev("PermissionDenied", { tool_name: "Edit", tool_use_id: "3" }); assert.equal(S().perm[1].st, "denied");
    ev("PermissionRequest", { tool_name: "Edit" }); ev("Stop"); assert.equal(S().perm[2].st, "denied");
    for (let i = 0; i < 30; i++) ev("PermissionRequest", { tool_name: "T" + i }); assert.equal(S().perm.length, 6);
  });
  test("yours: a question shows its header only and is answered", () => {
    fresh(); const q = { questions: [{ header: "Layout", question: "SECRET WORDS?", options: [] }] }; use("AskUserQuestion", q, "1"); assert.equal(S().ask[0].st, "waiting");
    ev("PostToolUse", { tool_name: "AskUserQuestion", tool_input: q, tool_use_id: "1", tool_response: { answers: { "SECRET WORDS?": "x" } } }); const c = S().ask[0].card();
    assert.equal(S().ask[0].st, "answered"); assert.equal(c.h, "Layout"); assert.ok(!JSON.stringify(plain(c)).includes("SECRET"));
  });
  test("yours: pull requests are opened, merged and closed, never made up", () => {
    fresh(); use("Bash", { command: 'git push && gh pr create --title "Fix it" --body "$(cat <<\'EOF\'\ngh pr merge 5\nEOF\n)"' }, "1", { stdout: "https://github.com/a/b/pull/12\n" });
    assert.equal(S().pr[0].label, "#12 Fix it"); assert.equal(S().pr[0].st, "open");
    use("Bash", { command: "gh pr create --title x" }, "2", { stdout: "aborted" }); use("mcp__github__create_pull_request", {}, "3", {}); assert.equal(S().pr.length, 1);
    use("Bash", { command: "gh pr merge 12 --auto" }, "4", {}); assert.equal(S().pr[0].st, "open"); use("Bash", { command: "gh pr merge --squash" }, "5", "Squashed and merged pull request #12"); assert.equal(S().pr[0].st, "merged");
    use("mcp__github__create_pull_request", { owner: "a", repo: "b", title: "Two" }, "6", [{ type: "text", text: '{"number":13}' }]); use("mcp__github__update_pull_request", { pullNumber: 13, state: "closed" }, "7", {}); assert.equal(S().pr[1].st, "closed");
  });
  test("yours: malformed events never throw, live or from history, and everything still draws", () => {
    const junk = [undefined, null, 0, 7, "", "x", "{bad", [], [null], [1, "a"], {}, { text: null }, { content: [{ text: 5 }] }, { files: [null, {}, 3], title: {}, slug: 9, todos: [1, null, {}], questions: [null, { header: 3 }], container: 4, command: {}, subject: [], taskId: null }];
    const tools = ["Artifact", "SendUserFile", "mcp__x-artifact__publish_files", "mcp__x-artifact__edit_version", "mcp__artifacts__create_from_type", "mcp__Claude_Docs__batch", "mcp__Claude_Docs__create", "TodoWrite", "TaskCreate", "TaskUpdate", "AskUserQuestion", "mcp__github__create_pull_request", "mcp__github__merge_pull_request", undefined];
    const err = console.error, seen = []; console.error = (...a) => seen.push(a.map((x) => x?.stack || x).join(" ")); fresh(); let n = 0;
    try { for (const live of [false, true]) for (const tool_name of tools) for (const j of junk) { const id = n++ % 3 ? "j" + n : undefined; for (const k of ["PreToolUse", "PermissionRequest", n % 2 ? "PostToolUse" : "PostToolUseFailure"]) { const row = { ts: 1, event: { hook_event_name: k, tool_name, tool_input: j && typeof j === "object" ? j : undefined, tool_use_id: id, tool_response: j, error: n % 5 ? "x" : undefined } }; C.MODS.find((m) => m.id === "yours").event(row.event, 1, live, { ag: "main" }); } if (n % 10 === 0) draw(); } } finally { console.error = err; }
    assert.deepEqual(seen, []); const s = S(); assert.ok(s.arts.length <= 12 && s.calls.size <= 8 && s.fx.length <= 6 && s.todo.length <= 16 && s.ask.length <= 4 && s.pr.length <= 6);
  });
}
// ---- module: factory
const facEv = (k, extra = {}, ts = 1000) => ({ ts, event: { hook_event_name: k, session_id: "s", cwd: "/r", ...extra } });
const fac = (rows) => { C.M = C.newModel("s"); for (const r of rows) C.apply(r, false); return C.M.ext.factory; };
test("factory: each tool call goes to its station and is over when its result comes", () => {
  const s = fac([pre("Read", { file_path: "/r/a.rs" }, { tool_use_id: "1" }), pre("Edit", { file_path: "/r/a.rs" }, { tool_use_id: "2" }), pre("Bash", { command: "cargo test" }, { tool_use_id: "3" }), pre("WebFetch", { url: "https://docs.rs/x" }, { tool_use_id: "4" }), pre("mcp__github__get_issue", {}, { tool_use_id: "5" }), pre("Skill", { skill: "simplify" }, { tool_use_id: "6" }), pre("TodoWrite", { todos: [] }, { tool_use_id: "7" }), pre("Artifact", { file_path: "/r/page.html" }, { tool_use_id: "8" })]);
  assert.deepEqual(plain([...s.open.values()].map((o) => o.at)), ["read", "write", "shell", "web", "mcp", "skill", "plan", "art"]);
  C.apply(facEv("PostToolUse", { tool_use_id: "3" }, 1005), false); assert.equal(s.open.size, 7); assert.equal(s.last.shell.done, 1005);
  C.apply(facEv("Stop", {}, 1010), false); assert.equal(s.open.size, 0); assert.equal(s.last.read.done, 1010);
});
test("factory: a search counts its matches; a failure lights the lamp of its station; workers keep their last five jobs", () => {
  const s = fac([pre("Grep", { pattern: "x" }, { tool_use_id: "g" }), facEv("PostToolUse", { tool_use_id: "g", tool_response: { filenames: ["/r/a.rs", "/r/b.rs"] } })]);
  assert.equal(s.last.search.n, 2);
  for (let i = 0; i < 9; i++) C.apply(pre("Bash", { command: "ls" }, { tool_use_id: "b" + i }), false);
  assert.equal(s.log.shell.n, 9); assert.equal(s.log.shell.rows.length, 5);
  C.apply(facEv("PostToolUseFailure", { tool_use_id: "b8", is_interrupt: true }), false); assert.ok(!s.fail.shell);
  C.apply(facEv("PostToolUseFailure", { tool_use_id: "b7", error: "exit 1" }, 1007), false); assert.equal(s.fail.shell, 1007);
});
test("factory: subagents are out until they stop, prompts are counted in packages and their words are not kept", () => {
  const s = fac([facEv("UserPromptSubmit", { prompt: "please keep this secret sentence away from the board" }), facEv("SubagentStart", { agent_id: "a", agent_type: "Explore" }), pre("Read", { file_path: "/r/a.rs" }, { agent_id: "a" }), pre("Read", { file_path: "/r/b.rs" }, { agent_id: "late" })]);
  assert.deepEqual([...s.agents.keys()], ["a", "late"]); assert.equal(s.agents.get("a").n, 1); assert.equal(s.open.size, 0);
  assert.match(s.log.load.rows[0][1], /^prompt · \d packages$/); assert.ok(!JSON.stringify(s.log).includes("secret"));
  C.apply(facEv("SubagentStop", { agent_id: "a" }), false); assert.equal(s.agents.size, 1);
});
test("factory: one compaction is noted once, from the hook or from a sudden drop of the context", () => {
  const use = (id, n, ts) => facEv("Usage", { message_id: id, model: "claude-opus-5-5", input: 10, output: 1, cache_read: n }, ts);
  const s = fac([use("1", 150000, 1), facEv("PreCompact", {}, 500), use("2", 30000, 520)]); assert.equal(s.log.core.n, 1);
  C.apply(use("3", 160000, 900), false); C.apply(use("4", 20000, 1000), false); assert.equal(s.log.core.n, 2); assert.equal(s.compact, 1000);
});
test("factory: malformed events never throw and its state stays small", () => {
  const f = C.MODS.find((m) => m.id === "factory"); C.M = C.newModel("s"); const cx = { ag: "main", sub: false };
  for (const k of ["UserPromptSubmit", "Typed", "SubagentStart", "SubagentStop", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PreCompact", "Usage", "Stop", "SessionEnd", "Whatever", undefined])
    for (const x of [{}, { prompt: 5, text: 7, tool_input: null, tool_name: null, agent_id: 9 }, { tool_input: "str", tool_name: "Read", tool_response: [null, 3] }, { tool_input: { file_path: 4 }, tool_name: "Write" }, { tool_name: "Artifact", tool_input: { title: {} } }]) { f.event({ hook_event_name: k, ...x }, 1, false, cx); f.event({ hook_event_name: k, ...x }, 1, true, { ag: 9, sub: true }); f.event({ hook_event_name: k, ...x }, 1, false, undefined); }
  for (let i = 0; i < 500; i++) { C.apply(pre("Bash", { command: "ls" }, { tool_use_id: "n" + i }), false); C.apply(facEv("SubagentStart", { agent_id: "x" + i }), false); }
  const s = C.M.ext.factory; assert.ok(s.open.size <= 60); assert.ok(s.agents.size <= 40);
});
test("the chip page runs under the relay's hash-based CSP: one inline script, no inline handlers, no src scripts", async () => {
  const { inlineScripts, cspFor } = await import("../src/csp.mjs");
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8");
  assert.equal(inlineScripts(html).length, 1);
  assert.ok(!/<script[^>]*\bsrc=/i.test(html));
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script>[\s\S]*<\/script>/, "")), "no inline event handler attributes");
  assert.ok(!/\son[a-z]+=["']/i.test(inlineScripts(html)[0].match(/`[^`]*`/g)?.join("") || ""), "no handlers in generated HTML");
  assert.match(await cspFor(html), /script-src 'sha256-[A-Za-z0-9+/=]+'/);
});
test("life leaves what it read from a result on the shared context for the modules after it", () => {
  C.M = C.newModel("s"); const seen = [], spy = { id: "spy", event: (e, ts, live, cx) => seen.push({ k: e.hook_event_name, ...cx }) }; C.MODS.push(spy);
  const run = (id, command, stdout) => { C.apply(pre("Bash", { command }, { tool_use_id: id }), false); C.apply(post("Bash", { command }, { stdout }, { tool_use_id: id }), false); return seen.at(-1); };
  try {
    assert.deepEqual(plain([run("a", "cargo test", "test x ... ok\ntest y ... FAILED\ntest result: FAILED. 1 passed; 1 failed;").tests].map((t) => [t.pass, t.fail])), [[1, 1]]);
    C.apply(pre("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b\nc" }, { tool_use_id: "e" }), false); C.apply(post("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b\nc" }, {}, { tool_use_id: "e" }), false); assert.deepEqual(plain(seen.at(-1).size), { add: 2, del: 1 });
    assert.deepEqual(plain(run("b", "git commit -am x", "[main 1111111] x").commits), [{ hash: "1111111", branch: "main", files: 1 }]);
    assert.equal(run("c", "git push", "abc1234..1111111  main -> main").pushed, 1); assert.equal(run("d", "git push", "Everything up-to-date").pushed, 0);
    assert.equal(run("f", "rm a.rs", "").gone, 1); assert.equal(seen.at(-1).bg, 0);
  } finally { C.MODS.splice(C.MODS.indexOf(spy), 1); }
});
// ---------- the factory: freight line, test lab, couriers, bell, fans, shredder, shift report
const facRun = (tool_name, tool_input, tool_response, x = {}, live = false, ts = 1000) => { const tool_use_id = "fr" + facRun.n++, o = { tool_name, tool_input, tool_use_id, session_id: "s", cwd: "/r", ...x };
  C.apply({ ts, event: { hook_event_name: "PreToolUse", ...o } }, live); C.apply({ ts: ts + 1, event: { hook_event_name: "PostToolUse", ...o, tool_response } }, live); }; facRun.n = 0;
const factory = () => C.MODS.find((m) => m.id === "factory"), fresh = () => { C.M = C.newModel("s"); return C.M.ext.factory; };
const tests = (n, bad = () => false) => ({ stdout: Array.from({ length: n }, (_, i) => `test t${i} ... ${bad(i) ? "FAILED" : "ok"}`).join("\n") + `\ntest result: ok. ${Array.from({ length: n }, (_, i) => i).filter((i) => !bad(i)).length} passed; ${Array.from({ length: n }, (_, i) => i).filter(bad).length} failed;` });
const steps = (n, dt = .05) => { for (let i = 0; i < n; i++) factory().ground(dt, 1010 + i * dt); };

test("factory: no station, resting place or cat spot is inside a machine, and a way between any two at most brushes a corner", () => {
  const { ST, CREW, SOLID, CATS, POSTS, NEARCORE, way } = factory()._, BENCH = [.62, .86], // the one solid thing workers sit on
    hit = (a, b, slack = 1e-6) => SOLID.find((s) => (s[0] !== BENCH[0] || s[1] !== BENCH[1]) && Math.abs(a - s[0]) < s[2] - slack && Math.abs(b - s[1]) < s[3] - slack);
  const spots = [...Object.values(ST).flatMap((s) => [s.spot, s.fix]), ...CREW.flatMap((c) => c.slice(3)), ...Object.values(CATS), ...POSTS, ...NEARCORE].filter(Boolean).map((p) => [p[0], p[1]]);
  assert.ok(spots.length > 40); for (const p of spots) assert.equal(hit(...p), undefined, "free: " + p);
  for (const p of spots) for (const q of spots) { let [a, b] = p; const path = way(a, b, q[0], q[1]); assert.ok(Array.isArray(path), `${p} to ${q}`);
    for (const [x, y] of path) { for (let i = 1; i < 20; i++) assert.equal(hit(a + (x - a) * i / 20, b + (y - b) * i / 20, .01), undefined, `${p} to ${q}`); a = x; b = y; } assert.ok(Math.hypot(a - q[0], b - q[1]) < .02, `${p} arrives at ${q}`); }
});
test("factory: commits stand on the train until a push, also when they come from history", () => {
  const s = fresh(); for (const h of ["1111111", "2222222"]) { facRun("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, {}); facRun("Bash", { command: "git commit -am x" }, { stdout: `[main ${h}] x` }); }
  assert.equal(s.cargo.length, 2); assert.ok(s.cargo.every((x) => x.on === 2 && !x.c.pushed)); assert.equal(s.log.ship.n, 2);
  facRun("Bash", { command: "git push" }, { stdout: "abc1234..2222222  main -> main" }); assert.ok(s.cargo.every((x) => x.c.pushed)); steps(5); assert.equal(s.cargo.filter((x) => !x.c.pushed).length, 0);
  for (let i = 0; i < 90; i++) facRun("Bash", { command: "git commit -am x" }, { stdout: `[main ${(0x3000000 + i).toString(16)}] x` }); assert.ok(s.cargo.length <= 60);
});
test("factory: the lab has one lamp per test, bounded, with the failures always among them", () => {
  const s = fresh(); facRun("Bash", { command: "cargo test" }, tests(6, (i) => i === 2)); assert.deepEqual(plain(s.test.ok), [true, true, false, true, true, true]); assert.equal(s.test.pass, 5);
  facRun("Bash", { command: "cargo test" }, tests(300, (i) => i > 296)); assert.ok(s.test.ok.length <= 40); assert.equal(s.test.ok.filter((x) => !x).length, 3); assert.equal(s.test.pass + s.test.fail, 300);
});
test("factory: background commands get a fan until they end, a deleted file is shredded, junk is not", () => {
  const s = fresh(); facRun("Bash", { command: "npm run dev", run_in_background: true }, { backgroundTaskId: "b1" }); facRun("Bash", { command: "ls" }, {}); assert.deepEqual([...s.bgSeen.keys()].length, 1);
  facRun("KillShell", { shell_id: "b1" }, {}); facRun("Bash", { command: "ls" }, {}); assert.equal(s.bgSeen.size, 0);
  assert.equal(s.shred.n, 0); facRun("Read", { file_path: "/r/old.rs" }, {}); facRun("Bash", { command: "rm old.rs" }, {}); assert.equal(s.log.shred?.n, 1);
});
test("factory: the shift report counts one turn, helpers included, and keeps the turn before", () => {
  const s = fresh(); C.apply({ ts: 1, event: { hook_event_name: "UserPromptSubmit", prompt: "go now" } }, false);
  facRun("Read", { file_path: "/r/a.rs" }, {}); facRun("Read", { file_path: "/r/a.rs" }, {}); facRun("Read", { file_path: "/r/b.rs" }, {}, { agent_id: "a1" }); facRun("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b\nc" }, {}); facRun("Bash", { command: "cargo test" }, tests(3));
  const t = s.turnNow; assert.deepEqual([t.read, t.edits, t.add, t.del, t.cmds, t.pass, t.fails], [2, 1, 2, 1, 1, 3, 0]);
  C.apply({ ts: 2000, event: { hook_event_name: "Stop" } }, false); assert.equal(t.to, 2000); C.apply({ ts: 2100, event: { hook_event_name: "UserPromptSubmit", prompt: "and again" } }, false); assert.equal(s.turnWas, t); assert.equal(s.turnNow.read, 0);
});
test("factory: thousands of steps with live work, 30 helpers and a waiting permission stay bounded and never throw", () => {
  const s = fresh(); steps(2);
  for (let i = 0; i < 30; i++) { C.apply(facEv("SubagentStart", { agent_id: "h" + i, agent_type: "Explore" }), true); C.apply({ ts: 1000, event: { hook_event_name: "PreToolUse", tool_name: i % 2 ? "Read" : "WebFetch", tool_input: { file_path: "/r/x.rs", url: "https://a.dev/b" }, tool_use_id: "hc" + i, agent_id: "h" + i } }, true); }
  C.apply({ ts: 1000, event: { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm publish" }, tool_use_id: "pp" } }, true); C.apply(facEv("PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm publish" } }), true);
  for (let i = 0; i < 20; i++) { facRun("Bash", { command: "cargo test" }, tests(50, (k) => k === i), {}, true); facRun("Bash", { command: "git commit -am x" }, { stdout: `[main ${(0x4000000 + i).toString(16)}] x` }, {}, true); facRun("Bash", { command: "rm x.rs" }, {}, {}, true); steps(100); }
  assert.ok(s.wait.length >= 1); assert.ok(s.fleet.size <= 40 && s.cargo.length <= 60 && s.belt.length <= 60 && s.bits.length <= 400); for (const w of s.men) { assert.ok(w.q.length <= 12, w.name); assert.ok(Number.isFinite(w.a) && Number.isFinite(w.b), w.name); }
});
test("factory: while Claude thinks everybody works, and it is no job", () => {
  const s = fresh(); C.apply(facEv("UserPromptSubmit", { prompt: "go" }), false); assert.notEqual(C.M.think, null); steps(200); let idle = 0; for (let i = 0; i < 60; i++) { steps(10); for (const w of s.men) if (!w.away && !w.job) { if (!w.keep?.think) idle++; assert.ok(!["sit", "sleep"].includes(w.pose), w.name); } } assert.ok(idle < s.men.length * 60 * .05, "idle: " + idle); assert.equal(Object.values(s.log).reduce((n, l) => n + l.n, 0), 1, "only the prompt was a job, thinking is none");
});
