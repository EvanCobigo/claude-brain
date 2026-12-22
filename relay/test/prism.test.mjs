import test from "node:test";
import assert from "node:assert/strict";
import { load, init, session } from "./harness.mjs";

const D = load(), P = load({ phone: true }), api = D.api;
init(api);
const pre = (ts, tool, input, id = "t" + ts) => [ts, { hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: id }];
const post = (ts, tool, input, id, resp = {}) => [ts, { hook_event_name: "PostToolUse", tool_name: tool, tool_input: input, tool_use_id: id, tool_response: resp }];
const fail = (ts, tool, input, id, error) => [ts, { hook_event_name: "PostToolUseFailure", tool_name: tool, tool_input: input, tool_use_id: id, error }];
const ev = (ts, kind, extra = {}) => [ts, { hook_event_name: kind, ...extra }];
const run = (pairs) => api.build(session(pairs));
// PR #9's own places and paths, which the "classic" switch keeps: such a test runs with the zoned look off
const classic = (title, fn) => test(title + " (classic look)", () => { D.get("webOn = false"); try { fn(); } finally { D.get("webOn = true"); } });
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));   // values from the viewer's vm have other prototypes
// a pulse as the nodes it passes through: C = Claude, S:id = a subagent, key = a node, sat:key = a satellite
const name = (S, r) => r[0] === "c" ? "C" : r[0] === "o" ? "O" : r[0] === "s" ? "S:" + r[1] : r[0] === "t" ? "sat:" + r[1] : r[0] === "y" ? "Y" : r[0] === "m" ? "+" + r[1] : S.layers.sets[r[1]].nodes[r[2]]?.key;
const routes = (S, o = {}) => S.layers.pulses.filter((p) => o.laser === undefined || !!p.laser === o.laser).map((p) => [p.from, ...p.via, p.to].map((r) => name(S, r)));
const node = (S, key) => { for (const set of S.layers.sets) { const n = set.nodes.find((x) => x.key === key); if (n) return n; } };
const sat = (S, key) => S.layers.sats.find((x) => x.key === key);

test("flag parsing: flags as written, never their values", () => {
  const p = api.parseSeg("python -abc x.py");
  same(p.flags, ["-abc"]); same(p.files, ["x.py"]); assert.equal(p.prog, "python");
  same(api.parseSeg("cargo test --release --test=auth -j4").flags, ["--release", "--test", "-j4"]);
  same(api.parseSeg("git commit -m 'fix: a -b thing' --amend").flags, ["-m", "--amend"]);
  same(api.parseSeg("head -1 f.txt").flags, []);       // a bare number is not a flag
  same(api.parseSeg("ls -la -la").flags, ["-la"]);
  assert.equal(api.shSplit("a && b | c; d 2>&1").length, 4);
  assert.equal(api.shSplit("echo 'a && b'").length, 1);
});

test("path: Claude -> command -> flag -> file, and the result returns the same way", () => {
  const c = { command: "python -abc x.py" };
  const S = run([pre(100, "Bash", c, "a"), post(101, "Bash", c, "a", { stdout: "x".repeat(400) })]);
  same(routes(S)[0], ["C", "sh:python", "sat:sh:python|-abc", "f:x.py"]);
  same(routes(S)[1], ["f:x.py", "sat:sh:python|-abc", "sh:python", "C"]);
  assert.equal(sat(S, "sh:python|-abc").kind, "fl"); assert.equal(sat(S, "sh:python|-abc").tool, "sh:python");
});
test("path: a command with flags but no file goes there and back; one light per flag; a command alone is unchanged", () => {
  const S = run([pre(100, "Bash", { command: "ls -la -h" }, "a"), post(101, "Bash", { command: "ls -la -h" }, "a", {}), pre(110, "Bash", { command: "make" }, "b")]);
  same(routes(S).slice(0, 2), [["C", "sh:ls", "sat:sh:ls|-la"], ["C", "sh:ls", "sat:sh:ls|-h"]]);
  same(routes(S).slice(2), [["sat:sh:ls|-la", "sh:ls", "C"], ["sat:sh:ls|-h", "sh:ls", "C"], ["C", "sh:make"]]);
});
test("path: a direct Read, Edit or Write goes straight from Claude to the file", () => {
  const S = run([pre(100, "Read", { file_path: "/r/src/a.rs" }), pre(110, "Edit", { file_path: "/r/src/a.rs", old_string: "a", new_string: "b" })]);
  same(routes(S)[0], ["f:src/a.rs", "d:src", "C"]);   // the file sits under its folder hub: the light routes through it
  //   // as in PR #9 a read flows from the file to Claude; an edit goes from Claude to the file
  same(routes(S)[1], ["C", "d:src", "f:src/a.rs"]);
});
classic("path: a subagent's command goes Claude -> hexagon -> command -> flag -> file", () => {
  const S = run([[100, { hook_event_name: "PreToolUse", agent_id: "ag1", agent_type: "Plan", tool_name: "Bash", tool_input: { command: "cat -n a.rs" }, tool_use_id: "q" }]]);
  same(routes(S)[0], ["C", "S:ag1", "sh:cat", "sat:sh:cat|-n", "f:a.rs"]);
});
test("path: search goes Claude -> tool -> pattern -> each matched file that has a node (as in PR #9)", () => {
  const g = { pattern: "fn rotate" }, resp = { filenames: ["/r/src/a.rs", "/r/src/none.rs"] };
  const S = run([pre(90, "Read", { file_path: "/r/src/a.rs" }), pre(100, "Grep", g, "g"), post(101, "Grep", g, "g", resp)]), rs = routes(S).map((r) => r.join());
  assert.ok(rs.includes("C,find:Grep,sat:find:Grep|fn rotate")); assert.ok(rs.includes("C,find:Grep,sat:find:Grep|fn rotate,d:src,f:src/a.rs"));
  assert.ok(!rs.some((r) => r.includes("none.rs")));
});

test("hop delay: the light waits HOP_DELAY (0.1 s, one constant) at every node", () => {
  assert.equal(api.HOP_DELAY, .1);
  assert.ok(Math.abs(api.HOP - api.HOP * api.TRAVEL - api.HOP_DELAY) < 1e-9, "a hop is travel plus delay");
  const pl = { from: ["n", 1, 2], via: [["n", 1, 0]], to: ["n", 1, 1] };     // two hops
  const wait = api.pulseLeg(pl, api.HOP * api.TRAVEL + api.HOP_DELAY / 2);   // halfway through the pause at the middle node
  assert.equal(wait.u, 1); assert.ok(Math.abs(wait.dwell - .5) < 1e-9); assert.equal(api.pulseLeg(pl, api.HOP + .01).dwell, 0);
  assert.equal(api.pulseLeg(pl, api.HOP + .01 * api.HOP).a[0], "n");      // then it is on the second hop
});

test("spires: nothing connects straight into Claude; a prompt goes node -> you (directly) -> your spire -> Claude; Claude -> its spire -> you", () => {
  const r = api.routeOf({ from: ["c"], via: [["n", 1, 0]], to: ["n", 1, 1], start: 5 }); assert.equal(r.map((x) => x[0]).join(), ["c", "n", "n"].join());
  const q = api.routeOf({ from: ["n", 3, 0], via: [["y"]], to: ["c"], start: 7 }); assert.equal(q.map((x) => x[0]).join(), ["n", "y", "u", "c"].join());
  const inb = api.routeOf({ from: ["n", 1, 0], via: [], to: ["c"], start: 3 }); assert.equal(inb.map((x) => x[0]).join(), ["n", "c"].join());
  const out = api.routeOf({ from: ["c"], via: [], to: ["y"], start: 4 }); assert.equal(out.map((x) => x[0]).join(), ["c", "p", "y"].join());
  const sub = api.routeOf({ from: ["c"], via: [["s", "a1"]], to: ["n", 1, 1], start: 5 }); assert.equal(sub.map((x) => x[0]).join(), ["c", "s", "n"].join());
});

