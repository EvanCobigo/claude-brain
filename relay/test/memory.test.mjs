// The notes the relay keeps of each session (src/memory.mjs): the same counts as the viewer's, nothing twice, nothing it should not hold.
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../src/store.mjs";
import { Memory, fresh, goalLine, listNotes, sqlNotes, step, ASK_CHARS, FOLD_EVERY, GO_ON } from "../src/memory.mjs";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const sqlite = await import("node:sqlite").catch(() => null), skip = sqlite ? false : "needs node:sqlite";
function sqlDb() {
  const d = new sqlite.DatabaseSync(":memory:"), log = [];
  const exec = (q, ...b) => { log.push(q); const st = d.prepare(q); if (!/^\s*SELECT/i.test(q)) { st.run(...b); return { toArray: () => [] }; } return { toArray: () => st.all(...b).map((r) => ({ ...r })), [Symbol.iterator]: () => st.iterate(...b) }; };
  const sql = { exec, log, d }; db.init(sql); return sql;
}
const T = 1_800_000_000, D = load(), V = D.api, price = D.get("price");
const note = (pairs, id = "s1") => { const N = fresh(id); for (const [ts, e] of pairs) step(N, ts, JSON.stringify({ ts, event: { session_id: id, cwd: "/r", ...e } })); return N; };
const ask = (prompt) => ({ hook_event_name: "UserPromptSubmit", prompt }), use = (o) => ({ hook_event_name: "Usage", model: "claude-opus-4-6", ...o });
const did = (command, r, kind = "PostToolUse", more = {}) => ({ hook_event_name: kind, tool_name: "Bash", tool_use_id: "t" + Math.random(), tool_input: { command }, tool_response: r, ...more });

test("memory: a note counts what the viewer counts", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const evs = genSession(seed, 900, { files: 50, odd: seed > 6 }), N = note(evs.map((e) => [e.ts, e.event])), s = V.newSession("s1"); s.events = evs.map((e) => ({ ...e })); const S = V.build(s), R = V.reportOf(S, S.last), b = N.b, F = Object.values(b.files);
    assert.equal(b.prompts, R.prompts, "prompts, seed " + seed); assert.equal(b.calls, evs.filter((e) => e.event.hook_event_name === "PreToolUse").length);
    assert.equal(b.commits.length, new Set(evs.filter((e) => e.event.hook_event_name === "PostToolUse" && /git commit/.test(e.event.tool_input?.command || "")).map((e) => V.commitOf(e.event.tool_response?.stdout)?.hash).filter(Boolean)).size, "commits, seed " + seed);
    assert.equal(b.use.reduce((x, u) => x + u[2] + u[3] + u[4] + u[5] + u[6], 0), R.tokens, "tokens, seed " + seed); assert.equal(N.h.tok.reduce((x, t) => x + t[1], 0), R.tokens);
    if (seed <= 6) { assert.equal(F.length, R.files, "files, seed " + seed); assert.equal(F.reduce((x, f) => x + f[1], 0), R.plus, "plus, seed " + seed); assert.equal(F.reduce((x, f) => x + f[2], 0), R.minus); }
    const last = S.goals.at(-1); if (last && !GO_ON.test(goalLine(last.prompt))) assert.equal(N.h.goal, goalLine(last.prompt));
  }
});

