// Tests of the chip view's subagents (slot "agents" in relay/src/chip.html): what each one does, who sent it, the signs' places, the "looks stuck" guesses.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

let writes = 0;
class El { // just enough of an element for the panel, counting what is written to it
  constructor(t) { this.tag = t; this.kids = []; this.style = new Proxy({}, { set: (o, k, v) => ((o[k] = v), writes++, true) }); this.dataset = {}; this.text = ""; }
  append(...k) { writes++; for (const x of k) { x.up?.kids.splice(x.up.kids.indexOf(x), 1); x.up = this; this.kids.push(x); } } remove() { writes++; this.up.kids.splice(this.up.kids.indexOf(this), 1); }
  set textContent(t) { writes++; this.text = t; this.kids = []; } get textContent() { return this.text + this.kids.map((k) => k.textContent).join("|"); } set innerHTML(h) { writes++; this.html = h; } addEventListener() {}
}
function load() {
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8"), src = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), construct: () => stub(), set: () => true });
  const doc = { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null };
  const ctx = vm.createContext({ document: doc, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} }, Path2D: stub(),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date, Math, console, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ stuck, STUCK, apply, newModel, fork, tubeWay, subSpot, SUB_MAX, MODS, CHIP, DIST, waves, get M() { return M; }, set M(m) { M = m; } })", ctx); api.doc = doc; return api;
}
const C = load(), A = C.MODS.find((m) => m.id === "agents"), plain = (x) => JSON.parse(JSON.stringify(x));
let t = 0, n = 0;
const fresh = () => { C.M = C.newModel("s" + ++n); t = 1000; }, S = () => C.M.ext.agents, get = (id) => S().list.get(id);
const ev = (k, ag, o = {}, at = t) => { t = at; C.apply({ ts: at, event: { hook_event_name: k, session_id: "s", cwd: "/r", ...(ag ? { agent_id: ag, agent_type: o.agent_type || "Explore" } : {}), ...o } }, false); };
const pre = (ag, tool_name, tool_input, id = "u" + ++n) => (ev("PreToolUse", ag, { tool_name, tool_input, tool_use_id: id }), id);
const post = (ag, tool_name, tool_input, id, r = {}, error) => ev(error ? "PostToolUseFailure" : "PostToolUse", ag, { tool_name, tool_input, tool_use_id: id, ...(error ? { error } : { tool_response: r }) });
const call = (ag, tool, input, r, error, secs = 3) => { const id = pre(ag, tool, input); t += secs; post(ag, tool, input, id, r, error); t += 2; };
const bash = (ag, command, stdout, error, secs) => call(ag, "Bash", { command }, { stdout, stderr: "" }, error, secs);
const spawn = (by, id, kind, description, linked = true) => { const u = pre(by, "Agent", { subagent_type: kind, description, prompt: "SECRET words" }); ev("SubagentStart", id, { agent_type: kind, ...(linked ? { parent_tool_use_id: u } : {}) }); return u; };
const says = (id, at = t) => { const d = A.doing(S(), get(id), at); return d.text + (d.t ? " · " + d.t : ""); }, bad = (at = t) => plain(C.stuck(S(), at)).map((g) => [g.id, g.kind]);
const prompt = () => ev("UserPromptSubmit", null, { prompt: "go" });

