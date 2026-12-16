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
const refs = (S, kind) => S.layers.pulses.filter((p) => !kind || p.kind === kind).map((p) => p.refs);
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));   // values from the viewer's vm have other prototypes
const node = (S, key) => S.layers.by.get(key);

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
  same(refs(S, "path")[0], ["C", "sh:python", "fl:sh:python|-abc", "f:x.py"]);
  same(refs(S, "ret")[0], ["f:x.py", "fl:sh:python|-abc", "sh:python", "C"]);
  assert.equal(node(S, "fl:sh:python|-abc").parent, "sh:python");
});
test("path: a command with flags but no file, and a command alone", () => {
  const S = run([pre(100, "Bash", { command: "ls -la" }, "a"), pre(110, "Bash", { command: "make" }, "b")]);
  same(refs(S)[0], ["C", "sh:ls", "fl:sh:ls|-la"]); same(refs(S)[1], ["C", "sh:make"]);
});
test("path: a direct Read, Edit or Write goes straight from Claude to the file", () => {
  const S = run([pre(100, "Read", { file_path: "/r/src/a.rs" }), pre(110, "Edit", { file_path: "/r/src/a.rs", old_string: "a", new_string: "b" })]);
  same(refs(S)[0], ["C", "f:src/a.rs"]); same(refs(S)[1], ["C", "f:src/a.rs"]);
  assert.equal(node(S, "sh:read"), undefined);
});
test("path: a subagent's command goes Claude -> hexagon -> command -> file", () => {
  const S = run([[100, { hook_event_name: "PreToolUse", agent_id: "ag1", agent_type: "Plan", tool_name: "Bash", tool_input: { command: "cat -n a.rs" }, tool_use_id: "q" }]]);
  same(refs(S)[0], ["C", "S:ag1", "sh:cat", "fl:sh:cat|-n", "f:a.rs"]);
});
test("path: search goes Claude -> tool -> pattern -> each matched file that has a node", () => {
  const g = { pattern: "fn rotate" }, resp = { filenames: ["/r/src/a.rs", "/r/src/none.rs"] };
  const S = run([pre(90, "Read", { file_path: "/r/src/a.rs" }), pre(100, "Grep", g, "g"), post(101, "Grep", g, "g", resp)]);
  const ps = refs(S);
  assert.ok(ps.some((r) => r.join() === "C,find:Grep,pt:find:Grep|fn rotate"));
  assert.ok(ps.some((r) => r.join() === "C,find:Grep,pt:find:Grep|fn rotate,f:src/a.rs"));
  assert.ok(!ps.some((r) => r.includes("f:src/none.rs")));
});

test("hop delay: one hop at a time, HOP_DELAY at each node", () => {
  assert.equal(api.HOP_DELAY, .4);
  const a = api.hopSchedule(4, 10);
  for (let k = 1; k < 3; k++) assert.ok(Math.abs(a[k + 1] - a[k] - (api.HOP_TRAVEL + api.HOP_DELAY)) < 1e-9);
  assert.ok(Math.abs(api.hopSecs(4) - (a[3] - 10)) < 1e-9);
  assert.equal(api.hopLeg(4, a[1] - 10 + api.HOP_DELAY / 2).waiting, true);     // waiting at the first node
  assert.equal(api.hopLeg(4, a[1] - 10 + api.HOP_DELAY + .01).hop, 1);          // then on to the next hop
  assert.equal(api.hopLeg(4, a[3] - 10 + .01).done, true);
  const c = { command: "python -abc x.py" }, S = run([pre(100, "Bash", c, "a")]);   // nodes light as the light arrives
  assert.ok(Math.abs(node(S, "sh:python").first - 100.5) < 1e-6);
  assert.ok(Math.abs(node(S, "fl:sh:python|-abc").first - (100 + 2 * api.HOP_TRAVEL + api.HOP_DELAY)) < 1e-6);
});

