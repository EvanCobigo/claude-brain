// Tests of the chip view's comparison of two sessions (slot `compare` in relay/src/chip.html), in a vm with a do-nothing DOM.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load() {
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8");
  const src = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const timers = [];   // the stopwatch below stands still: on a busy machine a session is loaded in slices, and these tests would read it half loaded
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout(f) { timers.push(f); }, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date, Math, console, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ ...MODS.find((m) => m.id === 'compare')._, sessions, addRow, show, EV_CAP, get M() { return M; }, get cur() { return cur; }, reset() { sessions.clear(); cur = null; M = newModel(null); } })", ctx);
  return Object.assign(api, { timers });
}
const C = load(), plain = (x) => JSON.parse(JSON.stringify(x)), T = 1_800_000_000;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m || ""} ${a} != ${b}`);
const maker = (id) => { const rows = [], add = (dt, hook_event_name, extra = {}) => rows.push({ seq: rows.length + 1, ts: T + dt, event: { session_id: id, cwd: "/r", hook_event_name, ...extra } }); return { rows, add }; };
let n = 0;
const call = (s, at, secs, tool_name, tool_input, tool_response = {}, error, extra = {}) => { const o = { tool_use_id: "t" + n++, tool_name, tool_input, ...extra }; s.add(at, "PreToolUse", o); s.add(at + secs, error ? "PostToolUseFailure" : "PostToolUse", { ...o, ...(error ? { error } : { tool_response }) }); };
const usage = (s, at, id, u = {}, extra = {}) => s.add(at, "Usage", { message_id: id, model: "claude-opus-5-5", input: 100, output: 50, cache_read: 800, cache_write_5m: 100, ...u, ...extra });

function sample(id = "aaaaaa-1") {
  const s = maker(id); s.add(0, "SessionStart", { source: "startup" });
  s.add(10, "UserPromptSubmit", { prompt: "SECRET words of mine" }); usage(s, 11, "m1"); usage(s, 11, "m1"); s.add(11, "Usage", { message_id: "x", model: "<synthetic>", input: 5 });
  call(s, 12, 3, "Read", { file_path: "/r/a.rs" });
  call(s, 16, 2, "Edit", { file_path: "/r/a.rs", old_string: "x", new_string: "y" }, { structuredPatch: [{ lines: ["+1", "+2", "-3", " 4"] }] });
  call(s, 20, 30, "Bash", { command: "cargo test" }, null, "test result: FAILED. 4 passed; 1 failed; 0 ignored");
  call(s, 60, 20, "Bash", { command: "cargo test" }, { stdout: "test result: ok. 5 passed; 0 failed; 0 ignored" });
  call(s, 85, 1, "Bash", { command: "git add a.rs && git commit -m x" }, { stdout: "[main abc1234] x\n 1 file changed" });
  s.add(88, "SubagentStart", { agent_id: "g1", agent_type: "Explore" }); call(s, 89, 1, "Grep", { pattern: "x" }, { filenames: ["/r/b.rs"] }, null, { agent_id: "g1" }); usage(s, 91, "m2", {}, { agent_id: "g1" }); s.add(92, "SubagentStop", { agent_id: "g1" });
  s.add(93, "Typed", { text: "SECRET reply" }); s.add(100, "Stop");
  s.add(36000, "UserPromptSubmit", { prompt: "more" }); usage(s, 36001, "m3"); s.add(36020, "Stop"); return s;
}

test("sessionStats counts one session: time in turns, tokens by type, calls, tests, files, lines, commits, subagents", () => {
  const s = C.sessionStats(sample().rows, T + 40000);
  assert.equal(s.start, T); assert.equal(s.worked, 110, "90 s and 20 s; the ten idle hours don't count"); assert.equal(s.turns, 2); assert.equal(s.prompts, 2); assert.equal(s.state, "between");
  assert.deepEqual([s.input, s.output, s.cacheRead, s.cacheWrite, s.tokens], [300, 150, 2400, 300, 3150]);
  near(s.cost, 3 * (100 * 4 + 50 * 20 + 800 * .2 + 100 * 4 * 1.25) / 1e6); near(s.perPrompt, s.cost / 2); near(s.cacheShare, .8);
  assert.equal(s.calls, 6); assert.deepEqual([s.kinds.read, s.kinds.write, s.kinds.shell, s.kinds.search], [1, 1, 3, 1]); assert.equal(Object.values(s.kinds).reduce((a, b) => a + b), s.calls);
  assert.equal(s.failures, 1); near(s.failRate, 1 / 6); assert.deepEqual([s.testsPass, s.testsFail, s.testRuns], [5, 0, 2], "the last run");
  assert.deepEqual([s.filesRead, s.filesChanged, s.added, s.removed, s.unsized], [1, 1, 2, 1, 0]); assert.equal(s.commits, 1); assert.equal(s.subagents, 1);
  assert.deepEqual(plain(s.slow.map((c) => c.secs)), [30, 20, 3, 2, 1]); assert.equal(s.part, "");
});
test("the numbers agree with the page's own model, whether a session is shown or read on the side", () => {
  C.reset(); for (const r of sample("one").rows) C.addRow(r, false); for (const r of sample("two").rows.slice(0, 12)) C.addRow(r, false);
  C.show("one"); const shown = C.statsFor("one").s, m = C.M;
  assert.equal(shown.tokens, m.tokens); assert.equal(shown.cost, m.cost); assert.equal(shown.prompts, m.prompts); assert.equal(shown.input + shown.output + shown.cacheRead + shown.cacheWrite, m.tokens);
  assert.equal(shown.commits, [...m.ext.life.branches.values()].reduce((a, b) => a + b.total, 0)); assert.equal(m.acts.filter((a) => a.st === "fail").length, shown.failures);
  C.statsFor("two"); while (C.timers.length) { const t = C.timers.shift(); if (t.name === "pump") t(); }
  const side = C.statsFor("two").s; assert.equal(C.M, m, "the board's model is untouched"); assert.equal(m.log.length, 3);
  C.show("two"); const now = C.statsFor("two").s; for (const x of [side, now]) delete x.part; assert.deepEqual(plain(side), plain(now));
});
test("a session read on the side follows new events, and is read again when old ones were dropped", () => {
  const s = sample("x"), rows = s.rows, ses = { events: rows, off: 0 }, r = C.reader(ses); C.readSome(r, Infinity); s.add(36100, "UserPromptSubmit", { prompt: "again" }); usage(s, 36101, "m9"); C.readSome(r, Infinity);
  assert.deepEqual(plain(C.statsBy(r, T + 36102)), plain(C.sessionStats(rows, T + 36102)));
  assert.equal(C.statsBy(r, T + 36102).state, "running");
  ses.off = rows.length - 1; rows.splice(0, ses.off); C.readSome(r, Infinity); assert.equal(C.statsBy(r, T + 36102).calls, 6, "what it has counted stays"); assert.equal(C.statsBy(r, T + 36102).part, "");
  const late = C.reader({ events: rows, off: 0 }); late.ses.off = 40; C.readSome(late, Infinity); assert.equal(C.statsBy(late, T + 36102).part, "cap");
});
test("waits: a permission until its call returns, a question until it is answered, overlaps once", () => {
  const s = maker("w"), perm = { tool_name: "Bash", tool_input: { command: "npm publish" } }; s.add(0, "UserPromptSubmit", { prompt: "x" });
  s.add(10, "PreToolUse", { ...perm, tool_use_id: "p" }); s.add(10, "PermissionRequest", perm); s.add(10.2, "Notification", { notification_type: "permission_prompt" }); s.add(11, "PreToolUse", { tool_name: "Read", tool_input: { file_path: "/r/a" }, tool_use_id: "q" }); s.add(12, "PostToolUse", { tool_name: "Read", tool_use_id: "q" }); s.add(40, "PostToolUse", { ...perm, tool_use_id: "p" });
  s.add(50, "PreToolUse", { tool_name: "AskUserQuestion", tool_input: {}, tool_use_id: "a" }); s.add(50, "PermissionRequest", { tool_name: "AskUserQuestion" });
  let x = C.sessionStats(s.rows, T + 1850); assert.equal(x.state, "waiting"); assert.equal(x.waited, 1830, "an open wait counts on"); assert.equal(x.worked, 1850);
  s.add(80, "PostToolUse", { tool_name: "AskUserQuestion", tool_use_id: "a" }); x = C.sessionStats(s.rows, T + 90); assert.equal(x.waits, 2); assert.equal(x.waited, 60); assert.ok(!x.slow.some((c) => /Ask/.test(c.text))); assert.equal(x.slow[0].waited, true);
});
test("a turn that never ended stops counting once the session has gone quiet", () => {
  const s = maker("k"); s.add(0, "UserPromptSubmit", { prompt: "x" }); usage(s, 20, "a");
  assert.equal(C.sessionStats(s.rows, T + 60).worked, 60); let x = C.sessionStats(s.rows, T + 90000); assert.equal(x.worked, 320); assert.equal(x.state, "quiet");
  s.add(90000, "UserPromptSubmit", { prompt: "y" }); s.add(90010, "Stop"); assert.equal(C.sessionStats(s.rows, T + 90020).worked, 330);
});
test("what isn't known is a dash, never 0: an empty session, no usage, no tests, no line counts", () => {
  const e = C.sessionStats([], T); for (const [k, v] of Object.entries(e)) if (!["state", "model", "part", "kinds", "slow", "unsized"].includes(k)) assert.equal(v, null, k);
  const s = maker("z"); s.add(0, "SessionStart"); const z = C.sessionStats(s.rows, T); assert.equal(z.cost, null); assert.equal(z.failRate, null); assert.equal(z.testsPass, null); assert.equal(z.calls, 0);
  call(s, 1, 1, "Bash", { command: "sed -i s/a/b/ x.rs" }); const u = C.sessionStats(s.rows, T); assert.equal(u.filesChanged, 1); assert.equal(u.added, null); assert.match(C.partText(u), /1 change didn't say how many lines/);
  const r = C.rowsOf(z, null); assert.ok(r.every((x) => x.b === "—" && x.diff === "—" && x.wb == null || x.hide)); assert.equal(r.find((x) => x.key === "cost").a, "—");
});
test("a record that opens in the middle, reached the cap or is a week old says so", () => {
  const s = maker("m"); call(s, 0, 1, "Read", { file_path: "/r/a" }); assert.equal(C.sessionStats(s.rows, T + 5).part, "start"); assert.equal(C.sessionStats(s.rows, T + 5).turns, 1);
  const r = maker("r"); r.add(0, "SessionStart", { source: "resume" }); assert.equal(C.sessionStats(r.rows, T).part, "start");
  const o = maker("o"); o.add(0, "SessionStart"); assert.equal(C.sessionStats(o.rows, T + 7 * 86400).part, "old");
  const x = C.sessionStats(sample().rows, T + 40000, 9000); assert.equal(x.part, "cap"); assert.match(C.partText(x), /60,000/);
});
test("differences are stated plainly, B compared with A, and bars share one scale per group", () => {
  const A = C.sessionStats(sample().rows, T + 40000), B = { ...A, cost: A.cost + 1.2, failures: 4, worked: A.worked - 65, cacheShare: .7, calls: 3, added: 0, unsized: 0 }, by = Object.fromEntries(C.rowsOf(A, B).map((r) => [r.key, r]));
  assert.equal(by.cost.diff, "$1.20 more"); assert.equal(by.failures.diff, "3 more failures"); assert.equal(by.worked.diff, "1m 5s shorter"); assert.equal(by.cacheShare.diff, "10 points lower"); assert.equal(by.turns.diff, "the same"); assert.equal(by.calls.diff, "3 fewer calls");
  assert.equal(by.tokens.wa, 1); near(by.cacheRead.wa, 2400 / 3150); near(by.cacheShare.wa, .8); assert.equal(by.calls.wb, .5); assert.equal(by["k:web"].hide, true); assert.ok(!/better|worse|win/i.test(JSON.stringify(by)));
  assert.equal(Object.fromEntries(C.rowsOf(A, { ...A, unsized: 1 }).map((r) => [r.key, r])).added.diff, "not fully known");
  assert.ok(!/SECRET/.test(JSON.stringify([A, by])), "no prompt or reply words");
});
test("the default pair is the session on the board and the most recent other one; a pick stays", () => {
  C.reset(); const row = (id, ts) => C.addRow({ seq: 1, ts, event: { session_id: id, hook_event_name: "SessionStart" } }, false);
  row("a", T); C.show("a"); assert.equal(C.side(0), "a"); assert.equal(C.side(1), null); row("b", T + 1); row("c", T + 2); assert.equal(C.side(1), "c"); row("b", T + 9); assert.equal(C.side(1), "c", "doesn't jump about");
  C.show("c"); assert.deepEqual([C.side(0), C.side(1)], ["c", "b"]); C.pick[1] = "a"; assert.equal(C.side(1), "a"); C.pick[1] = "c"; assert.equal(C.side(1), "c", "the same twice is allowed"); C.pick[1] = null;
});