test("PR #9's look is kept: nodes never hide or disappear", () => {
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "a"), pre(100 + 7200, "Read", { file_path: "/r/b.rs" }, "b")]);
  assert.ok(node(S, "f:a.rs") && node(S, "f:b.rs"), "a node used two hours ago is still there");
});
test("less fading: even the oldest, least used node keeps about half its brightness", () => {
  const dimmest = api.nodeAlpha(.12, 0, 0, 1, 1);      // idle glow floor, furthest back, fully stale
  assert.ok(dimmest >= .49 && dimmest < .56, "dimmest " + dimmest);
  assert.ok(api.nodeAlpha(.12, 0, 1, 1, 0) > .7 && api.nodeAlpha(1, 1, 1, 1, 0) === 1);
});
test("smaller file circles: a third smaller than before, still bigger than a tool diamond once the halo is counted", () => {
  assert.ok(Math.abs(api.FILE_CORE - 2.6 * 2 / 3) < .05, "core " + api.FILE_CORE);
  assert.ok(api.FILE_CORE * 1.9 > 2, "with its soft halo (1.9x) a file is still larger than a tool diamond (core 2)");
});
classic("files: each folder has its own area of the layer, spread all around, scattered (not a grid) inside it", () => {
  const dirs = ["src", "docs", "test", "cloud", "relay/src", "relay/test", "a/b", "c/d", "e/f", "g/h"];
  const S = run(Array.from({ length: 80 }, (_, i) => pre(100 + i, "Read", { file_path: `/r/${dirs[i % 10]}/f${i}.rs` }, "r" + i))), files = S.layers.sets[1].nodes;
  const octant = new Set(files.map((n) => Math.floor(((Math.atan2(n.pos.z, n.pos.x) + Math.PI) / (2 * Math.PI)) * 8) % 8));
  assert.equal(octant.size, 8, "files in every direction");
  const ang = (n) => Math.atan2(n.pos.z, n.pos.x), diff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const own = files.filter((n) => n.key.startsWith("f:src/")), other = files.filter((n) => n.key.startsWith("f:docs/"));
  const mean = (a) => Math.atan2(a.reduce((s, n) => s + Math.sin(ang(n)), 0), a.reduce((s, n) => s + Math.cos(ang(n)), 0));
  assert.ok(own.length && own.every((n) => diff(ang(n), mean(own)) < .8), "the files of one folder sit together");
  assert.ok(diff(mean(own), mean(other)) > .5, "another folder has another area");
  const r = files.map((n) => Math.hypot(n.pos.x, n.pos.z)); assert.ok(Math.max(...r) - Math.min(...r) > .25, "radii vary");
});
classic("tools: each type (shell, search, web, MCP, skills, git) has its own area of the tools plane", () => {
  const S = run([pre(100, "Bash", { command: "ls" }, "a"), pre(101, "Bash", { command: "cat x.txt" }, "b"), pre(102, "Grep", { pattern: "foo" }, "c"), pre(103, "WebFetch", { url: "https://example.com/x" }, "d")]);
  const t = S.layers.sets[1].nodes.filter((n) => !n.key.startsWith("f:")), at = (pre) => t.find((n) => n.key.startsWith(pre));
  const sh = at("sh:"), find = at("find:"), web = at("web:");
  assert.ok(sh && find && web, "three types placed");
  assert.ok(Math.hypot(sh.pos.x - find.pos.x, sh.pos.z - find.pos.z) > .1 && Math.hypot(sh.pos.x - web.pos.x, sh.pos.z - web.pos.z) > .1, "the types are apart");
});
test("a prompt travels from its node through you up to Claude, in straight lines", () => {
  const S = run([ev(100, "UserPromptSubmit", { prompt: "please add refresh token rotation to the login route and update every test" })]);
  const w = S.talk.waves.filter((x) => x.to[0] === "c");
  assert.ok(w.length >= 2 && w.every((x) => x.from[0] === "n" && x.via.length === 1 && x.via[0][0] === "y"), "prompt node -> you -> Claude");
  assert.ok(api.pulseSecs && true);
});
test("a connection blinks bright for 0.15 s, then fades out over about 6 s", () => {
  assert.equal(api.edgeGlow(-1), 0); assert.equal(api.edgeGlow(.1), 1);
  assert.ok(api.edgeGlow(.2) > .95 && api.edgeGlow(3) > .2 && api.edgeGlow(3) < .6 && api.edgeGlow(6.2) < .01);
});
test("line colours blend hue to hue, never through grey, and keep each end's own colour", () => {
  const blue = [130, 210, 255], orange = [255, 176, 60];
  assert.deepEqual(api.hueMix(blue, orange, 0).map(Math.round), blue); assert.deepEqual(api.hueMix(blue, orange, 1).map(Math.round), orange);
  for (let u = .1; u < 1; u += .1) { const c = api.hueMix(blue, orange, u), sat = (Math.max(...c) - Math.min(...c)) / Math.max(...c); assert.ok(sat > .5, "stays saturated at " + u.toFixed(1)); }
  const mid = api.hueMix(blue, orange, .5); assert.ok(mid[2] > mid[1] || mid[0] > mid[1], "passes through purple/pink, not green");
});

test("Claude's replies go to you as phrase packets, like your prompts the other way and in another colour", () => {
  const S = run([ev(100, "UserPromptSubmit", { prompt: "please add refresh token rotation to the login route and update every test" }), ev(110, "Typed", { words: 60, text: "Done. I changed token.rs and added tests." })]);
  const to = S.talk.waves.filter((w) => w.from[0] === "c" && w.to[0] === "y"), from = S.talk.waves.filter((w) => w.to[0] === "c");
  assert.ok(to.length >= 4, "a 60-word reply is several packets"); assert.ok(to.every((w, i) => i === 0 || w.start >= to[i - 1].start), "staggered");
  assert.ok(to.every((w) => w.rgb === api.REPLY_RGB) && from.length >= 2 && from.every((w) => w.rgb === api.USER), "replies and prompts have different colours");
  assert.notEqual(JSON.stringify(api.REPLY_RGB), JSON.stringify(api.USER)); assert.equal(S.talk.lasers.length, 0, "no laser for replies any more");
});
classic("tools and files are separate layers: tools clump by type near the centre, files spread wide", () => {
  const kinds = ["sh", "find", "web", "mcp"], pairs = [];
  for (let i = 0; i < 30; i++) for (const k of kinds) { const key = k === "sh" ? `sh:t${i}` : k === "find" ? `find:t${i}` : k === "web" ? `web:t${i}.com` : `mcp:s:t${i}`; const tool = k === "sh" ? ["Bash", { command: `t${i}` }] : k === "web" ? ["WebFetch", { url: `https://t${i}.com` }] : k === "mcp" ? ["mcp__s__t" + i, {}] : ["Grep", { pattern: "p" + i }]; pairs.push(pre(100 + pairs.length, tool[0], tool[1], "x" + pairs.length)); }
  for (let i = 0; i < 100; i++) pairs.push(pre(500 + i, "Read", { file_path: `/r/src/d${i % 9}/f${i}.rs` }, "r" + i));
  const sess = session(pairs), S = api.build(sess), set = S.layers.sets[1].nodes;
  const tools = set.filter((n) => !api.isFileNode(n.key)), files = set.filter((n) => n.key.startsWith("f:"));
  assert.ok(tools.length >= 85 && files.length === 100);
  assert.ok(tools.every((n) => Math.hypot(n.pos.x, n.pos.z) <= api.TOOL_R + 1e-9), "every tool is within about a third of the layer's radius");
  let min = 9; for (let i = 0; i < tools.length; i++) for (let j = i + 1; j < tools.length; j++) min = Math.min(min, Math.hypot(tools[i].pos.x - tools[j].pos.x, tools[i].pos.z - tools[j].pos.z));
  assert.ok(min >= api.TOOL_SEP * .999, "no overlap " + min);
  const g = (n) => api.toolGroup(n.key), cen = {}; for (const k of [0, 1, 2, 3]) { const m = tools.filter((n) => g(n) === k); cen[k] = [m.reduce((a, n) => a + n.pos.x, 0) / m.length, m.reduce((a, n) => a + n.pos.z, 0) / m.length]; }
  for (const k of [0, 1, 2, 3]) for (const o of [0, 1, 2, 3]) if (o !== k) { const m = tools.filter((n) => g(n) === k), d = (c) => m.reduce((a, n) => a + Math.hypot(n.pos.x - cen[c][0], n.pos.z - cen[c][1]), 0) / m.length; assert.ok(d(k) < d(o), `clump ${k} sits nearer its own centre than ${o}'s`); }
  assert.ok(Math.max(...files.map((n) => Math.hypot(n.pos.x, n.pos.z))) > .6, "files spread wide");
  const ys = tools.map((n) => api.nodePos(S, 1, set.indexOf(n))[1] - api.TOOL_Y), lo = Math.min(...ys), hi = Math.max(...ys), mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  assert.ok(hi - lo > api.TOOL_H * 1.7 && Math.abs(mean) < api.TOOL_H * .2, "tools spread evenly up and down their plane");
  const bins = new Array(5).fill(0); for (const y of ys) bins[Math.min(4, Math.floor((y + api.TOOL_H) / (2 * api.TOOL_H) * 5))]++; assert.ok(bins.every((b) => b >= ys.length / 5 * .5), "no bunching: " + bins);
  assert.ok(new Set(ys.map((y) => y.toFixed(4))).size > ys.length * .9, "not a grid: heights differ");
  assert.ok(api.nodePos(S, 1, set.indexOf(tools[0]))[1] > api.nodePos(S, 1, set.indexOf(files[0]))[1], "the tools plane is above the files plane");
  const before = new Map(tools.map((n) => [n.key, [n.pos.x, n.pos.z]]));
  for (let i = 0; i < 50; i++) { S.phys.t = Date.now() / 1000 - .5; api.stepNodes(S, 600); }
  for (const n of tools) same([n.pos.x, n.pos.z], before.get(n.key));            // a tool stays in its clump
});
test("no caps in practice: every tool and file keeps its node, and nothing folds into +N", () => {
  const mk = (n) => [...Array.from({ length: n }, (_, i) => pre(100 + i, "Read", { file_path: `/r/f${i}.rs` }, "r" + i)), ...Array.from({ length: n }, (_, i) => pre(100 + n + i, "Bash", { command: `tool${i}` }, "b" + i))];
  const S = run(mk(310)), set = S.layers.sets[1]; assert.equal(set.nodes.filter((n) => api.isFileNode(n.key)).length, 310); assert.equal(set.nodes.filter((n) => !api.isFileNode(n.key)).length, 310); assert.equal(set.folded.size, 0);
});

