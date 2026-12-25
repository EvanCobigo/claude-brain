// The Claude scene's data: delegation(S, now) in viewer.html (who does what), the lane order, the time bar and the page's own rules.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load, session, init } from "./harness.mjs";

const D = load(), api = D.api; init(api);
const [delegation, laneOrder, barSpans, workOf, scPath, ctxOf] = ["delegation", "laneOrder", "barSpans", "workOf", "scPath", "ctxOf"].map((n) => D.get(n));
const HTML = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8");
const run = (pairs) => api.build(session(pairs)), plain = (x) => JSON.parse(JSON.stringify(x)), same = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);
const ev = (ts, kind, o = {}, ag) => [ts, { hook_event_name: kind, ...(ag ? { agent_id: ag, agent_type: o.agent_type || "Explore" } : {}), ...o }];
const pre = (ts, tool, input, id, ag) => ev(ts, "PreToolUse", { tool_name: tool, tool_input: input, tool_use_id: id }, ag);
const post = (ts, tool, id, ag, o = {}) => ev(ts, "PostToolUse", { tool_name: tool, tool_input: {}, tool_use_id: id, tool_response: {}, ...o }, ag);
const fail = (ts, tool, id, ag, error = "boom", o = {}) => ev(ts, "PostToolUseFailure", { tool_name: tool, tool_input: {}, tool_use_id: id, error, ...o }, ag);
const spawn = (ts, desc, id, by, kind = "Explore") => pre(ts, "Agent", { subagent_type: kind, description: desc, prompt: "the whole prompt" }, id, by);
const start = (ts, id, kind = "Explore", o = {}) => ev(ts, "SubagentStart", { agent_type: kind, ...o }, id);
const stop = (ts, id, msg = "Found it.") => ev(ts, "SubagentStop", { last_assistant_message: msg }, id);
const go = (ts = 100) => ev(ts, "UserPromptSubmit", { prompt: "Fix the parser" });
const st = (d) => Object.fromEntries(d.nodes.map((n) => [n.id, n.state]));

test("no subagents: Claude's own state follows its events", () => {
  same(st(delegation(run([]), 10)), { main: "idle" });
  const evs = [go()]; let M = delegation(run(evs), 103).main; assert.equal(M.state, "thinking"); assert.equal(M.since, 100);
  evs.push(pre(105, "Bash", { command: "cd /r/app && npm test" }, "b", null)); M = delegation(run(evs), 110).main;
  assert.equal(M.state, "working"); same(M.now, { tool: "Bash", work: "test", what: "npm test", since: 105, more: 0 }); assert.equal(M.since, 105);
  evs.push(ev(106, "PermissionRequest", { tool_name: "Bash" })); M = delegation(run(evs), 110).main; assert.equal(M.state, "waiting"); assert.equal(M.now.what, "npm test"); assert.equal(M.since, 106);
  evs.push(post(120, "Bash", "b")); assert.equal(delegation(run(evs), 121).main.state, "thinking");
  evs.push(ev(130, "Stop")); M = delegation(run(evs), 200).main; assert.equal(M.state, "finished"); assert.equal(M.ended, 130); assert.equal(M.secs, 30);
  evs.push(ev(140, "SessionEnd")); assert.equal(delegation(run(evs), 200).main.state, "ended");
  assert.equal(delegation(run([go(), pre(101, "Bash", { command: "ls" }, "x"), ev(102, "Interrupt")]), 200).main.state, "interrupted");
  assert.equal(delegation(run([go(), pre(101, "AskUserQuestion", { questions: [] }, "q")]), 105).main.state, "waiting");
});