test("an agent's words: action with a timer, thinking, waiting for you, done with calls and cost", () => {
  fresh(); prompt(); const u = spawn(null, "a", "Explore", "Find it"); t += 5; assert.equal(says("a"), "thinking, no call yet · 5s");
  const r = pre("a", "Read", { file_path: "/r/src/model.rs" }); assert.equal(says("a", t + 4), "reading model.rs · 4s"); t += 6; post("a", "Read", {}, r); assert.equal(says("a", t + 12), "thinking · 12s");
  const p = pre("a", "Bash", { command: "cd /r && CI=1 cargo test --quiet 2>&1 | tail" }); assert.equal(says("a", t + 31), "cargo test · 31s");
  ev("PermissionRequest", "a", { tool_name: "Bash", tool_input: { command: "cd /r && CI=1 cargo test --quiet 2>&1 | tail" } }); assert.match(says("a", t + 9), /^waiting for you · 9s/); post("a", "Bash", {}, p); assert.equal(get("a").wait, null);
  ev("Usage", "a", { message_id: "m", model: "claude-opus-5-5", input: 10000, output: 0 }); ev("SubagentStop", "a"); assert.equal(says("a"), "done · 2 calls · $0.04"); post(null, "Agent", {}, u); assert.equal(get("a").how, "done"); assert.equal(says("main", t + 40), "thinking · 40s");
});
test("tasks, numbers and parents: by the call's id, corrected by the answer, nested; no prompt words anywhere", () => {
  fresh(); prompt(); const u1 = pre(null, "Agent", { subagent_type: "Explore", description: "one", prompt: "SECRET" }), u2 = pre(null, "Agent", { subagent_type: "Explore", description: "two", prompt: "SECRET" });
  ev("SubagentStart", "b"); ev("SubagentStart", "a"); assert.deepEqual([get("b").no, get("a").no, get("b").task, get("b").guess], [1, 2, "one", true]); // in the order of the calls: a guess
  for (const [u, id] of [[u1, "a"], [u2, "b"]]) post(null, "Agent", {}, u, { status: "async_launched", isAsync: true, agentId: id });
  assert.deepEqual([get("a").task, get("b").task, get("a").guess, get("a").end], ["one", "two", false, null]);
  spawn("a", "c", "Plan", "three"); assert.equal(get("c").by, "a"); assert.equal(C.M.subs.get("c").from, "a"); assert.deepEqual(plain(A.treeOf(S()).map(([x, d]) => [x.id, d])), [["main", 0], ["b", 1], ["a", 1], ["c", 2]]);
  assert.ok(!JSON.stringify([...S().list.values()].map((a) => [a.task, a.acts, a.kinds, [...a.open.values()].map((c) => [c.now, c.past])])).includes("SECRET"));
  ev("PreToolUse", "x", { tool_name: "Read", tool_input: { file_path: "/r/a" } }); assert.equal(get("x").task, ""); // its start was missed: unknown, not made up
});
test("ends: a failed agent, a stopped turn, a closed session, and one that is sent on after its end", () => {
  fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); t += 3; post(null, "Agent", {}, u, null, "boom"); assert.equal(get("a").how, "failed"); assert.ok(C.M.subs.get("a").failed);
  spawn(null, "b", "Explore", "y"); const d = spawn(null, "c", "Explore", "z"); post(null, "Agent", {}, d, { status: "async_launched" }); ev("Stop"); assert.equal(get("b").how, "stopped"); assert.equal(get("c").end, null);
  pre("b", "Read", { file_path: "/r/a" }); assert.equal(get("b").end, null); assert.equal(C.M.subs.get("b").done, null); ev("SessionEnd"); assert.equal(says("c"), "session ended · 0 calls"); assert.deepEqual(bad(t + 2000), []);
});
test("a result that never came does not keep a call open for ever", () => { fresh(); prompt(); spawn(null, "a", "Explore", "x"); pre("a", "Read", { file_path: "/r/a" }); const u = (i) => ev("Usage", "a", { message_id: "q" + n + i, model: "claude-opus-5-5", input: 10, output: 5 }); u(1); assert.equal(get("a").open.size, 1); u(2); assert.equal(get("a").open.size, 0); });