test("visibility: hidden until used, a minute after the last signal, then fades; each signal resets it", () => {
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "a")]), n = node(S, "f:a.rs"), t0 = n.first;
  assert.equal(api.visOf(n, t0 - 1), 0);
  assert.equal(api.visOf(n, t0), 1); assert.equal(api.visOf(n, t0 + 59), 1);
  assert.ok(Math.abs(api.visOf(n, t0 + 60 + api.VIS_FADE / 2) - .5) < 1e-9); assert.equal(api.visOf(n, t0 + 60 + api.VIS_FADE), api.VIS_GHOST);   // a faint ghost, not gone
  const S2 = run([pre(100, "Read", { file_path: "/r/a.rs" }, "a"), pre(150, "Read", { file_path: "/r/a.rs" }, "b")]);
  assert.equal(api.visOf(node(S2, "f:a.rs"), 205), 1); assert.equal(api.visOf(node(S2, "f:a.rs"), 215), api.VIS_GHOST);
  assert.equal(node(S, "sh:x"), undefined);   // a node nobody used does not exist, so it is never drawn
});
test("error scar: a failed node stays visible for about ten minutes, with a mark", () => {
  const c = { command: "cargo build" }, S = run([pre(100, "Bash", c, "a"), fail(101, "Bash", c, "a", "error[E0382]: moved")]), n = node(S, "sh:cargo");
  assert.ok(n.scar); assert.equal(api.visOf(n, 101 + 590), 1); assert.equal(api.visOf(n, 101 + 700), api.VIS_GHOST);
});

test("fixed layout: no overlap, no shape, same name gives the same spot", () => {
  const phys = new Map(); for (let i = 0; i < 200; i++) api.placeIn(phys, "f:src/file" + i + ".rs", 2, "f");
  const ps = [...phys.values()]; let min = 9; for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) min = Math.min(min, Math.hypot(ps[i].x - ps[j].x, ps[i].z - ps[j].z));
  assert.ok(min >= api.MIN_SEP * .999, "min gap " + min);
  assert.ok(ps.every((p) => Math.hypot(p.x, p.z) <= .9 + 1e-9));
  const phys2 = new Map(); for (let i = 0; i < 200; i++) api.placeIn(phys2, "f:src/file" + i + ".rs", 2, "f");
  same([...phys2.values()].map((p) => [p.x, p.z]), ps.map((p) => [p.x, p.z]));
  const r = phys.get("f:src/file3.rs"); assert.equal(api.placeIn(phys, "f:src/file3.rs", 2, "f"), r);
});
test("gravity moves nodes up and down only, within their band", () => {
  const pairs = []; for (let i = 0; i < 12; i++) pairs.push(pre(100 + i, "Read", { file_path: "/r/hot.rs" }, "h" + i)); pairs.push(pre(100, "Read", { file_path: "/r/cold.rs" }, "c"));
  const sess = session(pairs), S = api.build(sess), before = new Map([...sess.phys].map(([k, v]) => [k, [v.x, v.z, v.h0]]));
  const [lo, hi] = api.bandOf(2), hot = sess.phys.get("f:hot.rs");
  for (let i = 0; i < 400; i++) api.stepGravity(S, 112 + i * .5, .5);
  for (const [k, v] of sess.phys) { assert.equal(v.x, before.get(k)[0]); assert.equal(v.z, before.get(k)[1]); assert.ok(v.h >= lo - 1e-9 && v.h <= hi + 1e-9); }
  assert.ok(hot.h > hot.h0 + .01 || hot.h0 > hi - .02, "busy node rose");
  for (let i = 0; i < 400; i++) api.stepGravity(S, 5000 + i * 10, 10);        // long idle: sinks back to its starting height
  assert.ok(Math.abs(hot.h - hot.h0) < .005);
});
test("caps fold into +N; a phone holds fewer and tools and files share one band", () => {
  assert.equal(api.capFor(1, "sh"), 300); assert.equal(P.api.capFor(1, "sh"), 120);
  assert.equal(P.api.groupOf(1), P.api.groupOf(2)); assert.notEqual(api.groupOf(1), api.groupOf(2));
  assert.equal(P.api.LAYER_Y[1], P.api.LAYER_Y[2]);
  init(P.api); const S = P.api.build(session(Array.from({ length: 130 }, (_, i) => pre(100 + i, "Read", { file_path: `/r/f${i}.rs` }, "r" + i)))); init(api);
  assert.equal(S.layers.sets[2].nodes.length, 120); assert.equal(S.layers.sets[2].folded.size, 10);
});

