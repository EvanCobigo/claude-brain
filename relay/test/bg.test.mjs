// Background commands: which ones go on after their call, and when they are over (the BACKGROUND COMMANDS block, the same in viewer.html and chip.html, and what each page makes of it).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { load as loadViewer, init, session } from "./harness.mjs";

const read = (f) => fs.readFileSync(new URL("../src/" + f, import.meta.url), "utf8"), block = (f) => (read(f).match(/\/\/ ---- BACKGROUND COMMANDS[\s\S]*?\/\/ ---- END BACKGROUND COMMANDS ----/) || [""])[0];
const V = loadViewer(), api = V.api; init(api);
function chip() {
  const src = read("chip.html").match(/<script>([\s\S]*)<\/script>/)[1], errors = [], clock = { t: 1e6 }; let n = 0, ms = 0;
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : k === "matches" ? false : stub()), apply: () => stub(), set: () => true }), D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, history: { replaceState() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, fetch: async () => ({}) });
  const C = vm.runInContext(src + "\n;({ ROOMS, addRow, show, frame, goInside, get M() { return M; } })", ctx); C.show("s");
  return { C, errors, feed: (rows) => { for (const [ts, e] of rows) { clock.t = Math.max(clock.t, 1e6 + ts); C.addRow({ seq: ++n, ts: 1e6 + ts, event: { session_id: "s", cwd: "/r", ...e } }, true); } }, step: (k) => { for (let i = 0; i < k; i++) { ms += 50; clock.t += .05; C.frame(ms); } } };
}
// a session as rows: bash(id, command, response, more input), each call 1 s after the last
function script() {
  let t = 100, n = 0; const L = [], ev = (hook_event_name, o = {}) => (L.push([t++, { hook_event_name, ...o }]), s);
  const s = { L, ev, tool: (tool_name, tool_input, r = {}, id = "u" + ++n) => ev("PreToolUse", { tool_name, tool_input, tool_use_id: id }).ev("PostToolUse", { tool_name, tool_input, tool_use_id: id, tool_response: r }), pre: (tool_name, tool_input, tool_use_id) => ev("PreToolUse", { tool_name, tool_input, tool_use_id }),
    bad: (command, error, id = "u" + ++n) => ev("PreToolUse", { tool_name: "Bash", tool_input: { command }, tool_use_id: id }).ev("PostToolUseFailure", { tool_name: "Bash", tool_input: { command }, tool_use_id: id, error }),
    bash: (command, r = { stdout: "", stderr: "" }, id) => s.tool("Bash", { command }, r, id), run: (command, task, id) => s.tool("Bash", { command, run_in_background: true }, task ? { stdout: "", backgroundTaskId: task } : {}, id),
    news: (...N) => ev("UserPromptSubmit", { prompt: N.map(([task, status, use]) => `<task-notification>\n<task-id>${task}</task-id>\n${use ? `<tool-use-id>${use}</tool-use-id>\n` : ""}${status ? `<status>${status}</status>\n` : ""}<summary>Background command "x" ended</summary>\n</task-notification>`).join("\n") }) };
  return s;
}
const inViewer = (s) => { const S = api.build(session(s.L)), L = S.layers.sets[1].nodes.filter((n) => n.bg && n.bg.end == null).map((n) => n.key.slice(3)); assert.equal(S.layers.bg.live.size >= L.length, true); return L; };
const inChip = (s) => { const c = chip(); c.feed(s.L); assert.deepEqual(c.errors, []); return [...c.C.M.ext.life.bg.values()].map((x) => x.name); };
const both = (title, make, want) => test(title, () => { const s = script(); make(s); assert.deepEqual([...inChip(s)].sort(), [...want].sort(), "chip"); assert.deepEqual([...inViewer(s)].sort(), [...want].sort(), "viewer"); });