test("stuck: the same call with the same outcome four times, until it does something else", () => {
  fresh(); prompt(); spawn(null, "a", "Explore", "x"); for (let i = 0; i < 3; i++) bash("a", "cargo test", `9 failed; finished in 0.${i}s`); assert.deepEqual(bad(), []); bash("a", "cargo test", "9 failed; finished in 1.7s"); assert.deepEqual(bad(), [["a", "repeat"]]);
  assert.equal(C.stuck(S(), t)[0].why, "ran cargo test 4 times, same result"); call("a", "Read", { file_path: "/r/a" }, {}); assert.deepEqual(bad(), [["a", "repeat"]]); call("a", "Read", { file_path: "/r/b" }, {}); assert.deepEqual(bad(), []);
  fresh(); prompt(); for (let i = 0; i < 4; i++) bash(null, "npm run lint", "", "exit code 1"); assert.equal(C.stuck(S(), t)[0].why, "ran npm run lint 4 times, same error"); assert.deepEqual(bad(), [["main", "repeat"]]);
});
test("not stuck: tests again after an edit or another command, other results, polling, results nobody knows", () => {
  fresh(); prompt(); for (let i = 0; i < 8; i++) { bash(null, "cargo test", "1 failed"); call(null, "Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" + i }, {}); } assert.deepEqual(bad(), []);
  for (let i = 0; i < 6; i++) { bash(null, "cargo test", "1 failed"); bash(null, "./fix.sh " + i, "ok"); } assert.deepEqual(bad(), []); for (let i = 0; i < 6; i++) bash(null, "cargo test --all", `${9 - i} failed`); assert.deepEqual(bad(), []);
  for (let i = 0; i < 9; i++) bash(null, "sleep 20; cat build.log", "building"); for (let i = 0; i < 9; i++) bash(null, "gh pr checks 12", "pending"); for (let i = 0; i < 9; i++) bash(null, "git status", "clean"); for (let i = 0; i < 9; i++) call(null, "TaskOutput", { task_id: "b1" }, "running"); assert.deepEqual(bad(), []);
  for (let i = 0; i < 6; i++) call(null, "Grep", { pattern: "x" }, null); assert.deepEqual(bad(), []);
});
test("silence: a guess only in the middle of a task, later while a call runs, never while waiting", () => {
  const { quiet, call: long, gone } = C.STUCK; fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); assert.deepEqual(bad(t + quiet - 1), []); assert.deepEqual(bad(t + quiet + 1), [["a", "quiet"]]); assert.deepEqual(bad(t + gone + 1), []); // Claude waits for it: not stuck itself
  pre("a", "Bash", { command: "cargo build --release" }); assert.deepEqual(bad(t + 600), []); assert.deepEqual(bad(t + long + 1), [["a", "quiet"]]);
  ev("PermissionRequest", "a", { tool_name: "Bash", tool_input: { command: "cargo build --release" } }); assert.deepEqual(bad(t + 3000), []); ev("SubagentStop", "a"); post(null, "Agent", {}, u); assert.deepEqual(bad(t + quiet + 1), [["main", "quiet"]]); ev("Stop"); assert.deepEqual(bad(t + 3000), []);
  prompt(); ev("Notification", null, { notification_type: "permission_prompt" }); assert.deepEqual(bad(t + 3000), []); prompt(); ev("Limit", null, { text: "limit" }); assert.deepEqual(bad(t + 3000), []); prompt(); pre(null, "AskUserQuestion", { questions: [] }); assert.deepEqual(bad(t + 3000), []);
});
test("two agents editing one file at the same time; not one after the other", () => {
  fresh(); prompt(); spawn(null, "a", "Explore", "x"); spawn(null, "b", "Explore", "y"); const E = (p) => ({ file_path: p, old_string: "a", new_string: "b" }); call("a", "Edit", E("/r/m.rs")); call("b", "Edit", E("/r/m.rs")); assert.deepEqual(bad(), [["a", "clash"], ["b", "clash"]]); assert.equal(C.stuck(S(), t)[0].why, "#2 edits m.rs at the same time");
  call("a", "Edit", E("/r/other.rs")); assert.deepEqual(bad(), [["b", "clash"]]); assert.deepEqual(bad(t + C.STUCK.clash), []);
  fresh(); prompt(); spawn(null, "a", "Explore", "x"); call("a", "Edit", E("/r/m.rs")); ev("SubagentStop", "a"); call(null, "Edit", E("/r/m.rs")); assert.deepEqual(bad(), []);
});