test("satellites: flags, each parent shows up to 8, the rest are counted", () => {
  const S = run([pre(100, "Bash", { command: "tool -a -b -c -d -e -f -g -h -i -j" }, "a")]);
  assert.equal(node(S, "sh:tool").sats.length, 8); assert.equal(node(S, "sh:tool").foldedKeys.size, 0);   // only the first 8 flags are made
  const S2 = run(Array.from({ length: 12 }, (_, i) => pre(100 + i, "Grep", { pattern: "p" + i }, "g" + i)));
  assert.equal(node(S2, "find:Grep").sats.length, 8); assert.equal(node(S2, "find:Grep").foldedKeys.size, 4);
  const pt = node(S2, "find:Grep").sats[0]; assert.equal(api.visOf(pt, pt.first + 61), 1 - 1 / api.VIS_FADE);
});

test("new nodes: functions, test cases, packages, local servers", () => {
  const code = "#[test]\nfn refresh_rotates() {}\nfn rotate_token() {}\n";
  const S = run([pre(100, "Write", { file_path: "/r/tests/auth_test.rs", content: code }, "w"), pre(110, "Edit", { file_path: "/r/src/t.rs", old_string: "", new_string: "fn issue_pair() {}\n" }, "e"),
    pre(120, "Bash", { command: "npm install lodash@4 -D" }, "n"), pre(130, "Bash", { command: "curl -s localhost:3000/health" }, "c"), pre(140, "Bash", { command: "python3 -m http.server 8000" }, "s")]);
  assert.equal(node(S, "tc:f:tests/auth_test.rs|refresh_rotates").kind, "tc");
  assert.equal(node(S, "fn:f:src/t.rs|issue_pair").parent, "f:src/t.rs");
  assert.ok(node(S, "pkg:lodash")); assert.ok(node(S, "srv:3000")); assert.ok(node(S, "srv:8000"));
  same(api.pkgsOf(api.parseSeg("pip install requests==2.31 -r r.txt")), ["requests"]);
  same(api.fnNames("def a():\n const b = (x) => 1\n function c() {}"), ["a", "c", "b"]);
});
test("test cases turn green or red from a test run", () => {
  const w = { file_path: "/r/tests/a_test.rs", content: "#[test]\nfn good() {}\n#[test]\nfn bad() {}\n" }, c = { command: "cargo test" };
  const S = run([pre(100, "Write", w, "w"), pre(110, "Bash", c, "b"), post(111, "Bash", c, "b", { stdout: "test good ... ok\ntest bad ... FAILED\n" })]);
  assert.equal(node(S, "tc:f:tests/a_test.rs|good").state, "pass"); const bad = node(S, "tc:f:tests/a_test.rs|bad"); assert.equal(bad.state, "fail"); assert.ok(bad.scar);
});
test("git: branch node, each commit a satellite of it with lines to the files it included", () => {
  const add = { command: "git add src/a.rs" }, cm = { command: "git commit -m 'Add a thing'" };
  const S = run([pre(100, "Edit", { file_path: "/r/src/a.rs", old_string: "", new_string: "x" }, "e"), pre(105, "Bash", { command: "git checkout -b feat/x" }, "b"), pre(110, "Bash", add, "a"),
    pre(120, "Bash", cm, "c"), post(121, "Bash", cm, "c", { stdout: "[feat/x abc1234] Add a thing\n 1 file changed" })]);
  assert.ok(node(S, "br:feat/x")); const c = node(S, "cm:br:feat/x|abc1234");
  assert.equal(c.parent, "br:feat/x"); same(c.files, ["f:src/a.rs"]); assert.match(c.label, /^abc1234 Add a thing/);
  assert.ok(refs(S, "path").some((r) => r.join() === "C,sh:git,br:feat/x,cm:br:feat/x|abc1234"));
  same(api.commitOf("[main (root-commit) 1a2b3c4] first"), { branch: "main", hash: "1a2b3c4", msg: "first" });
});
test("markers: a compaction and a model switch around Claude", () => {
  const u = (ts, model) => ev(ts, "Usage", { model, message_id: "m" + ts, input: 10, output: 5, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 });
  const S = run([u(100, "claude-opus-5-5"), u(110, "claude-opus-5-5"), ev(120, "PreCompact"), u(130, "claude-sonnet-5-5")]);
  same(S.layers.markers.map((m) => m.kind), ["compact", "model"]); assert.match(S.layers.markers[1].label, /sonnet-5-5/);
});
test("todo items: dim when added, lit when started, flash when ticked", () => {
  const td = (st) => ({ todos: [{ content: "Write tests", activeForm: "Writing tests", status: st }, { content: "Ship", activeForm: "Shipping", status: "pending" }] });
  const S = run([pre(100, "TodoWrite", td("pending"), "a"), pre(110, "TodoWrite", td("in_progress"), "b"), pre(120, "TodoWrite", td("completed"), "c")]);
  const a = node(S, "todo:1"), b = node(S, "todo:2");
  assert.equal(a.state, "done"); assert.equal(a.open, false); assert.equal(b.state, "pending"); assert.equal(b.open, true);
  assert.equal(api.visOf(b, 1000), 1);                 // an unticked item stays lit
  assert.ok(a.hist.some(([, w]) => /started/.test(w)) && a.hist.some(([, w]) => /ticked/.test(w)));
  assert.ok(refs(S, "laser").some((r) => r.join() === "C,todo:1"));
});
test("your prompts: a node each, and the phrase packets rise from it", () => {
  const S = run([ev(100, "UserPromptSubmit", { prompt: "please add refresh token rotation to the login route and update every test" })]);
  const n = node(S, "prompt:100"); assert.equal(n.layer, 3);
  const waves = refs(S, "wave"); assert.ok(waves.length >= 2); assert.ok(waves.every((r) => r.join() === "prompt:100,C"));
  assert.ok(!JSON.stringify([n.label, n.what, n.hist]).includes("refresh"));   // the words are never shown
});
test("approvals: green when allowed, red when denied, a wave up to Claude", () => {
  const S = run([pre(100, "Bash", { command: "ls" }, "a"), ev(101, "PermissionRequest", { tool_name: "Bash", tool_use_id: "a" }), post(105, "Bash", { command: "ls" }, "a", {}),
    pre(110, "Write", { file_path: "/r/.env", content: "x" }, "w"), ev(111, "PermissionRequest", { tool_name: "Write", tool_use_id: "w" }), ev(113, "PermissionDenied", { tool_name: "Write", tool_use_id: "w" }), fail(113, "Write", { file_path: "/r/.env" }, "w", "The user doesn't want to proceed")]);
  assert.equal(node(S, "appr:101").state, "allowed"); assert.equal(node(S, "appr:111").state, "denied");
  assert.ok(refs(S, "wave").some((r) => r.join() === "appr:101,C"));
  assert.equal(node(S, "f:.env").scar, null);       // a refused tool is not a failure
});
test("questions: lit until you answer, a laser down and a wave back up", () => {
  const q = { questions: [{ question: "?" }] };
  const open = run([pre(100, "AskUserQuestion", q, "q")]), n = node(open, "ask:100");
  assert.equal(n.open, true); assert.equal(api.visOf(n, 900), 1);
  const done = run([pre(100, "AskUserQuestion", q, "q"), post(110, "AskUserQuestion", q, "q", {})]);
  assert.equal(node(done, "ask:100").open, false);
  assert.ok(refs(done, "laser").some((r) => r.join() === "C,ask:100")); assert.ok(refs(done, "wave").some((r) => r.join() === "ask:100,C"));
});
test("PRs: a node with number and title, a laser from Claude, merged or closed later", () => {
  const c = { command: "gh pr create --title 'Rotate tokens'" }, m = { command: "gh pr merge 12 --squash" };
  const S = run([pre(100, "Bash", c, "a"), post(101, "Bash", c, "a", { stdout: "https://github.com/acme/api/pull/12" })]);
  const n = node(S, "pr:acme/api#12"); assert.match(n.label, /^#12 Rotate tokens/); assert.equal(n.open, true);
  assert.ok(refs(S, "laser").some((r) => r.join() === "C,pr:acme/api#12"));
  const S2 = run([pre(100, "Bash", c, "a"), post(101, "Bash", c, "a", { stdout: "https://github.com/acme/api/pull/12" }), pre(200, "Bash", m, "b"), post(201, "Bash", m, "b", {})]);
  assert.equal(node(S2, "pr:acme/api#12").state, "merged"); assert.match(node(S2, "pr:acme/api#12").label, /merged/);
});
test("batch 10 lines still work: read -> edit, error -> fix, screenshots", () => {
  const b = { command: "cargo build" };
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "r"), pre(105, "Bash", b, "b"), fail(106, "Bash", b, "b", "error"), pre(110, "Edit", { file_path: "/r/b.rs", old_string: "", new_string: "x" }, "e"),
    pre(120, "Bash", b, "b2"), post(121, "Bash", b, "b2", {}), pre(130, "mcp__playwright__browser_take_screenshot", { filename: "a.png" }, "s")]);
  assert.ok(S.layers.traces.some((t) => t.kind === "read" && t.from === "f:a.rs" && t.to === "f:b.rs"));
  const fix = S.layers.traces.find((t) => t.kind === "fix"); assert.equal(fix.from, "sh:cargo"); assert.equal(fix.to, "f:b.rs"); assert.equal(fix.resolved, 121);
  assert.equal(node(S, "shot:130").layer, 3);
});