test("one agent: task, parent, current action, files, failures, tokens and answer", () => {
  const evs = [go(), spawn(101, "Map the parser", "s1"), start(102, "a1"), pre(103, "Read", { file_path: "/r/src/a.rs" }, "r1", "a1"), post(104, "Read", "r1", "a1"),
    pre(105, "Edit", { file_path: "/r/src/a.rs", old_string: "x", new_string: "y" }, "e1", "a1"), post(106, "Edit", "e1", "a1"), pre(107, "Bash", { command: "cargo build" }, "b1", "a1"), fail(109, "Bash", "b1", "a1", "linker not found"),
    ev(109.5, "Usage", { model: "claude-opus-5-5", input: 1000, output: 100, message_id: "m1" }, "a1"), pre(110, "Grep", { pattern: "fn parse", path: "src" }, "g1", "a1")];
  let d = delegation(run(evs), 115), n = d.at.get("a1");
  assert.equal(n.no, 1); assert.equal(n.task, "Map the parser"); assert.equal(n.parent, "main"); assert.equal(n.state, "working"); same(n.now, { tool: "Grep", work: "search", what: "fn parse in src", since: 110, more: 0 });
  same(n.files, [{ path: "src/a.rs", reads: 1, edits: 1, last: 105 }]); assert.equal(n.fails.length, 1); assert.equal(n.fails[0].err, "linker not found"); assert.equal(n.calls, 4); assert.equal(n.tokens, 1100); assert.ok(n.usd > 0); assert.equal(n.answered, false);
  assert.equal(d.main.state, "delegating"); assert.equal(d.main.since, 101); assert.equal(d.live, 1); same(d.main.kids, ["a1"]);
  d = delegation(run([...evs, post(112, "Grep", "g1", "a1"), stop(120, "a1"), post(121, "Agent", "s1")]), 130); n = d.at.get("a1");
  assert.equal(n.state, "done"); assert.equal(n.answered, true); assert.equal(n.secs, 18); assert.equal(n.now, null); assert.equal(d.main.state, "thinking"); assert.equal(d.done, 1);
});

test("unknown stays unknown: an agent whose start was not seen has no task, parent or tokens", () => {
  const n = delegation(run([go(), pre(105, "Read", { file_path: "/r/a" }, "r", "ghost")]), 110).at.get("ghost");
  assert.equal(n.task, null); assert.equal(n.parent, null); assert.equal(n.under, "main"); assert.equal(n.tokens, null); assert.equal(n.usd, null);
});

test("parallel agents of one kind: the result (or the start) names the agent, so each keeps its own task", () => {
  const two = [go(), spawn(101, "first", "s1"), spawn(101.1, "second", "s2")];
  // started the other way round, put right by the background launch results
  const bg = (ts, id, ag) => post(ts, "Agent", id, null, { tool_response: { isAsync: true, status: "async_launched", agentId: ag } });
  let d = delegation(run([...two, start(102, "b"), start(102.1, "a"), bg(103, "s1", "a"), bg(103.1, "s2", "b")]), 110);
  assert.equal(d.at.get("a").task, "first"); assert.equal(d.at.get("b").task, "second"); assert.equal(d.at.get("a").bg, true);
  same(st(d), { main: "thinking", a: "thinking", b: "thinking" }, "launched in the background is not done");
  d = delegation(run([...two, start(102, "b", "Explore", { parent_tool_use_id: "s2" }), start(102.1, "a", "Explore", { parent_tool_use_id: "s1" })]), 110);
  assert.equal(d.at.get("a").task, "first"); assert.equal(d.at.get("b").task, "second");
  // no start event at all: the result makes the queued one the running agent
  d = delegation(run([go(), spawn(101, "first", "s1"), bg(102, "s1", "a")]), 110); assert.equal(d.at.get("a").task, "first"); assert.equal(d.nodes.length, 2);
  // an agent woken again takes no waiting task of another
  d = delegation(run([...two.slice(0, 2), start(102, "a"), stop(103, "a"), spawn(104, "later", "s3"), start(105, "a")]), 110); assert.equal(d.at.get("a").task, "first"); assert.equal(d.queued, 1);
});

test("nested agents: children under the agent that started them; lanes keep that order", () => {
  const evs = [go(), spawn(101, "outer", "s1"), start(102, "p"), spawn(103, "inner", "s2", "p", "Plan"), start(104, "c", "Plan"), spawn(105, "other", "s3"), start(106, "o")], S = run(evs), d = delegation(S, 110);
  assert.equal(d.at.get("c").parent, "p"); same(d.at.get("p").kids, ["c"]); assert.equal(d.at.get("p").state, "delegating"); assert.equal(d.at.get("c").state, "thinking");
  same(laneOrder(d, 110).lanes.map((l) => [l.n.id, l.depth, l.from]), [["p", 0, "main"], ["c", 1, "p"], ["o", 0, "main"]]);
  const e = delegation(run([...evs, stop(120, "p"), post(121, "Agent", "s1")]), 200); assert.equal(e.at.get("p").state, "done");
  assert.equal(e.at.get("c").state, "cut", "nobody waits for it once the agent above it is over"); same(laneOrder(e, 200).past.map((n) => n.id), ["p", "c"]);
});