test("an agent's tubes go from its chip to the work and never across Claude's chip", () => {
  for (let i = 0; i < C.SUB_MAX; i++) { const [u, v] = C.subSpot(i); for (const id of Object.keys(C.DIST)) { const p = plain(C.tubeWay({ u, v }, id)); assert.ok(Math.hypot(p[0][0] - u, p[0][1] - v) < .01);
    for (let k = 1; k < p.length; k++) for (let q = 0; q <= 20; q++) assert.ok(Math.max(Math.abs(p[k - 1][0] + (p[k][0] - p[k - 1][0]) * q / 20), Math.abs(p[k - 1][1] + (p[k][1] - p[k - 1][1]) * q / 20)) > .15, "clear of the chip"); } }
  for (let i = 0; i < C.SUB_MAX; i++) for (let j = 0; j < i; j++) { const [a, b] = [C.subSpot(i), C.subSpot(j)]; assert.ok(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) > .092, `chips ${i} and ${j} stand apart`); }
});
test("signs never cover one another or Claude, up to 18, and stay where they are", () => {
  for (const [w, h, R, B, sx] of [[240, 38, 1100, 850, 280], [150, 20, 390, 560, 170]]) { const cx = R / 2, cy = B / 2, wall = [cx - 60, cy - 50, 120, 100];
    const list = Array.from({ length: 18 }, (_, i) => { const [u, v] = C.subSpot(i); return { id: i, x: cx + (u - v) * sx, y: cy + (u + v) * sx * .6, w, h }; }), go = () => A.place(list, [wall], [], [5, 50, R - 5, B - 5], [cx, cy]); go(); const at = () => JSON.stringify(list.map((s) => [s.dx, s.dy])), was = at(); go(); assert.equal(at(), was);
    const r = list.filter((s) => !s.off).map((s) => [s.x + s.dx - w / 2, s.y + s.dy - h / 2, w, h]); assert.equal(r.length, 18); r.push(wall); for (let i = 0; i < r.length; i++) for (let j = 0; j < i; j++) assert.ok(r[i][0] >= r[j][0] + r[j][2] || r[j][0] >= r[i][0] + r[i][2] || r[i][1] >= r[j][1] + r[j][3] || r[j][1] >= r[i][1] + r[i][3], `${i} on ${j}`); }
});
test("18 at once all keep a chip; a copied model keeps its own state", () => { fresh(); prompt(); for (let i = 0; i < 18; i++) spawn(null, "k" + i, "Explore", "job " + i); assert.equal(C.M.subs.size, 18); const f = C.fork(C.M); pre("k3", "Read", { file_path: "/r/a" }); assert.equal(f.ext.agents.list.get("k3").open.size, 0); assert.equal(typeof f.subs.get("k3").draw, "function"); });
test("command names are short and leave out folders, variables and flags", () => { for (const [a, b] of [["cd x && FOO=1 npm test -- --grep y", "npm test"], ["S=/tmp/a; git commit -m 'x'", "git commit"], ["sudo /usr/bin/python3 -I a.py", "python3"], ["", "command"], ["curl -H 'Authorization: Bearer k' https://x", "curl"]]) assert.equal(A.command(a), b); });
test("the panel writes only what changed, and text goes in as text", () => {
  fresh(); prompt(); spawn(null, "a", "Explore", "<img src=x> task"); call("a", "Grep", { pattern: "q" }, {}); C.doc.createElement = (x) => new El(x); const el = new El("div"); A.panel.render(el, t); const first = el.textContent; assert.match(first, /1 working/); assert.match(first, /#1 Explore/); assert.match(first, /<img src=x> task/);
  const box = el.kids.find((k) => k.className === "agbox"), rows = [...box.kids]; writes = 0; A.panel.render(el, t); assert.equal(writes, 0); A.panel.render(el, t + 1); assert.ok(writes > 0 && writes <= 4, "timers and bars only: " + writes); assert.deepEqual(box.kids, rows);
});

test("the live hexagon: Claude first, who waits for you next, then everyone who runs, each with the room of the call", () => {
  fresh(); assert.deepEqual(plain(A.whoDoes(S(), t)).map((r) => [r.who, r.st]), [["Claude", "rest"]]); prompt(); spawn(null, "a", "Explore", "Find it"); spawn(null, "b", "general-purpose", "Move it"); const r = pre("a", "Grep", { pattern: "x" }); const c = { command: "git push" }; pre("b", "Bash", c); ev("PermissionRequest", "b", { tool_name: "Bash", tool_input: c });
  let L = plain(A.whoDoes(S(), t + 3)); assert.deepEqual(L.map((x) => [x.who, x.st, x.room]), [["Claude", "run", ""], ["#2", "wait", "you"], ["#1", "run", "search"]]); assert.deepEqual(L[0].to, [1, 2]); assert.equal(L[2].t, "3s"); assert.ok(!JSON.stringify(L).includes("SECRET"));
  post("a", "Grep", {}, r); ev("SubagentStop", "a"); L = plain(A.whoDoes(S(), t + 1)); assert.deepEqual(L.at(-1).st, "done"); assert.equal(A.whoDoes(S(), t + 60).length, 2, "who is done soon leaves it");
});
test("tokens heard before their agent are kept for it", () => { fresh(); prompt(); ev("Usage", "late", { message_id: "m1", model: "claude-opus-5-5", input: 1000, output: 0 }); if (!get("late")) { ev("SubagentStart", "late", { agent_type: "x" }); } assert.equal(get("late").tok, 1000); });
test("the thinking time starts with the prompt, also when the end of the turn before was missed, and is the same everywhere", () => { fresh(); prompt(); call(null, "Read", { file_path: "/r/a" }, {}); t += 800; prompt(); assert.equal(C.M.think, t); ev("Usage", null, { message_id: "q", model: "claude-opus-5-5", input: 10, output: 1 }, t + 5); assert.equal(A.whoDoes(S(), t + 4)[0].t, "9s"); });

// ---------- ends: missed, late, repeated and out of order; and the leaving of a finished one
const notice = (id, status, tool) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<status>${status}</status>\n<summary>Agent "x" finished</summary>\n<result>words</result>\n</task-notification>`;
const news = (id, status, tool) => ev("UserPromptSubmit", null, { prompt: notice(id, status, tool) }), back = (u, id) => post(null, "Agent", {}, u, { status: "async_launched", isAsync: true, agentId: id });
const field = () => C.M.ext.factory.agents;
test("a background agent whose end was missed ends with Claude Code's notice; that is no prompt of yours", () => {
  for (const [by, how, want] of [["a", "completed", "done"], ["zz", "completed", "done"], ["a", "failed", "failed"], ["a", "killed", "stopped"], ["a", "running", ""]]) {
    fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); back(u, "a"); t += 5; ev("Stop"); assert.equal(get("a").end, null); const words = C.M.log.length; t += 5; news(by, how, u);
    assert.equal(get("a").how, want, how); assert.equal(!!C.M.subs.get("a").done, !!want); assert.equal(C.M.subs.get("a").failed, how === "failed"); assert.equal(C.M.prompts, 1); assert.equal(C.M.log.length, words); assert.equal(C.M.think, t, "it wakes Claude"); assert.equal(get("main").on, true); assert.equal(C.M.ext.factory.goal.text, "go");
    t += 1; pre(null, "Read", { file_path: "/r/z" }); assert.equal(field().has("a"), !want);
  }
  fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); back(u, "a"); t += 5; ev("Stop"); t += 1; ev("TaskNews", null, { task_id: "a", status: "completed", tool_use_id: u }); assert.equal(get("a").how, "done"); assert.equal(get("main").on, false, "only the prompt wakes Claude"); assert.equal(C.M.think, null);
});
test("ends that come twice, late or before the start, and an agent sent on after its end", () => {
  fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); back(u, "a"); const r = pre("a", "Read", { file_path: "/r/a" }); t += 9; ev("SubagentStop", "a"); const end = t, n1 = C.M.acts.filter((x) => /done$/.test(x.text)).length; t += 1; ev("SubagentStop", "a"); news("a", "completed", u); assert.equal(get("a").end, end); assert.equal(C.M.subs.get("a").done, end); assert.equal(C.M.acts.filter((x) => /done$/.test(x.text)).length, n1);
  ev("PreToolUse", "a", { tool_name: "Read", tool_input: { file_path: "/r/late" }, tool_use_id: "late" }, end - 2); post("a", "Read", {}, r); ev("Usage", "a", { message_id: "late" + n, model: "claude-opus-5-5", input: 5, output: 5 }); assert.equal(get("a").end, end, "a late one does not wake it"); assert.equal(C.M.subs.get("a").done, end); assert.equal(get("a").open.size, 0); assert.ok(!field().has("a"));
  t = end + 20; pre("a", "Read", { file_path: "/r/b" }); assert.equal(get("a").end, null); assert.equal(C.M.subs.get("a").done, null); t += 1; news("a", "completed", u); assert.equal(get("a").end, null, "that notice was of its first run"); assert.ok(field().has("a"));
  fresh(); prompt(); t = 1010; ev("SubagentStop", "q"); assert.equal(get("q"), undefined); assert.equal(C.M.subs.size, 0); ev("SubagentStart", "q", {}, 1005); assert.equal(get("q").how, "done"); assert.ok(!C.M.subs.has("q") || C.M.subs.get("q").done);
  fresh(); prompt(); const v = spawn(null, "k", "Explore", "x"); back(v, "k"); t += 2; const w = pre(null, "TaskStop", { task_id: "k" }); post(null, "TaskStop", { task_id: "k" }, w); assert.equal(get("k").how, "stopped");
  fresh(); prompt(); const p = spawn(null, "p", "Explore", "x"); back(p, "p"); spawn("p", "c", "Explore", "y"); t += 1; news("p", "killed", p); assert.equal(get("c").how, "stopped", "nobody waits for its helper any more");
});
test("a finished agent leaves the board after a short while, its record stays; one that runs never goes, however many there are", () => {
  fresh(); prompt(); const u = spawn(null, "a", "Explore", "x"); back(u, "a"); const v = spawn(null, "b", "Explore", "y"); back(v, "b"); t += 5; ev("SubagentStop", "a"); A.leave(t + 5); assert.equal(C.M.subs.size, 2); A.leave(t + 60); assert.deepEqual([...C.M.subs.keys()], ["b"]); assert.equal(get("a").how, "done"); assert.ok(!A.whoDoes(S(), t + 60).some((r) => r.id === "a")); assert.ok(A.lanesOf);
  A.leave(t + 90000); assert.deepEqual([...C.M.subs.keys()], ["b"]); ev("PreToolUse", "a", { tool_name: "Read", tool_input: { file_path: "/r/late" }, tool_use_id: "l" }, t - 1); assert.ok(!C.M.subs.has("a"), "a late call does not bring it back"); t += 200; pre("a", "Read", { file_path: "/r/b" }); assert.ok(C.M.subs.has("a"), "sent on: it is back"); assert.equal(C.M.subs.get("a").no, 1);
  fresh(); prompt(); for (let i = 0; i < 60; i++) back(spawn(null, "k" + i, "Explore", "j" + i), "k" + i); assert.equal(C.M.subs.size, 60); assert.equal(new Set([...C.M.subs.values()].map((s) => s.u.toFixed(3) + s.v.toFixed(3))).size, 60);
  pre("k40", "Read", { file_path: "/r/a" }); t += 5; for (let i = 0; i < 40; i++) ev("SubagentStop", "k" + i); for (let i = 0; i < 30; i++) A.leave(t + 60); const left = [...C.M.subs.values()]; assert.equal(left.length, 20); assert.equal(left.filter((s) => s.k === 1).length, 18, "the small ones take the places that are free again"); assert.ok(C.M.subs.get("k40").k < 1, "not in the middle of a call"); assert.ok(left.every((s) => s.route));
});
