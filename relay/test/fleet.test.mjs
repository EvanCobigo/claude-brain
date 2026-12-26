// The fleet in the web (the FLEET block of viewer.html): every running Claude in one picture, what they share is one node, nothing is lost.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const T0 = 1.7e9, make = (D) => D.get("({ teamOf, teamNumbers, leadState, stepTeam, rosterOf, webIndex })"), D = load(), g = make(D);
const sess = (V, id, root, evs) => { const s = V.api.newSession(id); s.root = root; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: root, ...event, session_id: id } })); s.state = V.api.build(s); s.last = s.state.last; return s; };
let n = 0; const call = (tool, input, ts, more = {}) => { const tool_use_id = "t" + ++n; return [{ ts, event: { hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id, ...more } }, { ts: ts + .5, event: { hook_event_name: "PostToolUse", tool_name: tool, tool_input: input, tool_use_id, tool_response: "", ...more } }]; };
const ask = (prompt, ts) => ({ ts, event: { hook_event_name: "UserPromptSubmit", prompt } }), edit = (root, f, ts, more) => call("Edit", { file_path: `${root}/${f}`, old_string: "a", new_string: "b" }, ts, more);

test("fleet: two Claudes in one project share its files and tools; another project keeps its own", () => {
  const a = sess(D, "a", "/w/shop", [ask("fix the cart", T0), ...edit("/w/shop", "src/x.js", T0 + 1), ...call("Bash", { command: "git status" }, T0 + 2)]), b = sess(D, "b", "/other/place/shop", [ask("speed", T0), ...edit("/other/place/shop", "src/x.js", T0 + 30), ...call("Bash", { command: "git status" }, T0 + 31)]), c = sess(D, "c", "/w/notes", [ask("notes", T0), ...edit("/w/notes", "src/x.js", T0 + 40)]);
  const S = g.teamOf([a, b, c], T0 + 45), X = S.vx, files = X.mid.filter((x) => x.key.startsWith("f:")).map((x) => x.key).sort(); assert.equal(files.join(), "f:notes/src/x.js,f:shop/src/x.js");
  const x = X.by.get("f:shop/src/x.js"); assert.equal([...x.nos].join(), "1,2"); assert.equal(x.count, 2); assert.equal((x.clash || []).join(), "1,2", "edited by two within 90 s"); assert.ok(!X.by.get("f:notes/src/x.js").clash); assert.equal(X.mid.filter((q) => q.label.replace(/^\$ /, "") === "git").length, 1);
  assert.equal(X.uses.get("@s:c:a\nf:shop/src/x.js").n, 1); assert.equal(X.uses.get("@s:c:b\nf:shop/src/x.js").n, 1); assert.ok(x.hist.some((h) => h[1].startsWith("2 · ")));
  assert.ok(!g.teamOf([a, b, c], T0 + 31 + 95).vx.by.get("f:shop/src/x.js").clash, "the mark goes when neither edits any more"); assert.equal(g.teamOf([a, b], T0 + 45).vx.by.has("f:src/x.js"), true, "one project: plain paths");
  const far = sess(D, "b", "/w/shop", [ask("speed", T0), ...edit("/w/shop", "src/x.js", T0 + 120)]); assert.ok(!g.teamOf([a, far], T0 + 121).vx.by.get("f:src/x.js").clash, "two minutes apart is no clash");
});
test("fleet: every node and every use of every session is in the shared web, and the sessions' own states are left as they were", () => {
  const list = [1, 2, 3].map((i) => sess(D, "s" + i, "/r", genSession(i, 500, { files: 40, t0: T0 }))), was = list.map((s) => JSON.stringify([s.state.layers.sets[1].nodes.map((x) => [x.key, x.count, x.lastTs, x.hist]), s.state.calls.length])), t = Math.max(...list.map((s) => s.last)) + 1, S = g.teamOf(list, t), X = S.vx; g.stepTeam(S, t);
  for (const s of list) for (const q of s.state.layers.sets[1].nodes) assert.ok(X.by.has(q.key), q.key); assert.equal(new Set(X.mid.map((q) => q.key)).size, X.mid.length);
  const sum = (m) => [...m.values()].reduce((a, u) => a + u.n, 0); assert.equal(sum(X.uses), list.reduce((a, s) => a + sum(g.webIndex(s.state).uses), 0)); assert.equal([...X.callsOf.values()].reduce((a, l) => a + l.length, 0), list.reduce((a, s) => a + s.state.calls.length, 0));
  assert.equal(X.ags.filter((q) => q.lead).map((q) => q.st.n).join(), "1,2,3"); list.forEach((s, i) => assert.equal(JSON.stringify([s.state.layers.sets[1].nodes.map((x) => [x.key, x.count, x.lastTs, x.hist]), s.state.calls.length]), was[i]));
});
test("fleet: a Claude keeps its number while it runs, and a free one is given again", () => {
  const m = new Map(), of = (ids) => [...g.teamNumbers(m, ids)].map(([k, v]) => k + v).sort().join(); assert.equal(of(["b", "c"]), "b1,c2"); assert.equal(of(["a", "b", "c"]), "a3,b1,c2"); assert.equal(of(["a", "c"]), "a3,c2"); assert.equal(of(["a", "c", "d"]), "a3,c2,d1");
});
test("fleet: what a Claude does now: works, waits for you, or it is your turn", () => {
  const pre = call("Bash", { command: "npm test" }, T0 + 1)[0], at = (evs, t) => g.leadState(sess(D, "a", "/r", evs).state, t);
  assert.equal(at([ask("go", T0), pre], T0 + 5).state, "working"); assert.equal(at([ask("go", T0), pre, { ts: T0 + 2, event: { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test" } } }], T0 + 5).state, "waiting"); const r = at([ask("go", T0), ...call("Read", { file_path: "/r/a" }, T0 + 1), { ts: T0 + 3, event: { hook_event_name: "Stop" } }], T0 + 13); assert.equal(r.state, "rest"); assert.equal(Math.round(r.secs), 10);
});
for (const phone of [false, true]) test(`fleet: every Claude, subagent, tool, folder and file can be tapped, flat and in space${phone ? ", on a phone" : ""}`, () => {
  const V = load({ phone }), h = make(V), list = [4, 5, 6, 7].map((i) => sess(V, "s" + i, i === 7 ? "/q" : "/r", genSession(i, 300, { files: 30, t0: T0 }))), t = Math.max(...list.map((s) => s.last)) + .5, [W, H] = phone ? [390, 560] : [1080, 800];
  for (const deep of [false, true]) { V.get(`look = "web", deep = ${deep}`); const S = h.teamOf(list, t); V.ctx.__S = S; const draw = () => { h.stepTeam(S, t); V.get(`drawAny(__S, { x: 0, y: 0, w: ${W}, h: ${H} }, { compact: false, lit: 1, t: ${t}, spin: 0 })`); }; draw(); draw();
    const hits = V.get("nodeHits"), got = new Set(hits.map((x) => x[3] ? x[3].key : "@" + x[5])); for (const q of S.vx.mid) if (q.deleted == null && !(q.bg && q.bg.end != null)) assert.ok(got.has(q.key), `${deep} ${q.key}`); for (const q of S.vx.ags) assert.ok(got.has("@" + q.id), q.id); assert.ok(!got.has("@main"), "no node that stands for nobody");
    for (const x of hits) assert.ok(Number.isFinite(x[0]) && Number.isFinite(x[1])); if (!deep) for (const x of hits) assert.ok(x[0] >= 0 && x[0] <= W && x[1] >= 0 && x[1] <= H, `on the page: ${x[0]} ${x[1]}`); }
});
test("the subagents on a phone: nobody is left out, no two lines cover each other, and the picture keeps its room", () => {
  const q = (i, state) => ({ id: "a" + i, st: { n: i + 1, state } });
  for (const [run, done] of [[1, 0], [8, 3], [18, 0], [16, 34], [0, 50], [40, 10]]) { const list = Array.from({ length: run + done }, (_, i) => q(i, i < run ? (i % 5 ? "thinking" : "waiting") : i % 7 ? "done" : "failed")), R = g.rosterOf(list, 390, 480); assert.equal(R.at.length, list.length); assert.equal(new Set(R.at.map((x) => x[0].id)).size, list.length);
    for (const a of R.at) { assert.ok(a[1] >= 0 && a[1] + a[3] <= 391 && a[2] < R.rows, JSON.stringify(a)); for (const b of R.at) if (a !== b && a[2] === b[2]) assert.ok(a[1] + a[3] <= b[1] + .01 || b[1] + b[3] <= a[1] + .01); } if (run <= 18) assert.ok(R.rows * 15 <= 480 * .34, `${run} + ${done}: ${R.rows} rows`); }
});