test("ghosts: a used node never fades below about 10%, however long it sits idle", () => {
  const S = run([pre(100, "Read", { file_path: "/r/a.rs" }, "a")]), n = node(S, "f:a.rs");
  assert.equal(api.VIS_GHOST, .1);
  for (const dt of [70, 300, 5000, 1e6]) assert.equal(api.visOf(n, n.first + dt), .1);
  assert.equal(api.lineVis(api.visOf(n, n.first + 1e6)), 0);       // but it has no lines or labels
  assert.equal(api.visOf(n, n.first - 5), 0);                      // a node nobody has used yet is not there at all
});
test("tools pack into a small cluster near the centre, one clump per type; files stay spread wide", () => {
  const phys = new Map(), kinds = ["sh", "find", "web", "mcp"], put = (k, i) => api.placeIn(phys, `${k}:n${i}`, 1, k);
  for (let i = 0; i < 40; i++) for (const k of kinds) put(k, i);
  const tools = [...phys.entries()].map(([key, p]) => [key.split(":")[0], p]);
  assert.ok(tools.every(([, p]) => Math.hypot(p.x, p.z) <= api.TOOL_R + 1e-9), "inside a third of the layer's radius");
  let min = 9; for (let i = 0; i < tools.length; i++) for (let j = i + 1; j < tools.length; j++) min = Math.min(min, Math.hypot(tools[i][1].x - tools[j][1].x, tools[i][1].z - tools[j][1].z));
  assert.ok(min >= api.MIN_SEP_TOOL * .999, "no overlap " + min);
  const cen = {}; for (const k of kinds) { const g = tools.filter(([x]) => x === k); cen[k] = [g.reduce((a, [, p]) => a + p.x, 0) / g.length, g.reduce((a, [, p]) => a + p.z, 0) / g.length]; }
  const d = (k, c) => tools.filter(([x]) => x === k).reduce((a, [, p]) => a + Math.hypot(p.x - cen[c][0], p.z - cen[c][1]), 0) / 40;
  for (const k of kinds) for (const o of kinds) if (o !== k) assert.ok(d(k, k) < d(k, o), `${k} sits nearer its own clump than ${o}'s`);
  assert.equal(api.toolGroup("sh"), api.toolGroup("pkg")); assert.notEqual(api.toolGroup("find"), api.toolGroup("web"));
  const files = new Map(); for (let i = 0; i < 100; i++) api.placeIn(files, "f:x" + i, 2, "f");
  assert.ok(Math.max(...[...files.values()].map((p) => Math.hypot(p.x, p.z))) > .6, "files reach out across the layer");
});
test("hover: a spatial grid finds the node under the pointer like a full scan, looking at few nodes", () => {
  const hits = Array.from({ length: 600 }, (_, i) => [(i * 37) % 700 + (i % 7) * .31, (i * 91) % 500 + (i % 5) * .17, { key: "n" + i }]), grid = api.buildGrid(hits, 24);
  for (let q = 0; q < 300; q++) {
    const x = (q * 13) % 700, y = (q * 29) % 500, brute = hits.map((h) => [Math.hypot(h[0] - x, h[1] - y), h]).filter((d) => d[0] < 12).sort((a, b) => a[0] - b[0])[0], got = api.gridNearest(grid, x, y, 12);
    assert.equal(got ? got[2].key : null, brute ? brute[1][2].key : null);
  }
  const t0 = performance.now(); for (let q = 0; q < 20000; q++) api.gridNearest(grid, (q * 7) % 700, (q * 11) % 500, 12);
  assert.ok(performance.now() - t0 < 300, "20000 lookups over 600 nodes are cheap");
});