test("memory: what a note says of a session", () => {
  const N = note([[T, { hook_event_name: "SessionStart" }], [T + 1, ask("**Add** a login `page` <system-reminder>secret</system-reminder>\n```js\ncode()\n```  please")], [T + 2, { hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "/r/src/a.js", old_string: "a", new_string: "a\nb\n" } }],
    [T + 3, { hook_event_name: "PreToolUse", tool_name: "Write", agent_id: "x", tool_input: { file_path: "/r/src/b.js", content: "1\n2\n3" } }], [T + 4, did("npm test", { stdout: "3 passed" })], [T + 5, did("npm test", { stdout: "Test Suites: 1 failed\n1 failed, 2 passed" })], [T + 6, did("npm test", { stdout: "x" }, "PostToolUseFailure")],
    [T + 7, did('git commit -m "login"', { stdout: "[feat/login 0123456789] login\n 1 file" })], [T + 8, did('gh pr create --title "Login page"', { stdout: "https://github.com/o/r/pull/7" })], [T + 9, did("gh pr merge 7", { stdout: "" })],
    [T + 10, use({ message_id: "m", input: 1, output: 2, cache_read: 3, cache_write_5m: 4, cache_write_1h: 5 })], [T + 11, use({ message_id: "m", input: 1, output: 2 })], [T + 11, use({ model: "<synthetic>", input: 99 })], [T + 12, { hook_event_name: "Stop" }],
    [T + 20, ask("ok, go on")], [T + 21, ask("<task-notification>done</task-notification>")], [T + 25, { hook_event_name: "Limit" }], [T + 30, { hook_event_name: "SessionEnd" }]]), { h, b } = N;
  assert.equal(h.goal, "Add a login page please"); assert.deepEqual(b.asked, [[T + 1, "Add a login page please"]], "“ok, go on” says nothing about the work"); assert.equal(b.prompts, 2);
  assert.deepEqual(b.files, { "src/a.js": [1, 2, 1], "src/b.js": [1, 3, 0] }); assert.deepEqual(b.tests, [3, 1]); assert.equal(b.fails, 1); assert.equal(b.agents, 1);
  assert.deepEqual(b.commits, [[T + 7, "0123456", "login"]]); assert.equal(b.branch, "feat/login"); assert.deepEqual(b.prs, [["o/r", 7, "Login page", "merged"]]);
  assert.deepEqual(b.use, [[Math.floor(T / 3600), "claude-opus-4-6", 1, 2, 3, 4, 5]]); assert.deepEqual(h.tok, [[T / 300, 15]]); assert.deepEqual(h.lim, [T + 25]);
  assert.equal(h.ended, T + 30); assert.equal(h.root, "/r"); assert.equal(b.busy, 11 + 10); assert.deepEqual([h.first, h.last], [T, T + 30]);
  step(N, T + 40, JSON.stringify({ ts: T + 40, event: ask("more") })); assert.equal(h.ended, null, "a session that goes on has not ended"); assert.equal(h.turn, T + 40);
  assert.equal(goalLine("x".repeat(500)).length, ASK_CHARS);
});

test("memory: no reply, code, command or output is ever kept", () => {
  const evs = genSession(11, 600), S = "SECRETWORD"; const N = note(evs.map((e, i) => { const ev = JSON.parse(JSON.stringify(e.event)); if (ev.tool_response) ev.tool_response = { ...(typeof ev.tool_response === "object" ? ev.tool_response : {}), content: S, stderr: S }; if (ev.tool_input?.new_string) ev.tool_input.new_string += S; if (ev.tool_input?.content) ev.tool_input.content += S; if (ev.tool_input?.command) ev.tool_input.command += " # " + S; return [e.ts, ev]; }).concat([[T, { hook_event_name: "Typed", text: S }], [T, { hook_event_name: "Stop", last_assistant_message: S }]]));
  assert.ok(!JSON.stringify(N).includes(S));
});

test("memory: broken and odd events lose only themselves", () => {
  const N = fresh("s"); for (const b of ['{"ts":1,"event":{"hook_event_name":"PreToolUse","tool_name":7,"tool_input":"x"}}', '{"hook_event_name":"Stop"', '{"ts":1,"event":{"hook_event_name":"Usage","input":"x"}}', '{"ts":1,"event":{"hook_event_name":"PreToolUse","tool_name":"Edit","tool_input":{"file_path":"__proto__","new_string":5}}}', '{"ts":1,"event":{"hook_event_name":"PreToolUse","tool_name":"MultiEdit","tool_input":{"file_path":"a","edits":[null,3]}}}']) assert.doesNotThrow(() => step(N, 1, b), b);
  assert.equal(N.h.events, 5); assert.equal({}.edits, undefined);
});