test("a failed, a stopped and a queued agent, and one the turn's end cut off", () => {
  const two = [go(), spawn(101, "x", "s1"), start(102, "a")];
  assert.equal(st(delegation(run([...two, stop(110, "a", "Could not finish."), fail(111, "Agent", "s1")]), 120)).a, "failed", "also when its stop came first");
  assert.equal(delegation(run([...two, stop(110, "a", "Could not finish."), fail(111, "Agent", "s1")]), 120).at.get("a").answered, true);
  assert.equal(st(delegation(run([...two, fail(111, "Agent", "s1", null, "", { is_interrupt: true })]), 120)).a, "stopped");
  assert.equal(st(delegation(run([...two, ev(112, "Interrupt")]), 120)).a, "cut");
  const bg = [...two, post(103, "Agent", "s1", null, { tool_response: { isAsync: true, agentId: "a" } })];
  assert.equal(st(delegation(run([...bg, ev(112, "Stop")]), 120)).a, "thinking", "a background agent goes on after the turn"); assert.equal(st(delegation(run([...bg, ev(112, "SessionEnd")]), 120)).a, "cut");
  assert.equal(st(delegation(run([...bg, pre(113, "TaskStop", { task_id: "a" }, "k"), ev(114, "PostToolUse", { tool_name: "TaskStop", tool_input: { task_id: "a" }, tool_use_id: "k" })]), 120)).a, "stopped");
  const q = delegation(run([go(), spawn(101, "x", "s1")]), 120); same(st(q), { main: "delegating", "q:s1": "queued" }); assert.equal(q.queued, 1); assert.equal(q.at.get("q:s1").since, 101);
});

test("waiting for you belongs to the agent that asked, and another agent's event does not end it", () => {
  const evs = [go(), spawn(101, "x", "s1"), start(102, "a"), spawn(101.5, "y", "s2"), start(102.5, "b"), pre(103, "Bash", { command: "rm -r build" }, "k", "a"), ev(104, "PermissionRequest", { tool_name: "Bash" }, "a"), pre(105, "Read", { file_path: "/r/a" }, "r", "b")];
  const d = delegation(run(evs), 110); assert.equal(d.at.get("a").state, "waiting"); assert.equal(d.at.get("a").since, 104); assert.equal(d.at.get("b").state, "working"); assert.equal(d.main.state, "delegating"); assert.equal(d.waiting, 1);
  assert.equal(delegation(run([...evs, post(112, "Bash", "k", "a")]), 113).at.get("a").state, "thinking");
  const no = delegation(run([...evs, ev(112, "PermissionDenied", { tool_name: "Bash", tool_use_id: "k" }, "a")]), 113).at.get("a"); assert.equal(no.state, "thinking"); assert.equal(no.log[0].denied, true, "a call you refused is over, and not a failure"); assert.equal(no.fails.length, 0);
});

test("a quiet agent says so, but not while it waits for you or for its own agents", () => {
  const evs = [go(), spawn(101, "x", "s1"), start(102, "a"), pre(103, "Bash", { command: "sleep 999" }, "k", "a")], d = delegation(run(evs), 400);
  assert.equal(d.at.get("a").quiet, 297); assert.equal(d.main.quiet, 0); assert.equal(delegation(run(evs), 150).at.get("a").quiet, 0);
  assert.equal(delegation(run([...evs, ev(104, "PermissionRequest", {}, "a")]), 400).at.get("a").quiet, 0);
});

test("eighteen at once: all get a lane and a number of their own; a finished one lingers, then folds", () => {
  const evs = [go()]; for (let i = 0; i < 18; i++) evs.push(spawn(101 + i * .1, "job " + i, "s" + i), start(101.05 + i * .1, "w" + i));
  let d = delegation(run(evs), 110), o = laneOrder(d, 110); assert.equal(o.lanes.length, 18); assert.equal(new Set(o.lanes.map((l) => l.n.no)).size, 18); assert.equal(d.live, 18); assert.ok(d.axis.t0 < 101.05 && d.axis.t1 === 110);
  evs.push(stop(120, "w3"), post(120.1, "Agent", "s3")); const S = run(evs);
  d = delegation(S, 130); assert.equal(laneOrder(d, 130).lanes.length, 18); d = delegation(S, 150); o = laneOrder(d, 150); assert.equal(o.lanes.length, 17); same(o.past.map((n) => n.id), ["w3"]);
});