test("satellites: flags (no cap), functions of an edit, test cases of a test file", () => {
  const S = run([pre(100, "Bash", { command: "tool -a -b -c -d -e -f -g -h -i -j" }, "a")]);
  assert.equal(S.layers.sats.filter((x) => x.tool === "sh:tool").length, 10);
  const code = "#[test]\nfn refresh_rotates() {}\nfn rotate_token() {}\n";
  const S2 = run([pre(100, "Write", { file_path: "/r/tests/auth_test.rs", content: code }, "w"), pre(110, "Edit", { file_path: "/r/src/t.rs", old_string: "", new_string: "fn issue_pair() {}\n" }, "e")]);
  assert.equal(sat(S2, "f:tests/auth_test.rs|refresh_rotates").kind, "tc"); assert.equal(sat(S2, "f:tests/auth_test.rs|rotate_token").kind, "fn"); assert.equal(sat(S2, "f:src/t.rs|issue_pair").kind, "fn");
  assert.ok(routes(S2).some((r) => r.join() === "C,f:src/t.rs,sat:f:src/t.rs|issue_pair"));
  same(api.fnNames("def a():\n const b = (x) => 1\n function c() {}"), ["a", "c", "b"]);
  same(api.tcNames("it('adds', () => {})\ndef test_x(): pass"), ["test_x", "adds"]);
});
test("test cases turn green or red from a test run", () => {
  const w = { file_path: "/r/tests/a_test.rs", content: "#[test]\nfn good() {}\n#[test]\nfn bad() {}\n" }, c = { command: "cargo test" };
  const S = run([pre(100, "Write", w, "w"), pre(110, "Bash", c, "b"), post(111, "Bash", c, "b", { stdout: "test good ... ok\ntest bad ... FAILED\n" })]);
  assert.equal(sat(S, "f:tests/a_test.rs|good").state, "pass"); assert.equal(sat(S, "f:tests/a_test.rs|bad").state, "fail");
  assert.ok(routes(S).some((r) => r.join() === "sat:f:tests/a_test.rs|bad,f:tests/a_test.rs,sh:cargo,C"), "the result returns test case -> file -> command -> Claude");
  same(api.testResults("test a::b ... ok\n--- FAIL: TestX\n  ✓ works (3 ms)").sort((a, b) => a.name < b.name ? -1 : 1), [{ name: "b", ok: true }, { name: "TestX", ok: false }, { name: "works", ok: true }].sort((a, b) => a.name < b.name ? -1 : 1));
});
test("git: a branch node and each commit a satellite of it, with the files it included", () => {
  const add = { command: "git add src/a.rs" }, cm = { command: "git commit -m 'Add a thing'" };
  const S = run([pre(100, "Edit", { file_path: "/r/src/a.rs", old_string: "", new_string: "x" }, "e"), pre(105, "Bash", { command: "git checkout -b feat/x" }, "b"), pre(110, "Bash", add, "a"),
    pre(120, "Bash", cm, "c"), post(121, "Bash", cm, "c", { stdout: "[feat/x abc1234] Add a thing\n 1 file changed" })]);
  assert.ok(node(S, "br:feat/x")); const c = sat(S, "br:feat/x|abc1234");
  assert.equal(c.kind, "cm"); same(c.files, ["f:src/a.rs"]); assert.match(c.label, /^abc1234 Add a thing/);
  assert.ok(routes(S).some((r) => r.join() === "C,sh:git,br:feat/x,sat:br:feat/x|abc1234"));
  same(api.commitOf("[main (root-commit) 1a2b3c4] first"), { branch: "main", hash: "1a2b3c4", msg: "first" });
});
test("the new you nodes: todo items, prompts (their packets rise from the node), approvals, questions, PRs", () => {
  const td = (st) => ({ todos: [{ content: "Write tests", activeForm: "Writing tests", status: st }, { content: "Ship", activeForm: "Shipping", status: "pending" }] });
  const q = { questions: [{ question: "?" }] }, pr = { command: "gh pr create --title 'Rotate tokens'" }, mg = { command: "gh pr merge 12 --squash" };
  const S = run([pre(100, "TodoWrite", td("pending"), "t1"), pre(110, "TodoWrite", td("in_progress"), "t2"), pre(120, "TodoWrite", td("completed"), "t3"),
    ev(130, "UserPromptSubmit", { prompt: "please add refresh token rotation to the login route and update every test" }),
    pre(140, "Bash", { command: "ls" }, "a"), ev(141, "PermissionRequest", { tool_name: "Bash", tool_use_id: "a" }), post(145, "Bash", { command: "ls" }, "a", {}),
    pre(150, "Write", { file_path: "/r/.env", content: "x" }, "w"), ev(151, "PermissionRequest", { tool_name: "Write", tool_use_id: "w" }), ev(153, "PermissionDenied", { tool_name: "Write", tool_use_id: "w" }), fail(153, "Write", { file_path: "/r/.env" }, "w", "The user doesn't want to proceed"),
    pre(160, "AskUserQuestion", q, "q"), pre(170, "Bash", pr, "p"), post(171, "Bash", pr, "p", { stdout: "https://github.com/acme/api/pull/12" })]);
  assert.equal(node(S, "todo:1").state, "done"); assert.equal(node(S, "todo:2").state, "pending");
  assert.ok(S.layers.pulses.some((p) => p.laser && name(S, p.to) === "todo:1"), "a laser down to a todo item when Claude ticks it");
  const pn = node(S, "prompt:130"); assert.ok(pn && !JSON.stringify([pn.label, pn.what, pn.hist]).includes("refresh"), "the words are never shown");
  const i = S.layers.sets[3].nodes.indexOf(pn); assert.ok(S.talk.waves.filter((w) => w.from[1] === 3 && w.from[2] === i).length >= 2 && S.talk.packets.length === 0, "packets rise from the prompt's node, not from a random user node");
  assert.equal(node(S, "appr:141").state, "allowed"); assert.equal(node(S, "appr:151").state, "denied");
  assert.ok(!node(S, "f:.env").scar, "a refused tool is not a failure of the tool");
  assert.ok(S.talk.waves.every((w) => Array.isArray(w.rgb) && w.rgb.length === 3), "every wave has an rgb colour the drawing can use");
  assert.equal(node(S, "ask:160").state, "waiting");
  assert.match(node(S, "pr:acme/api#12").label, /^#12 Rotate tokens/); assert.equal(node(S, "pr:acme/api#12").state, "open");
  const S2 = run([pre(160, "AskUserQuestion", q, "q"), post(170, "AskUserQuestion", q, "q", {}), pre(180, "Bash", pr, "p"), post(181, "Bash", pr, "p", { stdout: "https://github.com/acme/api/pull/12" }), pre(200, "Bash", mg, "m"), post(201, "Bash", mg, "m", {})]);
  assert.equal(node(S2, "ask:160").state, "answered"); assert.equal(node(S2, "pr:acme/api#12").state, "merged"); assert.match(node(S2, "pr:acme/api#12").label, /merged/);
});
test("the you ring, screenshots, read -> edit and error -> fix lines are still as in PR #9", () => {
  const b = { command: "cargo build" };
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "r"), pre(105, "Bash", b, "b"), fail(106, "Bash", b, "b", "error"), pre(110, "Edit", { file_path: "/r/b.rs", old_string: "", new_string: "x" }, "e"),
    pre(120, "Bash", b, "b2"), post(121, "Bash", b, "b2", {}), pre(130, "mcp__playwright__browser_take_screenshot", { filename: "a.png" }, "s"), pre(140, "Read", { file_path: "/r/CLAUDE.md" }, "c")]);
  assert.ok(S.layers.traces.some((t) => t.kind === "read" && t.from === "f:a.rs" && t.to === "f:b.rs"));
  const fix = S.layers.traces.find((t) => t.kind === "fix"); assert.equal(fix.from, "sh:cargo"); assert.equal(fix.to, "f:b.rs"); assert.equal(fix.resolved, 121);
  assert.equal(S.layers.sets[2].nodes.map((n) => n.key).join(), "screenshot,intent:CLAUDE.md");
});

test("files: read/write colour, pairs used together, deletions, satellites stay, background processes", () => {
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "a"), pre(101, "Edit", { file_path: "/r/b.rs", old_string: "x", new_string: "y" }, "b"),
    pre(102, "Bash", { command: "sed -i s/a/b/ c.rs" }, "c"), pre(103, "Bash", { command: "rm b.rs" }, "d"), pre(104, "Bash", { command: "npm run dev", run_in_background: true }, "e"),
    post(105, "Bash", { command: "npm run dev", run_in_background: true }, "e", { backgroundTaskId: "bx1" }), pre(106, "KillShell", { shell_id: "bx1" }, "f")]);
  assert.equal(node(S, "f:a.rs").mode, "r"); assert.equal(node(S, "f:c.rs").mode, "w"); assert.ok(node(S, "f:b.rs").deleted != null);
  assert.ok(S.layers.pairs.size >= 2, "files met in one turn are paired");
  const bg = S.layers.sets[1].nodes.find((n) => n.key.startsWith("bg:")); assert.ok(bg && bg.bg.id === "bx1" && bg.bg.end != null, "stopped background process");
});

test("spires: successive prompt packets alternate between your spires", () => {
  const S = run([ev(100, "UserPromptSubmit", { prompt: Array(40).fill("word").join(" ") })]);
  const ps = S.talk.waves.filter((w) => w.to[0] === "c"); assert.ok(ps.length >= 6);
  const used = ps.map((w) => api.routeOf(w).find((r) => r[0] === "u")[1]);
  for (let i = 1; i < used.length; i++) assert.notEqual(used[i], used[i - 1]);
  assert.ok(new Set(used).size >= 3);
});