for (const kind of ["sql", "list"]) test(`memory: ${kind}: folding in batches of any size gives the same notes, each event once`, { skip: kind === "sql" && skip }, () => {
  const evs = [...genSession(21, 500, { sid: "a", t0: T }), ...genSession(22, 400, { sid: "b", t0: T })].sort((x, y) => x.ts - y.ts), items = evs.map((e) => ({ ts: e.ts, event: e.event })), now = () => T + 2000;
  const make = () => { if (kind === "list") { const rows = []; return [new Memory({ store: listNotes(rows), now }), (add) => { for (const r of add) rows.push({ seq: rows.length + 1, ...r }); return add.length; }]; } const sql = sqlDb(); return [new Memory({ store: sqlNotes(sql), now }), (add) => db.append(sql, add, now()), sql]; };
  const [one, put1] = make(); put1(db.rowsFrom(items, now(), Infinity)); while (one.fold(5000).behind);
  const [two, put2] = make(); for (let i = 0; i < items.length; i += 7) { two.append(put2(db.rowsFrom(items.slice(i, i + 7), now(), Infinity))); if (i % 70 === 0) two.fold(3); }
  let s = JSON.parse(two.sessions()); while (s.behind) s = JSON.parse(two.sessions());
  assert.equal(two.notes(), one.notes()); assert.equal(two.sessions(), one.sessions()); assert.equal(s.head, items.length); assert.equal(s.sessions.length, 2); assert.equal(s.sessions.reduce((n, x) => n + x.events, 0), items.length);
  assert.equal(two.fold().behind, false); assert.equal(two.notes(), one.notes(), "nothing is counted twice");
});

test("memory: a relay that already holds events catches up in batches and says so meanwhile", { skip }, () => {
  const sql = sqlDb(), m = new Memory({ store: sqlNotes(sql), now: () => T }); db.append(sql, Array.from({ length: 9000 }, (_, i) => ({ ts: T, session: "s" + i % 3, body: JSON.stringify({ ts: T, event: { hook_event_name: "Stop" } }) })), T);
  const a = JSON.parse(m.sessions()); assert.equal(a.behind, true); assert.equal(a.head, 4000); m.append(1); const b = JSON.parse(m.sessions()); assert.equal(b.behind, false); assert.equal(b.head, 9000); assert.equal(b.sessions.reduce((n, x) => n + x.events, 0), 9000);
});

test("memory: an append folds only now and then, never scans the events, and never fails because of a note", { skip }, () => {
  const sql = sqlDb(), m = new Memory({ store: sqlNotes(sql), now: () => T }), rows = (n) => Array.from({ length: n }, () => ({ ts: T, session: "s", body: JSON.stringify({ ts: T, event: { hook_event_name: "Stop" } }) })); m.append(db.append(sql, rows(1), T));
  sql.log.length = 0; for (let i = 0; i < FOLD_EVERY - 1; i++) m.append(db.append(sql, rows(1), T)); assert.ok(!sql.log.some((q) => /notes/.test(q)));
  sql.log.length = 0; m.append(db.append(sql, rows(1), T)); const folds = sql.log.filter((q) => /FROM events|notes/.test(q) && /SELECT/.test(q)); assert.ok(folds.length);
  for (const q of folds.filter((q) => /FROM events/.test(q) && /body/.test(q))) assert.match(sql.d.prepare("EXPLAIN QUERY PLAN " + q).all(1, 1).map((r) => r.detail).join(";"), /USING INTEGER PRIMARY KEY/);
  m.store = { at() { throw new Error("x"); } }; const err = console.error; console.error = () => {}; try { m.due = FOLD_EVERY; m.append(1); } finally { console.error = err; }
});

test("memory: notes outlive their events, for as long as asked", { skip }, () => {
  const sql = sqlDb(); let t = T; const put = (s) => db.append(sql, [{ ts: t, session: s, body: JSON.stringify({ ts: t, event: { session_id: s, ...ask("work on " + s) } }) }], t), at = (days) => new Memory({ store: sqlNotes(sql), now: () => t, days }), ids = (x) => x.map((n) => n.session);
  put("old"); at().fold(); t += 30 * 86400; put("new"); let m = at();
  assert.deepEqual(ids(JSON.parse(m.sessions()).sessions), ["new"], "a session without events can't be opened"); assert.deepEqual(ids(JSON.parse(m.notes()).notes), ["new", "old"]); assert.equal(JSON.parse(m.notes()).notes[1].asked[0][1], "work on old");
  m = at("0"); m.fold(); assert.deepEqual(ids(JSON.parse(m.notes()).notes), ["new"], "MEMORY_DAYS 0: no longer than the events"); assert.equal(at("junk").keep, at().keep);
});