test("files: a worktree's copy of a file is the project's file; a failed edit changed nothing", () => {
  const d = delegation(run([go(), pre(101, "Read", { file_path: "/r/.claude/worktrees/agent-1/src/a.rs" }, "a"), post(102, "Read", "a"), pre(103, "Edit", { file_path: "/r/src/a.rs" }, "b"), fail(104, "Edit", "b")]), 110);
  same(d.main.files, [{ path: "src/a.rs", reads: 1, edits: 0, last: 101 }]);
});

test("kinds of work, the time bar and long paths", () => {
  same(["Edit", "Read", "Grep", "WebFetch", "mcp__x__y", "Task", "TodoWrite", "AskUserQuestion"].map((tool) => workOf({ tool })), ["edit", "read", "search", "web", "tool", "agent", "plan", "ask"]);
  const c = (tool, start, end) => ({ tool, start, end });
  same(barSpans([c("Bash", 0, 10), c("Bash", 5, 20), c("Bash", 50, 50.01), c("Read", 90, null), c("Read", 200, 201)], 0, 100, 100), { run: [[0, 200], [500, 502]], read: [[900, 1000]] });
  const many = barSpans(Array.from({ length: 5000 }, (_, i) => c("Bash", i, i + .5)), 0, 5000, 5000); assert.ok(many.run.length <= 500, "never more shapes than the bar has room for");
  const p = scPath("src/routes/a/very/deeply/nested/folder/with/long/names/handler.ts", 46); assert.ok(p.length <= 46 && p.startsWith("src/…/") && p.endsWith("/handler.ts"), p); assert.equal(scPath("a/b.ts"), "a/b.ts");
});

test("the context meter follows the header's rule", () => {
  const S = (model, ctx, cmp = []) => ({ mainModel: model, context: ctx, compactions: cmp });
  assert.equal(ctxOf(S("m", [])), null); assert.equal(ctxOf(S("m", [[1, 5e4]])).win, 2e5); assert.equal(ctxOf(S("m[1m]", [[1, 5e4]])).win, 1e6); assert.equal(ctxOf(S("m", [[1, 3e5]])).win, 1e6); assert.equal(ctxOf(S("m", [[1, 1e5]], [2])).used, 0);
});

test("the page: a whole prompt or answer never reaches the scene, everything from events is escaped", () => {
  const long = "word ".repeat(200), d = delegation(run([go(), spawn(101, "x", "s1"), start(102, "a"), stop(103, "a", long), post(104, "Agent", "s1")]), 110); assert.ok(d.at.get("a").answered); assert.ok(!JSON.stringify(plain(d.nodes)).includes("word word"), "no words of an answer"); assert.ok(!JSON.stringify(plain(d.nodes)).includes("the whole prompt"));
  const block = HTML.slice(HTML.indexOf("// ==== CLAUDE SCENE ===="), HTML.indexOf("// ==== END CLAUDE SCENE ====")); assert.ok(block.length > 1000); assert.ok(!/ on(click|load|error|key\w+)=/.test(block), "no inline handlers (CSP)"); assert.ok(!/S\.msgs/.test(block), "messages stay in the conversation panel");
});