test("both pages hold the same code", () => { assert.ok(block("viewer.html").length > 1000); assert.equal(block("chip.html"), block("viewer.html")); });
test("only a single & leaves a command running, and not one the line waits for or kills itself", () => {
  const f = V.get("bgNames"), is = (cmd, ...want) => assert.deepEqual([...f(cmd)], want, cmd);
  is("a &", "a"); is("a && b"); is("a 2>&1"); is("a &> x"); is("a |& b"); is("a & wait"); is("(a & b & wait); cat x"); is("echo 'x &'"); is('echo "x &"'); is("echo $((x & 1))"); is("a # b &"); is("cat <<E\nfoo &\nE\nls"); is("exec 3<&0"); is("curl 'http://x/?a=1&b=2'");
  is("(cd r && node dev.mjs > l 2>&1 & echo $! > relay.pid)", "node dev.mjs > l 2>&1"); is("nohup a &\nsleep 1; curl x", "nohup a"); is("{ a; b; } &", "b"); is("while true; do x; done &", "x"); is("a & b &", "a", "b");
  const g = (cmd) => f(cmd, true)[0]; assert.equal(g("cd r && npm test 2>&1 | grep -v ok; echo $?"), "npm test 2>&1"); assert.equal(g("npm run build && npm run dev"), "npm run dev"); assert.equal(g("sleep 9"), "sleep 9"); assert.equal(g("until curl x; do sleep 1; done"), "until curl x; do sleep 1; done");
  is("a & PID=$!; curl x; kill $PID"); is("a & b & kill $!", "a"); is("trap 'kill $!' EXIT; b"); is("for i in 1 2; do a $i & done; wait");
});
both("a command that was moved to the background while it ran is there, and its notice ends it", (s) => s.bash("npm test", { stdout: "", stderr: "", backgroundTaskId: "b1", backgroundedToDeliverMessage: true }).bash("npm run slow", "Command was moved to the background (ID: b2) so that a message could be read.").news(["b2", "completed"]), ["npm test"]);
both("a command's own output that speaks of the background starts nothing", (s) => s.bash("cat notes", "notes\nCommand running in background with ID: b7").bash("cat notes", { stdout: "Command was moved to the background (ID: b8)" }), []);
both("a command stopped by its time limit goes on in the background", (s) => s.bash("npm run e2e", "Command did not complete within its 120s timeout and was moved to the background (ID: b9). Output is being written to: /tmp/x"), ["npm run e2e"]);
both("one prompt may tell of several ends, and a notice without a status is no end", (s) => s.run("a1", "b1").run("a2", "b2").run("a3", "b3").run("a4", "b4").news(["b1", "completed"], ["b2", "failed"]).news(["b3", ""]).ev("TaskNews", { task_id: "b4", status: "killed" }).news(["b4", "killed"]), ["a3"]);
both("a notice also finds its command by the id of the call", (s) => s.run("a1", "", "call1").run("a2", "", "call2").news(["b1", "completed", "call1"]), ["a2"]);
both("an end that is heard before the answer to the call still counts", (s) => s.pre("Bash", { command: "a1", run_in_background: true }, "c").news(["b1", "completed"]).ev("PostToolUse", { tool_name: "Bash", tool_input: { command: "a1", run_in_background: true }, tool_use_id: "c", tool_response: { backgroundTaskId: "b1" } }), []);
both("stopping an agent, or a task nobody knows, ends no command", (s) => s.run("a1", "b1").run("a2").bash("srv &").tool("TaskStop", { task_id: "agent77" }, { task_id: "agent77" }).tool("TaskStop", { task_id: "b1" }), ["a2", "srv"]);
both("a stop that failed ends nothing", (s) => s.run("a1", "b1").pre("TaskStop", { task_id: "b1" }, "x").ev("PostToolUseFailure", { tool_name: "TaskStop", tool_input: { task_id: "b1" }, tool_use_id: "x", error: "no" }), ["a1"]);
both("TaskOutput ends it only when its state says so, not when its output does", (s) => s.run("a1", "b1").run("a2", "b2").run("a3", "b3").tool("TaskOutput", { task_id: "b1" }, { retrieval_status: "success", task: { task_id: "b1", status: "completed", exitCode: 0 } }).tool("TaskOutput", { task_id: "b2" }, { retrieval_status: "timeout", task: { status: "running", output: '{"status":"completed"}' } }).tool("TaskOutput", { task_id: "b3" }, "<status>running</status>\n<output><status>completed</status></output>"), ["a2", "a3"]);
both("pkill ends every command it fits and no other", (s) => s.bash("node srv.mjs 1 &").bash("node srv.mjs 2 &").bash("python web.py &").bash("pkill -f srv.mjs"), ["python web.py"]);
both("pkill without -f looks at the program only", (s) => s.bash("python node.py &").bash("node x.mjs &").bash("pkill node"), ["python node.py"]);
both("a process number ends its own command: printed, or kept in a file", (s) => s.bash("node a.mjs & echo $!", { stdout: "4242\n" }).bash("node b.mjs & echo $! > b.pid").bash("node c.mjs & echo $! > c.pid").bash("kill 4242").bash("kill $(cat /tmp/b.pid)"), ["node c.mjs"]);
both("a port ends the command that names it", (s) => s.bash("serve --port 3000 &").bash("serve --port 3001 &").bash("kill -9 $(lsof -ti:3000)"), ["serve --port 3001"]);
both("an unknown process number ends nothing while it could be several", (s) => s.bash("a1 &").bash("a2 &").bash("kill 999").run("a3", "b3"), ["a1", "a2", "a3"]);
both("a line that fails leaves its server running, a refused or cut one does not", (s) => s.bad("srv & curl x", "Exit code 7").bad("other & ls", "The user doesn't want to proceed").run("a1", "b1"), ["srv", "a1"]);
both("background agents are not commands", (s) => s.tool("Agent", { description: "look & see", run_in_background: true }, { isAsync: true, status: "async_launched", agentId: "a5" }), []);
both("a monitor runs until its notice", (s) => s.tool("Monitor", { command: "tail -f x.log" }, { taskId: "m1" }).tool("Monitor", { command: "watch y" }, { taskId: "m2" }).news(["m1", ""]).news(["m2", "completed"]), ["tail -f x.log"]);
both("nothing is left when the session ends or starts anew", (s) => s.run("a1", "b1").bash("srv &").ev("SessionEnd").ev("SessionStart", { source: "resume" }), []);
both("many commands at once: all are there", (s) => { for (let i = 0; i < 40; i++) s.run(`npm run --workspace packages/a-very-long-name dev -- ${i}`, "b" + i); }, Array.from({ length: 40 }, (_, i) => `npm run --workspace packages/a-very-long-name dev -- ${i}`));
test("an only candidate for a kill by an unknown number is ended as a guess", () => {
  const f = V.get("({ bgStep, bgNew })"), B = f.bgNew(), go = (e, ts) => f.bgStep(B, e, ts, null), T = (k, command, id) => go({ hook_event_name: k, tool_name: "Bash", tool_input: { command }, tool_use_id: id, tool_response: {} }, 1);
  T("PreToolUse", "srv &", "a"); T("PostToolUse", "srv &", "a"); T("PreToolUse", "kill 99", "b"); const o = T("PostToolUse", "kill 99", "b"); assert.equal(o.off.length, 1); assert.equal(o.off[0].guess, true); assert.equal(B.live.size, 0);
});
test("chip: ring, fan and engine room let go of a finished command, and more than six have a fan each", () => {
  const { C, errors, feed, step } = chip(); C.goInside(true); step(10); const s = script(); for (let i = 0; i < 9; i++) s.run("serve" + i, "b" + i); feed(s.L); step(100); const F = () => C.M.ext.factory.fans; assert.equal(F().length, 9);
  const t = script(); t.news(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ["b" + i, "completed"])); feed(t.L.map(([ts, e]) => [ts + 100, e])); step(200); assert.equal(F().length, 1); assert.equal(F()[0].x.name, "serve8"); assert.equal(C.ROOMS.get("shell").engines.bgs().length, 1); assert.match(JSON.stringify(C.M.ext.factory.log.bg), /finished/); assert.deepEqual(errors, []);
});
test("viewer: the node of a finished command leaves the picture, and comes back when it is started again", () => {
  const s = script(); s.run("npm run dev", "b1").news(["b1", "completed"]); const S = api.build(session(s.L)), n = S.layers.sets[1].nodes.find((x) => x.bg), left = V.get("leftAt"); assert.ok(n.bg.end != null); assert.equal(left(n, n.bg.end), 0); assert.ok(left(n, n.bg.end + 60) >= 1);
  s.run("npm run dev", "b2"); const S2 = api.build(session(s.L)), m = S2.layers.sets[1].nodes.find((x) => x.bg); assert.equal(m.bg.end, null); assert.equal(left(m, 1e9), 0);
});
test("viewer: a test run that goes on in the background has not passed yet", () => { const s = script(); s.bash("cargo test", { stdout: "", backgroundTaskId: "b1" }).bash("npm test", { stdout: "2 passed" }); assert.deepEqual([...api.build(session(s.L)).tests].map((t) => t.ok), [null, true]); });