test("file layer: folder hubs light when a file inside is touched, nest, and link to their files", () => {
  const S = run([pre(100, "Read", { file_path: "/r/src/a/b/x.rs" }, "a"), pre(110, "Edit", { file_path: "/r/src/a/y.rs", old_string: "a", new_string: "b" }, "b")]);
  const hub = node(S, "d:src/a/b"), up = node(S, "d:src/a");
  assert.ok(hub && up && node(S, "d:src"), "a hub per folder, and its parents");
  assert.ok(hub.members.has("f:src/a/b/x.rs") && up.members.has("d:src/a/b") && up.members.has("f:src/a/y.rs"), "files and nested hubs link to their hub");
  assert.equal(up.count, 2); assert.equal(hub.mode, "r"); assert.equal(up.mode, "w", "the hub flashes the way its last file did");
  assert.ok(api.isFileNode("d:src") && api.isFileNode("pk:x") && api.isFileNode("u:a.com") && api.isFileNode("bo:dist") && !api.isFileNode("sh:ls"));
});
test("file layer: functions from an edit's old_string, a read's line range and a grep hit flash cyan or amber", () => {
  const S = run([pre(90, "Read", { file_path: "/r/b.js", offset: 10, limit: 20 }, "b"), pre(95, "Read", { file_path: "/r/c.js" }, "c"),
    pre(100, "Edit", { file_path: "/r/a.js", old_string: "function foo() {", new_string: "function foo(x) {" }, "a"),
    post(110, "Read", { file_path: "/r/b.js", offset: 10, limit: 20 }, "b", { file: { content: "  10\u2192function bar() {\n  11\u2192  return 1;\n  12\u2192}" } }),
    pre(120, "Grep", { pattern: "baz", output_mode: "content" }, "g"), post(121, "Grep", { pattern: "baz", output_mode: "content" }, "g", { filenames: ["/r/c.js"], content: "/r/c.js:4:const baz = (a) => a" })]);
  const foo = sat(S, "f:a.js|foo"), bar = sat(S, "f:b.js|bar"), baz = sat(S, "f:c.js|baz");
  assert.ok(foo && foo.kind === "fn" && foo.mode === "w", "edit");
  assert.ok(bar && bar.kind === "fn" && bar.mode === "r", "read range");
  assert.ok(baz && baz.kind === "fn" && baz.mode === "r", "grep hit");
});
classic("file layer: web pages sit on the outer edge, grouped by domain, with a real path back to Claude", () => {
  const S = run([pre(100, "WebFetch", { url: "https://docs.rs/serde/latest/serde/" }, "a"), pre(110, "Bash", { command: "curl -s https://docs.rs/tokio" }, "b"), pre(120, "Bash", { command: "curl https://example.com/x?y=1" }, "c")]);
  const a = node(S, "u:docs.rs/serde/latest/serde"), b = node(S, "u:docs.rs/tokio"), c = node(S, "u:example.com/x");
  assert.ok(a && b && c); assert.equal(a.mode, "r");
  const ang = (n) => Math.atan2(n.pos.z, n.pos.x), d = Math.abs(Math.atan2(Math.sin(ang(a) - ang(b)), Math.cos(ang(a) - ang(b))));
  assert.ok(Math.hypot(a.pos.x, a.pos.z) > .88 && d < .6, "same domain, same side of the edge");
  assert.ok(routes(S).some((r) => r.join() === "u:docs.rs/serde/latest/serde,web:docs.rs,C"), "page -> fetch tool -> Claude");
  assert.ok(routes(S).some((r) => r.join() === "u:docs.rs/tokio,sh:curl,C"));
});
classic("file layer: a build's output files hang on its command and fade", () => {
  assert.ok(api.isBuildCmd(api.parseSeg("npm run build")) && api.isBuildCmd(api.parseSeg("cargo build --release")) && !api.isBuildCmd(api.parseSeg("cargo test")) && !api.isBuildCmd(api.parseSeg("ls dist")));
  same(api.buildOutputs("vite build", "dist/index.html  0.4 kB\ndist/assets/app-1a2b.js  12 kB"), ["dist/index.html", "dist/assets/app-1a2b.js"]);
  same(api.buildOutputs("cargo build --release", "   Finished `release` profile in 3s"), ["target/release"]);
  same(api.buildOutputs("go build -o bin/app ./cmd", ""), ["bin/app"]);
  const c = { command: "npm run build" };
  const S = run([pre(100, "Bash", c, "a"), post(130, "Bash", c, "a", { stdout: "built\ndist/index.html 1kB" })]);
  const o = node(S, "bo:dist/index.html"); assert.ok(o && o.cmd === "sh:npm" && o.pos);
  assert.ok(routes(S).some((r) => r.join() === "C,sh:npm,bo:dist/index.html"));
  assert.ok(!node(S, "bo:dist/index.html") || !node(S, "f:dist/index.html"), "not a file node");
});
classic("folder hubs are parents: their files surround them and sit slightly below", () => {
  const S = run([pre(100, "Read", { file_path: "/r/src/a.rs" }, "a"), pre(101, "Read", { file_path: "/r/src/b.rs" }, "b")]);
  const hub = node(S, "d:src"), f = node(S, "f:src/a.rs"); assert.ok(hub && f.hubNode === hub && node(S, "f:src/b.rs").hubNode === hub);
  for (let i = 0; i < 80; i++) api.stepNodes(S, 100 + i);
  assert.ok(api.nodePos(S, 1, S.layers.sets[1].nodes.indexOf(f))[1] < api.nodePos(S, 1, S.layers.sets[1].nodes.indexOf(hub))[1], "below the hub");
});

test("no package nodes: imports make no node", () => {
  const S = run([pre(100, "Write", { file_path: "/r/a.ts", content: "import x from 'pkg'" }, "w")]);
  assert.equal(S.layers.sets[1].nodes.filter((n) => n.kind === "pk").length, 0);
});

test("satellites: at most 5 per node; the rest hang on chained overflow nodes", () => {
  const S = run([pre(100, "Bash", { command: "tool -a -b -c -d -e -f -g -h -i -j -k" }, "a")]);
  const slots = S.layers.sats.filter((x) => x.tool === "sh:tool").map((x) => x.slot); assert.equal(slots.length, 11);
  const groups = {}; for (const s of slots) groups[Math.floor(s / api.SAT_GROUP)] = (groups[Math.floor(s / api.SAT_GROUP)] || 0) + 1;
  assert.equal(groups[0], 5); assert.equal(groups[1], 5); assert.equal(groups[2], 1);
});

test("spires: reply packets leave through Claude spires and go straight into you", () => {
  const S = run([ev(100, "Typed", { words: 80, text: "x" })]);
  const ps = S.talk.waves.filter((w) => w.from[0] === "c" && w.to[0] === "y"); assert.ok(ps.length >= 6);
  const rts = ps.map((w) => api.routeOf(w)); assert.ok(rts.every((r) => r.map((x) => x[0]).join() === "c,p,y"));
  assert.ok(new Set(rts.map((r) => r[1][1])).size >= 2);
});