// ---------- ends: Claude Code's own notice of a finished background agent, late and repeated events, and the leaving of a finished one
const notice = (id, status, tool, res = "words of the answer") => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<output-file>/tmp/x</output-file>\n${status ? `<status>${status}</status>\n` : ""}<summary>Agent "x" finished</summary>\n<result>${res}</result>\n</task-notification>`;
const told = (ts, ...a) => ev(ts, "UserPromptSubmit", { prompt: notice(...a) }), launched = (ts, tool, id) => post(ts, "Agent", tool, null, { tool_response: { isAsync: true, status: "async_launched", agentId: id } });
test("taskNews reads Claude Code's notices, all of them, and nothing that only speaks of one", () => {
  const f = D.get("taskNews"); same({ ...f(notice("a1", "completed", "t1")), all: 0 }, { id: "a1", status: "completed", tool: "t1", all: 0 });
  same(f(notice("a1", "completed", "t1", "it says <status>failed</status>") + "\n" + notice("b2", "failed", "t2")).all, [{ id: "a1", status: "completed", tool: "t1" }, { id: "b2", status: "failed", tool: "t2" }]);
  assert.equal(f(notice("a1", "completed", "t1").slice(0, 150)).id, "a1", "cut short by the collector"); assert.equal(f(notice("m", "", "t")).status, "");
  for (const x of ["", null, "why does <task-notification>\n<task-id>a</task-id> come late?", "<task-notification>empty</task-notification>"]) assert.equal(f(x), null);
});
test("a background agent whose own end was missed ends with the notice, by its id or by the call that started it; the notice is no prompt of yours", () => {
  const base = [go(), spawn(101, "x", "s1"), start(101.1, "a"), launched(101.2, "s1", "a"), pre(102, "Read", { file_path: "/r/a" }, "r", "a"), post(103, "Read", "r", "a"), ev(104, "Stop")];
  assert.equal(st(delegation(run(base), 110)).a, "thinking");
  for (const [id, how, want] of [["a", "completed", "done"], ["other", "completed", "done"], ["a", "failed", "failed"], ["a", "killed", "stopped"], ["a", "running", "thinking"], ["a", "", "thinking"]]) {
    const S = run([...base, told(120, id, how, "s1")]), d = delegation(S, 121); assert.equal(st(d).a, want, how); if (want !== "thinking") assert.equal(d.at.get("a").ended, 120);
    assert.equal(S.prompts.length, 1); assert.equal(S.goals.length, 1); assert.equal(S.msgs.length, 1); assert.equal(d.main.state, "thinking", "Claude was woken by it"); assert.ok(!JSON.stringify(plain(S.ticker)).includes("task-notification"));
  }
  const S = run([...base, ev(119, "TaskNews", { task_id: "a", status: "completed", tool_use_id: "s1" })]); assert.equal(st(delegation(S, 121)).a, "done"); assert.equal(delegation(S, 121).main.state, "finished", "only the prompt wakes Claude");
});
test("ends that come twice, late or after a new start: the first counts, a restarted agent goes on, an unknown one is not made up", () => {
  const base = [go(), spawn(101, "x", "s1"), start(101.1, "a"), launched(101.2, "s1", "a"), stop(110, "a")];
  let S = run([...base, stop(111, "a"), told(112, "a", "completed", "s1"), ev(113, "Usage", { message_id: "m", model: "claude-opus-5-5", input: 5, output: 5 }, "a")]); assert.equal(delegation(S, 120).at.get("a").ended, 110); assert.equal(st(delegation(S, 120)).a, "done");
  S = run([...base, pre(115, "Read", { file_path: "/r/a" }, "r", "a"), told(116, "a", "completed", "s1")]); assert.equal(st(delegation(S, 120)).a, "working", "the notice was of its first run");
  S = run([...base, told(111, "a", "killed", "s1"), pre(115, "Read", { file_path: "/r/a" }, "r", "a")]); assert.equal(st(delegation(S, 120)).a, "working", "sent on after it was stopped");
  assert.deepEqual(Object.keys(st(delegation(run([go(), stop(105, "ghost")]), 110))), ["main"]);
});
test("a finished subagent fades and leaves the picture in every view; one that runs or that you picked stays", () => {
  const [webIndex, netState, stepAgents] = ["webIndex", "netState", "stepAgents"].map((n) => D.get(n)), S = run([go(), spawn(101, "x", "s1"), start(101.1, "a"), launched(101.2, "s1", "a"), spawn(102, "y", "s2"), start(102.1, "b"), launched(102.2, "s2", "b"), stop(110, "a")]);
  const at = (t) => { S.phys = S.phys || new Map(); const X = webIndex(S); stepAgents(S, X, netState(S), t); return X.ags.map((q) => [q.id, q.fade]); };
  same(at(112), [["a", 1], ["b", 1]]); const mid = at(132); assert.equal(mid.length, 2); assert.ok(mid[0][1] > 0 && mid[0][1] < 1); same(at(200), [["b", 1]]); same(at(20000).map((q) => q[0]), ["b"]);
  D.get('(selAgent = "a", 0)'); try { same(at(200).map((q) => q[0]), ["a", "b"]); } finally { D.get("(selAgent = null, 0)"); } assert.equal(delegation(S, 200).done, 1, "the panels keep it");
});