// ---------- security: the hash-based CSP lets the viewer's own script run, and nothing else ----------
import fs from "node:fs";
import crypto from "node:crypto";
import { cspFor, inlineScripts } from "../src/csp.mjs";
const VIEWER = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8");
test("CSP: script-src lists the sha256 of the viewer's one inline script and no 'unsafe-inline'", async () => {
  const scripts = inlineScripts(VIEWER); assert.equal(scripts.length, 1, "one inline script");
  const csp = await cspFor(VIEWER), want = crypto.createHash("sha256").update(scripts[0], "utf8").digest("base64");
  const src = csp.split(";").map((x) => x.trim()).find((x) => x.startsWith("script-src"));
  assert.equal(src, `script-src 'sha256-${want}'`); assert.ok(!/unsafe-inline/.test(src)); assert.ok(/connect-src 'self'/.test(csp)); assert.ok(/frame-ancestors 'none'/.test(csp));
  // the browser hashes the text between the tags exactly: the same text the harness runs
  assert.equal(scripts[0], VIEWER.match(/<script>([\s\S]*)<\/script>/)[1]);
});
test("CSP: no inline event handlers or javascript: URLs, which a hash-based policy would block", () => {
  const markup = VIEWER.replace(/<script>[\s\S]*<\/script>/, "");
  assert.ok(!/\son[a-z]+\s*=/i.test(markup), "no onclick= etc. in the markup"); assert.ok(!/javascript:/i.test(VIEWER));
  const code = inlineScripts(VIEWER)[0]; assert.ok(!/\son(click|load|error|input)=["'`]/i.test(code), "the script builds no inline handlers either");
});
test("CSP: the worker and the dev relay both serve it", () => {
  const w = fs.readFileSync(new URL("../src/worker.js", import.meta.url), "utf8"), d = fs.readFileSync(new URL("../dev-relay.mjs", import.meta.url), "utf8");
  assert.ok(/cspFor\(viewer\)/.test(w) && !/script-src 'unsafe-inline'/.test(w)); assert.ok(/cspFor\(html\)/.test(d));
});

// ---------- polish: idle animation and bloom stay cheap ----------
test("idle bob: one value per node per frame, the same as before (cached, not re-hashed)", () => {
  api.setCurT(12.5); const a = api.idleBob("f:src/a.rs"), b = api.idleBob("f:src/a.rs"); assert.equal(a, b); assert.ok(Math.abs(a) <= .011);
  api.setCurT(13.7); assert.notEqual(api.idleBob("f:src/a.rs"), a, "it moves with the frame time");
  const tw = api.idleTw("sh:git", 40); assert.ok(tw >= 0 && tw <= .2);
});
test("bloom: only the brightest BLOOM_MAX requests of a frame are drawn (fewer on iPhone)", () => {
  assert.ok(P.api.BLOOM_MAX < api.BLOOM_MAX);
  const reqs = Array.from({ length: 500 }, (_, i) => [[0, 0], [1, 1, 1], 4, i / 500]), got = api.bloomPick(reqs);
  assert.equal(got.length, api.BLOOM_MAX); assert.equal(got[0][3], 499 / 500); assert.equal(api.bloomPick(reqs.slice(0, 3)).length, 3);
});
test("satellite groups: files and folders hold 10 per node, tools 5", () => { assert.equal(api.satGroup("f:a.rs"), 10); assert.equal(api.satGroup("d:src"), 10); assert.equal(api.satGroup("sh:git"), 5); });

// ---------- turn timeline ----------
const prompt = (ts, text = "do it") => ev(ts, "UserPromptSubmit", { prompt: text });
test("timeline: one tick per tool call of the latest turn, coloured by tool, red for failures, gaps for thinking and waiting", () => {
  const S = run([prompt(100, "old turn"), pre(101, "Read", { file_path: "/r/x.rs" }, "o"), ev(102, "Stop"),
    prompt(200), pre(210, "Read", { file_path: "/r/a.rs" }, "a"), post(212, "Read", { file_path: "/r/a.rs" }, "a"),
    ev(215, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b" }), pre(230, "Bash", { command: "cargo test" }, "b"), fail(240, "Bash", { command: "cargo test" }, "b", "boom"),
    pre(250, "Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, "c"), post(251, "Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, "c"), ev(260, "Stop")]);
  const tl = api.timeline(S, 999);
  assert.equal(tl.t0, 200); assert.equal(tl.t1, 260); assert.ok(tl.done); assert.equal(tl.ticks.length, 3, "only this turn's calls");
  same(tl.ticks.map((k) => k.kind), ["read", "fail", "file"]); assert.equal(tl.fails, 1);
  assert.ok(Math.abs(tl.ticks[0].x0 - 10 / 60) < 1e-9 && Math.abs(tl.ticks[0].x1 - 12 / 60) < 1e-9);
  const kinds = tl.gaps.map((g) => g.kind); assert.equal(kinds[0], "think"); assert.ok(kinds.includes("wait"), "the permission prompt is a wait");
  const w = tl.gaps.find((g) => g.kind === "wait"); assert.ok(Math.abs(w.x0 - 15 / 60) < 1e-9 && Math.abs(w.x1 - 30 / 60) < 1e-9, "the wait runs from the prompt to the call");
});
test("timeline: a running turn ends at now, and a call still running reaches it", () => {
  const S = run([prompt(100), pre(110, "Bash", { command: "sleep 99" }, "a")]); const tl = api.timeline(S, 130);
  assert.equal(tl.t1, 130); assert.ok(!tl.done); assert.ok(tl.ticks[0].running); assert.equal(tl.ticks[0].x1, 1);
  assert.equal(api.timeline(run([]), 10), null);
});
test("timeline: tapping a tick jumps the replay slider to it (clamped to the last hour)", () => {
  const j = api.replayFor(1000 - 900, 1000); assert.equal(j.lag, 900); assert.equal(j.v, 750); assert.ok(!j.clamped);
  const old = api.replayFor(0, 10000); assert.equal(old.lag, 3600); assert.equal(old.v, 0); assert.ok(old.clamped);
  assert.equal(api.replayFor(999.5, 1000).lag, 2, "never closer to live than the slider allows");
  same(["Read", "Edit", "Bash", "Grep", "WebFetch", "Agent", "mcp__x__y", "TodoWrite"].map(api.tickKind), ["read", "file", "sh", "find", "web", "agent", "mcp", "other"]);
});

// ---------- report card ----------
const use = (ts, extra = {}) => [ts, { hook_event_name: "Usage", model: "claude-sonnet-5-5", message_id: "m" + ts, input: 1000, output: 1000, ...extra }];
test("report: duration, tokens, dollars, files changed, tests, failures, longest thinking and subagents once the turn stops", () => {
  const S = run([prompt(100), use(101), pre(130, "Edit", { file_path: "/r/a.rs", old_string: "x", new_string: "y\nz" }, "e"), post(131, "Edit", {}, "e"),
    pre(140, "Bash", { command: "cargo test" }, "t"), post(150, "Bash", { command: "cargo test" }, "t", { stdout: "test result: ok. 7 passed; 0 failed" }),
    pre(151, "Bash", { command: "nope" }, "f"), fail(152, "Bash", { command: "nope" }, "f", "not found"),
    [153, { hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { description: "look", subagent_type: "Explore" }, tool_use_id: "ag" }], [154, { hook_event_name: "SubagentStart", agent_id: "x1", agent_type: "Explore" }],
    [160, { hook_event_name: "SubagentStop", agent_id: "x1", agent_type: "Explore" }], post(161, "Agent", {}, "ag"), ev(170, "Stop")]);
  const running = api.reportOf(run([prompt(100), pre(101, "Read", { file_path: "/r/a" }, "a")]), 200); assert.equal(running.state, "running");
  const r = api.reportOf(S, 999);
  assert.equal(r.state, "stopped"); assert.equal(r.secs, 70); assert.equal(r.tokens, 2000); assert.ok(r.usd > 0);
  assert.equal(r.files, 1); assert.equal(r.plus, 2); assert.equal(r.minus, 1); assert.equal(r.testRuns, 1); assert.equal(r.passed, 7); assert.equal(r.failures, 1);
  assert.equal(r.longestThink.secs, 30, "prompt at 100 to the first call at 130"); assert.equal(r.subagents, 1);
  assert.equal(api.reportOf(run([prompt(100), ev(150, "SessionEnd")]), 999).state, "ended");
});

// ---------- stall detector ----------
test("stall: a faint tag only when a running turn has had no event for 90 s, and not while it waits on you", () => {
  assert.equal(api.STALL_SECS, 90);
  const S = run([prompt(100), pre(110, "Bash", { command: "make" }, "a")]);
  assert.equal(api.stallOf(S, 150), null); const st = api.stallOf(S, 205); assert.ok(st && st.secs === 95 && st.tool === "Bash");
  assert.equal(api.stallOf(run([prompt(100), ev(110, "Stop")]), 500), null, "a finished turn is not stalled");
  assert.equal(api.stallOf(run([prompt(100), ev(110, "PermissionRequest", { tool_name: "Bash" })]), 500), null, "waiting on you is not a stall");
  assert.equal(api.stallOf(run([prompt(100), ev(110, "SessionEnd")]), 500), null);
});

// ---------- tool latency ----------
test("latency: the 5 slowest calls, the average per tool, and calls over 30 s flagged (running ones too)", () => {
  assert.equal(api.SLOW_SECS, 30);
  const pairs = [prompt(1)]; let t = 10;
  for (const [tool, secs] of [["Read", 1], ["Read", 3], ["Bash", 45], ["Bash", 5], ["Grep", 2], ["Bash", 31], ["Read", 2]]) { const id = "x" + t; pairs.push(pre(t, tool, { command: "c", file_path: "/r/f", pattern: "p" }, id), post(t + secs, tool, {}, id)); t += 100; }
  pairs.push(pre(t, "WebFetch", { url: "https://a.b" }, "run"));
  const L = api.latencyOf(run(pairs), t + 40);
  same(L.slowest.map((c) => c.secs), [45, 31, 5, 3, 2]); assert.equal(L.over, 2);
  const bash = L.perTool.find((x) => x.tool === "Bash"); assert.equal(bash.n, 3); assert.ok(Math.abs(bash.avg - 27) < 1e-9); assert.equal(bash.max, 45);
  assert.equal(L.perTool[0].tool, "Bash", "slowest average first"); assert.equal(L.running.length, 1); assert.equal(L.running[0].tool, "WebFetch");
});

// ---------- cost by tool and subagent (an estimate) ----------
test("cost by tool: a model call's cost is split over the tool calls it asked for; one that asked for none is reply / thinking", () => {
  const S = run([prompt(1), use(10), pre(11, "Read", { file_path: "/r/a" }, "a"), pre(11, "Grep", { pattern: "x" }, "b"), post(12, "Read", {}, "a"), post(12, "Grep", {}, "b"),
    use(20), pre(21, "Bash", { command: "ls" }, "c"), post(22, "Bash", {}, "c"), use(30), ev(31, "Stop"),
    [40, { hook_event_name: "Usage", agent_id: "s1", agent_type: "Explore", model: "claude-sonnet-5-5", message_id: "sx", input: 1000, output: 1000 }], [41, { hook_event_name: "PreToolUse", agent_id: "s1", agent_type: "Explore", tool_name: "Glob", tool_input: { pattern: "*" }, tool_use_id: "g" }]]);
  const c = api.costSplit(S), one = S.usage.get("main").cost / 3, by = (n) => c.tools.find((x) => x.name === n);
  assert.ok(Math.abs(by("Read").usd - one / 2) < 1e-12 && Math.abs(by("Grep").usd - one / 2) < 1e-12); assert.ok(Math.abs(by("Bash").usd - one) < 1e-12);
  assert.ok(Math.abs(by("reply / thinking").usd - one) < 1e-12); assert.equal(by("reply / thinking").calls, 0); assert.ok(by("Glob"), "a subagent's tool calls count too");
  same(c.agents.map((a) => a.label), ["main", "Explore"]); assert.ok(Math.abs(c.total - S.usage.get("main").cost - S.usage.get("s1").cost) < 1e-12);
  assert.ok(Math.abs(c.tools.reduce((x, t) => x + t.usd, 0) - c.total) < 1e-12, "every dollar is attributed once");
});

// ---------- attention alerts ----------
test("attention: waiting on you, a limit hit and 3 failures in a row (each with a key, so a notification fires once)", () => {
  const nowReal = Date.now() / 1000;
  same(api.attentionOf(run([prompt(1)]), nowReal).map((a) => a.kind), []);
  const w = api.attentionOf(run([prompt(1), ev(5, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b" })]), nowReal); same(w.map((a) => a.kind), ["wait"]); assert.equal(w[0].key, "wait:5");
  assert.equal(api.attentionOf(run([prompt(1), ev(5, "PermissionRequest", { tool_name: "Bash", tool_use_id: "b" }), pre(9, "Bash", { command: "x" }, "b")]), nowReal).length, 0, "answered: gone");
  const lim = api.attentionOf(run([prompt(1), [nowReal - 60, { hook_event_name: "Limit", reset: nowReal + 3600 }]]), nowReal); same(lim.map((a) => a.kind), ["limit"]);
  const f = [prompt(1)]; for (let i = 0; i < 3; i++) f.push(pre(10 + i, "Bash", { command: "x" + i }, "f" + i), fail(10.5 + i, "Bash", { command: "x" + i }, "f" + i, "no"));
  same(api.attentionOf(run(f), nowReal).map((a) => a.kind), ["fails"]);
  f.push(pre(20, "Bash", { command: "ok" }, "ok"), post(21, "Bash", { command: "ok" }, "ok")); assert.equal(api.attentionOf(run(f), nowReal).length, 0, "a success ends the streak");
});

// ---------- search ----------
test("search: ticker rows, messages and nodes that match (case ignored), and matches are marked safely", () => {
  const S = run([prompt(1, "Fix the LOGIN bug"), pre(2, "Read", { file_path: "/r/src/login.rs" }, "a"), pre(3, "Bash", { command: "cargo build" }, "b"), [4, { hook_event_name: "Typed", text: "The login works now", words: 4 }]]);
  const h = api.searchHits(S, "Login");
  assert.equal(h.msgs.length, 2); assert.ok(h.ticker.length >= 2); assert.ok(h.nodes.has("f:src/login.rs")); assert.ok(!h.nodes.has("sh:cargo"));
  assert.equal(api.searchHits(S, "l"), null, "one letter is too short");
  assert.equal(api.markQ("a <b>Login</b> login", "login"), "a &lt;b&gt;<mark>Login</mark>&lt;/b&gt; <mark>login</mark>");
  assert.equal(api.markQ("<x>", ""), "&lt;x&gt;");
});

// ---------- export ----------
test("export: the markdown summary carries the report, the files, the slowest calls and the cost estimate", () => {
  const S = run([prompt(100, "Add OAuth"), use(101), pre(110, "Edit", { file_path: "/r/src/a.rs", old_string: "x", new_string: "y" }, "e"), post(111, "Edit", {}, "e"),
    pre(112, "Bash", { command: "cargo test" }, "t"), post(150, "Bash", { command: "cargo test" }, "t", { stdout: "test result: ok. 3 passed; 0 failed" }), ev(160, "Stop")]);
  const md = api.summaryMd(S, "session-abcdef12", 999);
  assert.ok(md.startsWith("# claude-brain session abcdef12")); assert.ok(md.includes("**Goal:** Add OAuth")); assert.ok(md.includes("`src/a.rs` +1 −1"));
  assert.ok(md.includes("38.0 s · Bash · cargo test")); assert.ok(md.includes("## Cost by tool (estimate)")); assert.ok(/\*\*Tests:\*\* 1\/1 runs green, 3 passed/.test(md)); assert.ok(md.includes("**State:** stopped"));
});

// ---------- file history drawer ----------
test("file history: every action on a file node, newest last, capped at 200 per node (the card keeps its last 5)", () => {
  const pairs = [prompt(1)]; for (let i = 0; i < 230; i++) pairs.push(pre(10 + i, i % 2 ? "Read" : "Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, "h" + i));
  pairs.push(pre(300, "Grep", { pattern: "fn a" }, "g"), post(301, "Grep", { pattern: "fn a" }, "g", { filenames: ["/r/a.rs"] }));
  pairs.push([302, { hook_event_name: "PreToolUse", agent_id: "s9", agent_type: "Plan", tool_name: "Read", tool_input: { file_path: "/r/a.rs" }, tool_use_id: "z" }]);
  const S = run(pairs), n = node(S, "f:a.rs");
  assert.equal(api.FILE_LOG_MAX, 200); assert.equal(n.log.length, 200); assert.equal(n.hist.length, 5);
  assert.ok(n.log.some((r) => /^grep hit/.test(r[1])), "a grep hit is in it"); const last = n.log[n.log.length - 1]; assert.equal(last[2], "s9", "each row names its agent");
  assert.equal(node(S, "sh:cargo"), undefined); assert.equal(node(run([pre(1, "Bash", { command: "ls -l" }, "a")]), "sh:ls").log, undefined, "only files keep a drawer");
  const F = run([pre(1, "Edit", { file_path: "/r/b.rs", old_string: "a", new_string: "b" }, "a"), fail(2, "Edit", { file_path: "/r/b.rs", old_string: "a", new_string: "b" }, "a", "old_string not found")]);
  assert.ok(node(F, "f:b.rs").log.some((r) => /^✗ Edit: old_string not found/.test(r[1])), "a failure on the file is in it");
});

test("CSP: a viewer deployed with Windows line endings (CRLF) still gets the hash the browser computes", async () => {
  const crlf = VIEWER.replace(/\r?\n/g, "\r\n"), lf = VIEWER.replace(/\r\n?/g, "\n");
  assert.equal(await cspFor(crlf), await cspFor(lf), "the browser hashes the script after turning CRLF into LF");
  const want = crypto.createHash("sha256").update(lf.match(/<script>([\s\S]*)<\/script>/)[1], "utf8").digest("base64");
  assert.ok((await cspFor(crlf)).includes(`'sha256-${want}'`));
  assert.equal(await cspFor(VIEWER.replace(/\r?\n/g, "\r")), await cspFor(lf), "a lone CR counts as a newline too");
});

// ultracode: a coordinator fans out to a swarm of parallel subagents
const swarm = (n, prompt, extra = []) => { const out = [ev(100, "UserPromptSubmit", { prompt }), ...extra];
  for (let i = 0; i < n; i++) out.push(pre(101 + i * .1, "Agent", { subagent_type: "general-purpose", description: "job " + i }, "sp" + i), [101.05 + i * .1, { hook_event_name: "SubagentStart", agent_id: "w" + i, agent_type: "general-purpose" }]);
  return out; };
test("ultracode: a prompt that says ultracode sends each subagent start through the coordinator; others go straight as before", () => {
  const U = run(swarm(3, "ultracode: migrate every route")), N = run(swarm(3, "migrate every route"));
  assert.equal(U.ultra, true); assert.equal(N.ultra, false);
  same(routes(U).filter((r) => r.some((x) => x && x.startsWith("S:"))), [["C", "O", "S:w0"], ["C", "O", "S:w1"], ["C", "O", "S:w2"]]);
  same(routes(N).filter((r) => r.some((x) => x && x.startsWith("S:"))), [["C", "S:w0"], ["C", "S:w1"], ["C", "S:w2"]]);
});
test("ultracode: /effort ultracode turns it on for the session; the next plain prompt keeps it, a new effort level ends it", () => {
  const a = run([ev(90, "Effort", { effort: "ultracode" }), ev(100, "UserPromptSubmit", { prompt: "tidy up" })]);
  assert.equal(a.ultra, true); assert.equal(a.ultraAt, 90);
  const b = run([ev(90, "Effort", { effort: "ultracode" }), ev(95, "Effort", { effort: "high" })]);
  assert.equal(b.ultra, false);
  const c = run([ev(90, "UserPromptSubmit", { prompt: "ultracode this" }), ev(100, "UserPromptSubmit", { prompt: "now just the docs" })]);
  assert.equal(c.ultra, false);
});
test("ultracode: sixteen subagents at once each get their own place on the hexagon (a third ring), none hidden", () => {
  const S = run(swarm(16, "ultracode: add tests everywhere")), subPos = D.get("subPos");
  assert.equal(S.layers.subs.length, 16);
  const pts = S.layers.subs.map((_, k) => subPos(k).map((x) => x.toFixed(3)).join());
  assert.equal(new Set(pts).size, 16);
  // the first twelve sit exactly where they did before
  same(subPos(0).map((x) => +x.toFixed(3)), [0, .7, -.36]); same(subPos(6).map((x) => +x.toFixed(3)), [.31, .7, -.537]);
});
test("ultracode: a subagent's tool call stamps when it last acted (the swarm lights by it)", () => {
  const S = run([...swarm(2, "ultracode go"), [110, { hook_event_name: "PreToolUse", agent_id: "w1", agent_type: "general-purpose", tool_name: "Read", tool_input: { file_path: "/r/a.rs" }, tool_use_id: "r1" }]]);
  assert.equal(S.agents.get("w1").lastAt, 110); assert.equal(S.agents.get("w0").lastAt, undefined);
});

// ---------- the zoned look: zones, places, subagents' own paths, zoom, layer colours ----------
const G = Object.fromEntries(["ZONES", "ZONE_IX", "ZONE_DWELL", "ZONE_MIN", "zoneOfCmd", "zoneOfCall", "zoneOfUse", "zoneUse", "hubZone", "agentState", "agentNo", "delegation", "zoomPt", "zoomAt", "zoomClamp", "hitAt", "LAYER_COL", "layerColOf", "refCol", "webIndex", "stepAny", "isFileNode", "netId", "netState", "webRoute", "dirKeyOf"].map((k) => [k, D.get(k)]));
const TAU = 2 * Math.PI, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), sub = (id, p) => [p[0], { ...p[1], agent_id: id, agent_type: "Explore" }];
const place = (S, t = 200) => { for (let i = 0; i < 3; i++) G.stepAny(S, t + i); return S; };
test("zones: each kind of command and call has one zone", () => {
  for (const [cmd, z] of [["cargo test --release", "test"], ["npm test", "test"], ["node --test test/a.test.mjs", "test"], ["pytest -q", "test"], ["cargo build", "run"], ["npm run build", "run"], ["node server.js", "run"], ["git status -s", "git"], ["gh pr create", "git"],
    ["curl https://x.io/a", "web"], ["cat src/a.rs", "explore"], ["rg -n foo src", "explore"], ["ls 2>&1", "explore"], ["ls 2>/dev/null", "explore"], ["sed -i s/a/b/ x.rs", "edit"], ["sed -n 1,5p x.rs", "explore"], ["echo hi > a.txt", "edit"], ["rm old.rs", "edit"], ["cd /r && cargo build && ls", "run"], ["cd /r", "explore"], ["", "explore"]]) assert.equal(G.zoneOfCmd(cmd), z, cmd);
  for (const [tool, input, z] of [["Read", { file_path: "/r/a.rs" }, "explore"], ["Edit", { file_path: "/r/a.rs" }, "edit"], ["Edit", { file_path: "/r/tests/a.rs" }, "test"], ["Grep", { pattern: "x" }, "explore"], ["WebSearch", { query: "x" }, "web"], ["Skill", { skill: "x" }, "connect"], ["mcp__linear__list_issues", {}, "connect"], ["mcp__github__get_pr", {}, "git"], ["mcp__playwright__click", {}, "web"], ["TodoWrite", {}, null], ["Agent", {}, null], ["Bash", {}, "explore"]]) assert.equal(G.zoneOfCall(tool, input), z, tool);
  assert.doesNotThrow(() => { G.zoneOfCall(undefined, null); G.zoneOfCmd(null); G.zoneOfUse("", undefined); });
});
test("zones: a file read and edited in turn does not flip, and never moves twice within the dwell", () => {
  const n = {}; let moves = 0, was = null; for (let i = 0; i < 60; i++) { G.zoneUse(n, i % 2 ? ["edit", 3] : ["explore", 1], 100 + i); if (was && n.zone !== was) moves++; was = n.zone; }
  assert.equal(n.zone, "edit"); assert.equal(moves, 1);
  const m = {}; const at = []; for (let i = 0; i < 200; i++) { const b = m.zone; G.zoneUse(m, [Math.floor(i / 5) % 2 ? "run" : "explore", 1], 100 + i); if (b && b !== m.zone) at.push(100 + i); } for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= G.ZONE_DWELL);
  assert.equal(G.hubZone({ explore: 3, edit: 4 }, "explore"), "explore"); assert.equal(G.hubZone({ explore: 3, edit: 5 }, "explore"), "edit"); assert.equal(G.hubZone({}, null), null);
});
test("commands: loops, brackets and shell words are not commands; what they run is", () => {
  const progs = (c) => api.shSplit(c).map((x) => api.parseSeg(x)?.prog).filter(Boolean);
  same(progs("for f in a b; do cat $f; done"), ["cat"]); same(progs("(cd /x && npm test)"), ["cd", "npm"]); same(progs("if [ -f a ]; then rm a; fi"), ["rm"]); same(progs("{ ls; }"), ["ls"]); same(progs("while true; do sleep 1; done"), ["sleep"]); same(progs("A=1 ./run.sh"), ["run.sh"]);
});
const busyDay = (n = 40) => { const e = []; for (let i = 0; i < n; i++) { const t = 100 + i * .5; e.push(pre(t, "Read", { file_path: `/r/src/m${i % 4}/f${i}.rs` }), pre(t + .1, "Bash", { command: ["cargo build", "git log", "rg foo", "cargo test"][i % 4] }, "b" + i), pre(t + .2, "Edit", { file_path: `/r/lib/g${i % 9}.rs`, old_string: "a", new_string: "b" }, "e" + i)); } return e; };
// ---------- the network ----------
const netDraw = (S, t, o = {}, W = 1000, H = 700) => { D.ctx.__S = S; D.get(`drawAny(__S, { x: 0, y: 0, w: ${W}, h: ${H} }, { compact: ${!!o.compact}, lit: 1, t: ${t} })`); return S.phys[o.compact ? "mini" : "net"]; };
test("network: a layer shows only what fits, in columns and in the view, with nothing on top of anything else", () => {
  const S = place(run(busyDay(400)), 310); for (const [W, H] of [[1000, 700], [390, 420]]) { S.phys = {}; place(S, 310); const N = netDraw(S, 310, {}, W, H), rows = [...N.at].filter(([, q]) => q.ta).map(([k, q]) => [k, q.tx, q.ty]);
    const files = rows.filter(([k]) => k.startsWith("f:")); assert.ok(files.length >= 5 && files.length <= 26, files.length + " files"); assert.equal(files.length + N.hidF, S.layers.sets[1].nodes.filter((n) => G.isFileNode(n.key) && n.kind !== "d").length, "the rest is counted");
    assert.equal(new Set(files.map((q) => q[1])).size, 1); for (const [k, x, y] of rows) assert.ok(x > 0 && x < 1 && y > 0 && y < 1, k);
    for (let i = 0; i < rows.length; i++) for (let j = 0; j < i; j++) assert.ok(Math.abs(rows[i][1] - rows[j][1]) > .01 || Math.abs(rows[i][2] - rows[j][2]) * H > 8, rows[i][0] + " on " + rows[j][0]); }
});
test("network: what was just used always has its place, however little it was used before", () => {
  const e = busyDay(400); for (let i = 0; i < 300; i++) e.push(pre(300 + i * .1, "Bash", { command: "cat /r/src/m0/f0.rs" }, "c" + i)); e.push(pre(332, "Bash", { command: "rarely --once" }, "z1"), pre(332.5, "Read", { file_path: "/r/new/place/only.rs" }, "z2"));
  const S = place(run(e), 333), N = netDraw(S, 333); assert.ok(N.on.has("sh:rarely")); assert.ok([...N.on].some((k) => /only\.rs$/.test(k)));
  const shown = [...N.on].find((k) => /only\.rs$/.test(k)); assert.ok(N.syn.some((q) => q.b === shown), "tied to its folder"); assert.ok(N.syn.some((q) => q.a === "@c" && q.b === "sh:rarely"));
});
test("network: a new file does not shuffle those already there, and picking a folder brings out its files", () => {
  const e = busyDay(), sess = session(e, "stay"), S = place(api.build(sess)), N = netDraw(S, 125), order = (N) => [...N.at].filter(([k, q]) => q.ta && k.startsWith("f:")).sort((a, b) => a[1].ty - b[1].ty).map((q) => q[0]), a = order(N);
  sess.events.push(...session([pre(130, "Read", { file_path: "/r/src/m1/new.rs" }, "z")], "tmp").events); const b = order(netDraw(place(api.build(sess), 131), 131)), left = b.filter((k) => a.includes(k)); same(left, a.filter((k) => b.includes(k))); assert.ok(b.some((k) => k.endsWith("new.rs")));
  const S3 = place(run(busyDay(400)), 310), d = S3.layers.sets[1].nodes.find((n) => n.kind === "d"); D.get(`selNode = { l: 1, key: ${JSON.stringify(d.key)} }`); try { const M = netDraw(S3, 310), own = S3.layers.sets[1].nodes.filter((n) => G.isFileNode(n.key) && n.kind !== "d" && G.dirKeyOf(n) === d.key); assert.ok(own.filter((n) => M.on.has(n.key)).length >= Math.min(own.length, 8)); } finally { D.get("selNode = null"); }
});
test("network: every resting synapse is something that happened, and ends at neurons that are drawn", () => {
  const S = place(run(busyDay(60))), N = netDraw(S, 200), X = G.webIndex(S); assert.ok(N.syn.length > 10);
  for (const q of N.syn) { assert.ok(N.at.has(q.a) || q.a.startsWith("@s:"), q.a); assert.ok(N.at.has(q.b), q.b); assert.ok(q.n > 0); const tool = (k) => X.by.has(k) && !G.isFileNode(k); if (q.a === "@c" && tool(q.b)) assert.ok(S.calls.some((c) => c.ag === "main" && c.keys.some((k) => k[1] === q.b)), q.b); }
  // zooming in makes room for more
  const S4 = place(run(busyDay(400)), 310), few = netDraw(S4, 310).on.size; D.get("view = { z: 4, x: 0, y: 0 }"); try { assert.ok(netDraw(S4, 310).on.size > few * 1.5); } finally { D.get("view = { z: 1, x: 0, y: 0 }"); }
  assert.ok(netDraw(S4, 310, { compact: true }, 200, 120).on.size > 5);
});
test("subagents act directly: Claude only starts one and gets its answer; its calls never pass Claude, a spire or the coordinator", () => {
  const A = "a1", evs = (ultra) => [ev(90, "UserPromptSubmit", { prompt: (ultra ? "ultracode: " : "") + "go" }), pre(99, "Agent", { subagent_type: "Explore", description: "Look" }, "s"), ev(100, "SubagentStart", { agent_id: A, agent_type: "Explore" }), sub(A, pre(101, "Read", { file_path: "/r/src/a.rs" }, "r")), sub(A, pre(103, "Bash", { command: "rg -n foo src/a.rs" }, "c")), sub(A, post(104, "Bash", { command: "rg -n foo src/a.rs" }, "c", { stdout: "src/a.rs:1:foo" })), sub(A, pre(105, "Edit", { file_path: "/r/src/a.rs", old_string: "a", new_string: "b" }, "e")), ev(110, "SubagentStop", { agent_id: A, agent_type: "Explore", last_assistant_message: "Done" })];
  for (const ultra of [false, true]) {
    const S = run(evs(ultra)), mine = S.layers.pulses.filter((p) => [p.from, ...p.via, p.to].some((r) => r[0] === "s")), names = mine.map((p) => [p.from, ...p.via, p.to].map((r) => name(S, r)));
    const work = names.filter((r) => r.some((k) => /^(sh|f|find|sat)/.test(k))); assert.ok(work.length >= 4); for (const r of work) assert.ok(!r.includes("C") && !r.includes("O") && [r[0], r[r.length - 1]].includes("S:" + A), r.join());
    const talk = names.filter((r) => r.includes("C")); same(talk.map((r) => r.join(">")), [ultra ? "C>O>S:a1" : "C>S:a1", "S:a1>C"]);
    for (const p of mine) if (![p.from, p.to].some((r) => r[0] === "c")) assert.ok(!D.get("routeOf")(p).some((r) => r[0] === "p" || r[0] === "c"), "no spire is added");
  }
});
test("subagents: a tag says what each is doing, for how long, and carries the number the Claude scene uses", () => {
  const e = [ev(90, "UserPromptSubmit", { prompt: "go" }), pre(98, "Agent", { subagent_type: "Explore", description: "Look around" }, "s1"), ev(99, "SubagentStart", { agent_id: "a1", agent_type: "Explore" }), pre(100, "Agent", { subagent_type: "Plan", description: "Plan it" }, "s2"), ev(101, "SubagentStart", { agent_id: "a2", agent_type: "Plan" }), sub("a1", pre(102, "Read", { file_path: "/r/src/model.rs" }, "r")), sub("a2", pre(103, "Bash", { command: "cd /r && cargo test" }, "t"))];
  let S = run(e), q = G.agentState(S, "a1", 106); assert.equal(q.state, "working"); assert.equal(q.text, "reading model.rs"); assert.equal(q.secs, 4); same(q.call.keys.map((k) => k[1]), ["f:src/model.rs"]); assert.equal(G.agentState(S, "a2", 110).text, "cargo test"); assert.equal(G.agentState(S, "main", 110).text, "waiting for 2 subagents");
  const d = G.delegation(S, 110); for (const id of ["a1", "a2"]) { assert.equal(G.agentNo(S, id), d.at.get(id).no); assert.equal(G.agentState(S, id, 110).n, d.at.get(id).no); }
  e.push(sub("a1", post(107, "Read", { file_path: "/r/src/model.rs" }, "r"))); S = run(e); assert.equal(G.agentState(S, "a1", 120).state, "thinking"); assert.equal(G.agentState(S, "a1", 120).secs, 13);
  e.push(ev(121, "SubagentStop", { agent_id: "a1", last_assistant_message: "ok" })); S = run(e); q = G.agentState(S, "a1", 125); assert.equal(q.state, "done"); assert.equal(q.text, "done · 1 call"); assert.equal(q.ago, 4);
});
test("zoom: the point under the fingers stays, the graph cannot be lost, and a tap finds the node drawn there at every zoom", () => {
  const C = [500, 350], H = [260, 312]; let v = { z: 1, x: 0, y: 0 }; const w = G.zoomAt(v, ...C, 560, 300, 2, ...H), q = [C[0] + (560 - C[0]), C[1] + (300 - C[1])]; same(G.zoomPt(w, ...C, ...q).map(Math.round), [560, 300]);
  for (const z of [.01, 1, 50]) { const c = G.zoomClamp({ z, x: 1e6, y: -1e6 }, ...H); assert.ok(c.z >= .7 && c.z <= 9 && Math.abs(c.x) <= H[0] * c.z && Math.abs(c.y) <= H[1] * c.z); }
  const S = place(run(busyDay(20))), t = 200; D.ctx.__S = S; let tried = 0;
  for (const z of [.7, 1, 2.5, 6]) { D.get(`(view = { z: ${z}, x: 30, y: -20 }, drawAny(__S, { x: 0, y: 0, w: 1000, h: 700 }, { compact: false, lit: 1, t: ${t} }))`); const hits = D.get("nodeHits"); assert.ok(hits.length > 0, z + " " + hits.length);
    for (const h of hits) { if (!h[3] || h[0] < 0 || h[0] > 1000 || h[1] < 0 || h[1] > 700) continue; const g = G.hitAt(hits, h[0], h[1], 16); assert.ok(Math.hypot(g[0] - h[0], g[1] - h[1]) < 1e-6); tried++; } } D.get("view = { z: 1, x: 0, y: 0 }"); assert.ok(tried > 40, tried);
});
test("colours: one per layer, for every node in every state, and signals wear the colour of the layer they leave", () => {
  const e = [...busyDay(12), ...[["TodoWrite", { todos: [{ content: "a", status: "in_progress" }] }], ["WebFetch", { url: "https://x.io/a" }], ["Skill", { skill: "x" }], ["mcp__linear__list", {}]].map(([t, i], k) => pre(130 + k, t, i)), fail(140, "Bash", { command: "cargo test" }, "f1", "boom"), pre(141, "Bash", { command: "rm src/m0/f0.rs" }, "d"), post(142, "Bash", { command: "rm src/m0/f0.rs" }, "d"), ev(143, "PermissionRequest", { tool_name: "Bash" })];
  const S = place(run(e)), L = G.LAYER_COL; same(Object.keys(L), ["claude", "tools", "files", "you"]); assert.equal(new Set(Object.values(L).map(String)).size, 4);
  for (const l of [1, 2, 3]) for (const n of S.layers.sets[l].nodes) assert.equal(G.layerColOf(l, n.key), l > 1 ? L.you : G.isFileNode(n.key) ? L.files : L.tools, n.key);
  for (const r of [["c"], ["o"], ["s", "a1"], ["p", 2]]) assert.equal(G.refCol(r, S), L.claude); for (const r of [["y"], ["u", 3]]) assert.equal(G.refCol(r, S), L.you);
  // what is really painted: every sprite of a node is one of the four, whatever its state
  D.ctx.__S = S; D.get("__seen = [], __wd = wsprite, wsprite = (k, col) => { __seen.push(col); return __wd(k, col); }, __cs = cellSprite, cellSprite = (k, f, col, ...r) => { __seen.push(col); return __cs(k, f, col, ...r); }"); try { for (const t of [131, 140.2, 141, 142.3, 143.5, 200, 900]) D.get(`drawAny(__S, { x: 0, y: 0, w: 1000, h: 700 }, { compact: false, lit: 1, t: ${t} })`); } finally { D.get("wsprite = __wd, cellSprite = __cs"); }
  const seen = D.get("__seen"); assert.ok(seen.length > 100, seen.length); for (const c of seen) assert.ok(Object.values(L).includes(c), String(c));
});
test("cells: a neuron keeps its own shape, and a fibre ends at a dendrite's tip, the same one both ways", () => {
  const plan = D.get("cellPlan"), kinds = Object.keys(D.get("CELL_KINDS")), reach = D.get("CELL_REACH");
  for (const k of kinds) for (let f = 0; f < D.get("CELL_FORMS"); f++) { const p = plan(k, f); assert.equal(plan(k, f), p); assert.ok(p.tips.length >= 2, k + f); for (const q of p.limbs) for (let i = 0; i < q.length; i += 4) assert.ok(Math.abs(q[i]) + q[i + 2] < reach && Math.abs(q[i + 1]) + q[i + 2] < reach, `${k}${f} is cut off by its picture`); }
  const cell = (x, y, h, kind) => Object.assign([x, y], { h, r: 4, tips: plan(kind, 1).tips, out: plan(kind, 1).out }), fibre = D.get("fibre"), wat = D.get("wat");
  for (const [a, b] of [[cell(100, 300, .2, "mid"), cell(400, 90, .7, "leaf")], [cell(300, 60, .4, "mid"), cell(301, 200, .9, "mid")]]) {
    const f = fibre(a, b), g = fibre(b, a); assert.equal(f.rev, !g.rev); assert.deepEqual([...f.e, ...f.s], [...g.e, ...g.s]);
    for (const u of [0, .3, .8, 1]) { const p = wat(a, b, u), q = wat(b, a, 1 - u); assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6); }   // an answer runs back along it
    const to = f.rev ? a : b; assert.ok(to.tips.some((t) => Math.abs(to[0] + t[0] * to.r - D.get("GAP") - f.e[0]) < 1e-6 && Math.abs(to[1] + t[1] * to.r - f.e[1]) < 1e-6)); }
});
