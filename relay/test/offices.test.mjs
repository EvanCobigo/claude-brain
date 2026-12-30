// The offices the relay keeps (src/offices.mjs): one for each repository, for good; a wing for each session; a book for each file, with its history.
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../src/store.mjs";
import { Memory, listNotes, sqlNotes } from "../src/memory.mjs";
import { HOLD, Offices, PLACES, WAIT, bookPath, dirKey, filesIn, listOffices, sqlOffices, sqlPast } from "../src/offices.mjs";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const sqlite = await import("node:sqlite").catch(() => null), skip = sqlite ? false : "needs node:sqlite", T = 1_800_000_000, DAY = 86400;
function sqlDb() { const d = new sqlite.DatabaseSync(":memory:"), log = [], exec = (q, ...b) => { log.push(q); const st = d.prepare(q); if (!/^\s*SELECT/i.test(q)) { st.run(...b); return { toArray: () => [] }; } return { toArray: () => st.all(...b).map((r) => ({ ...r })), [Symbol.iterator]: () => st.all(...b)[Symbol.iterator]() }; }, sql = { exec, log }; db.init(sql); return sql; }
// a relay that gets events: say(session, seconds, event), see(open) → the building as a page would hold it
function relay(o = {}) {
  let now = T, seq = 0; const rows = [], notes = listNotes(rows), off = new Offices({ store: listOffices(), events: notes.after, now: () => now, ...o });
  return { rows, off, say(id, t, e) { now = Math.max(now, T + t); rows.push({ seq: ++seq, ts: T + t, session: id, body: JSON.stringify({ ts: T + t, event: { session_id: id, ...e } }) }); }, at(t) { now = T + t; },
    see(...open) { let b; do b = JSON.parse(off.view(0, open.map((n) => [n, 0]))); while (b.behind); b.of = Object.fromEntries(b.sessions.map((s) => [s.id, s])); b.live = b.offices.filter((q) => !q.gone); return b; } };
}
const begin = (R, id, t, cwd, git) => { R.say(id, t, { hook_event_name: "SessionStart", cwd }); if (git) R.say(id, t + .1, { hook_event_name: "Git", dirty: 0, ...git }); }, end = (R, id, t) => R.say(id, t, { hook_event_name: "SessionEnd" });
const use = (R, id, t, tool_name, tool_input, more) => R.say(id, t, { hook_event_name: "PreToolUse", tool_name, tool_input, ...more });

test("offices: a repository is known by itself: copies, worktrees and subfolders share one, others don't", () => {
  const R = relay(), git = (top, branch) => ({ repo: "github.com/o/r", top, branch });
  begin(R, "a", 0, "/home/x/r", git("/home/x/r", "main")); begin(R, "b", 1, "/tmp/copy-of-it", git("/private/tmp/copy-of-it", "main")); begin(R, "c", 2, "/home/x/r-tree/relay", git("/home/x/r-tree", "feat")); begin(R, "d", 3, "/home/x/other/r", { repo: "github.com/z/r", top: "/home/x/other/r", branch: "main" });
  begin(R, "e", 4, "/data/notes"); begin(R, "f", 5, "/data/notes/"); begin(R, "g", 6, "/data/else"); begin(R, "h", 7, "C:\\w\\R", git("C:/w/R", "x"));
  use(R, "a", 8, "Read", { file_path: "/home/x/r/relay/a.js" }); use(R, "c", 9, "Edit", { file_path: "/home/x/r-tree/relay/a.js", new_string: "x" }); use(R, "c", 10, "Bash", { command: "cat a.js ../README.md" }); use(R, "h", 11, "Write", { file_path: "C:\\w\\R\\relay\\a.js" });
  const b = R.see(1), o = (id) => b.of[id].o; assert.equal(new Set(["a", "b", "c", "h"].map(o)).size, 1); assert.equal(new Set(["a", "d", "e", "g"].map(o)).size, 4); assert.equal(o("e"), o("f")); assert.equal(b.live.length, 4); assert.deepEqual(b.live.map((q) => q.name).sort(), ["else", "notes", "r", "r"]);
  assert.equal(new Set(b.live.map((q) => q.at)).size, 4, "each has a place of its own");
  const books = b.books[1]; assert.deepEqual(books.map((q) => q.p).sort(), ["README.md", "relay/a.js"]); const a = books.find((q) => q.p === "relay/a.js"), who = Object.fromEntries(b.sessions.map((s) => [s.i, s.id]));
  assert.deepEqual(a.s.map((q) => [who[q[0]], q[1], q[4], q[5]]), [["a", "main", 1, 0], ["c", "feat", 1, 1], ["h", "x", 0, 1]], "one book, with who, on which branch, read and changed how often");
});

test("offices: without a word about the repository (older hooks) the folder says it, and nothing is lost when it is known later", () => {
  const R = relay(); begin(R, "a", 0, "/w/r"); use(R, "a", 1, "Edit", { file_path: "/w/r/x.js" }); R.say("a", 2, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "git commit -m y" }, tool_response: { stdout: "[main abc1234] y\n 1 file" } }); end(R, "a", 3);
  begin(R, "z", 4, "/v/r", { repo: "github.com/o/r", top: "/v/r", branch: "b" }); use(R, "z", 5, "Read", { file_path: "/v/r/k.js" }); use(R, "z", 5, "Read", { file_path: "/v/r/x.js" }); let b = R.see(1, 2); assert.notEqual(b.of.a.o, b.of.z.o); const id = b.of.z.o, was = b.books[id].map((q) => [q.p, q.k]);
  begin(R, "c", 10, "/w/r", { repo: "github.com/o/r", top: "/w/r", branch: "main" }); b = R.see(id); assert.equal(b.of.a.o, id); assert.equal(b.of.c.o, id); assert.equal(b.live.length, 1); for (const [p, k] of was) assert.equal(b.books[id].find((q) => q.p === p).k, k, "a book keeps its number"); assert.equal(b.books[id].find((q) => q.p === "x.js").s.length, 2); assert.deepEqual(b.commits[id].map((c) => [c.h, c.n, c.b]), [["abc1234", "y", "main"]]);
  const w = b.of.z.w; R.say("z", 11, { hook_event_name: "Git", repo: "github.com/q/w", top: "/v/other", branch: "m" }); b = R.see(); assert.equal(b.of.z.o, id, "a walk to another repository moves nobody"); assert.equal(b.of.z.w, w);
});

test("offices: a wing for each session at the same time, the lowest free one, and it is used again", () => {
  const R = relay(), g = (n) => ({ repo: "github.com/o/r", top: "/r", branch: n }), w = (id) => R.see().of[id].w;
  begin(R, "a", 0, "/r", g("main")); begin(R, "b", 10, "/r", g("feat")); begin(R, "c", 20, "/r", g("main")); assert.deepEqual([w("a"), w("b"), w("c")], [0, 1, 2]);
  end(R, "a", 30); begin(R, "d", 40, "/r", g("main")); assert.equal(w("d"), 0); assert.equal(w("b"), 1); begin(R, "a", 50, "/r", g("main")); assert.equal(w("a"), 3, "its own is taken: the next one"); end(R, "b", 60); begin(R, "b", 70, "/r"); assert.equal(w("b"), 1, "still free: its own again");
  for (let i = 0; i < 7; i++) begin(R, "m" + i, 100 + i, "/r", g("x" + i)); const b = R.see(), o = b.live[0]; assert.equal(new Set(b.sessions.filter((s) => s.ended == null).map((s) => s.w)).size, 11); assert.equal(o.more.length, 2, "more than four need a further place, six to each"); begin(R, "n", 200, "/n"); const c = R.see().live; assert.equal(new Set(c.flatMap((q) => [q.at, ...q.more])).size, 4);
  begin(R, "late", 200 + HOLD * 2, "/r", g("l")); assert.equal(w("late"), 0, "who was quiet for an hour holds none");
});

test("offices: a question keeps the wing", () => { const R = relay(); begin(R, "a", 0, "/r"); use(R, "a", 1, "AskUserQuestion", { questions: [] }); begin(R, "b", HOLD * 5, "/r"); assert.equal(R.see().of.b.w, 1); });

test("offices: the same events give the same building, in one go or one by one, and with a database", { skip }, () => {
  const R = relay(), S = sqlDb(), sqln = sqlNotes(S), mem = new Memory({ store: sqln, now: () => T + 9e4 }), Q = new Offices({ store: sqlOffices(S), events: sqln.after, notes: sqlPast(S, sqln.at), now: () => T + 9e4 }), one = relay();
  for (let i = 0; i < 12; i++) { const evs = genSession(i + 1, 160, { files: 12 }); for (const { event } of evs) { const e = { ...event, cwd: "/w/" + (i % 3) }; for (const X of [R, one]) X.say("s" + i, i * 7000 + X.rows.length % 50, e); if (one.rows.length % 37 === 0) one.see(1); } }
  const base = JSON.parse(new Offices({ store: listOffices(), events: (s, n) => R.rows.slice(s, s + n), now: () => T + 9e4 }).view(0, [[1, 0], [2, 0], [3, 0]])), a = R.see(1, 2, 3), b = one.see(1, 2, 3);
  db.append(S, R.rows.map((r) => ({ ts: r.ts, session: r.session, body: r.body })), T + 9e4); let c; do c = JSON.parse(Q.view(0, [[1, 0], [2, 0], [3, 0]])); while (c.behind);
  const key = (x) => JSON.stringify([x.offices.map((o) => [o.id, o.at, o.name, o.books]).sort(), x.sessions.map((s) => [s.id, s.o, s.w, s.b, s.last]).sort(), Object.entries(x.books).map(([o, l]) => [o, l.map((q) => [q.k, q.p, q.s]).sort((p, q) => p[0] - q[0])])]); assert.equal(key(a), key(base)); assert.equal(key(b), key(base)); assert.equal(key(c), key(base)); assert.ok(a.books[1].length > 5);
  assert.ok(mem); db.append(S, [{ ts: T, session: "q", body: "{}" }], T + 9e4); S.log.length = 0; Q.append(1); assert.equal(S.log.length, 0, "a few events are not worth a look"); Q.view(0, []); assert.ok(!S.log.some((q) => /FROM events/.test(q) && !/seq > \?/.test(q) && /SELECT/.test(q) && !/DELETE/.test(q)), "never a look through all events");
});

test("offices: sessions from before fill it from their notes, and nothing is counted twice", { skip }, () => {
  const S = sqlDb(), notes = sqlNotes(S), now = () => T + 20 * DAY, ev = (id, t, e) => ({ ts: T + t, session: id, body: JSON.stringify({ ts: T + t, event: { session_id: id, cwd: "/w/r", ...e } }) }), edit = (f) => ({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "/w/r/" + f, new_string: "x" } });
  const M = new Memory({ store: notes, now }), all = [ev("old", 0, edit("a.js")), ev("old", 1, { hook_event_name: "Git", branch: "m" }), ev("old", 2, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "git commit -m z" }, tool_response: "[m 1234567] z" }), ev("both", 5 * DAY, edit("a.js")), ev("both", 14 * DAY, edit("b.js")), ev("new", 15 * DAY, edit("a.js"))];
  S.exec("DELETE FROM events"); for (const r of all) S.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", r.ts, r.session, r.body); M.fold(); S.exec("DELETE FROM events WHERE ts < ?", T + 13 * DAY);
  const O = () => new Offices({ store: sqlOffices(S), events: notes.after, notes: sqlPast(S, notes.at), now }), see = (o) => { let b; do b = JSON.parse(o.view(0, [[1, 0]])); while (b.behind); return b; }, b = see(O()); assert.equal(b.offices.length, 1); assert.deepEqual(b.books[1].map((q) => [q.p, q.s.map((x) => x[5])]).sort(), [["a.js", [1, 1, 1]], ["b.js", [1]]]); assert.deepEqual(b.commits[1].map((c) => c.h), ["1234567"]);
  assert.deepEqual(see(O()).books, b.books, "a restart changes nothing"); S.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", T + 16 * DAY, "both", ev("both", 16 * DAY, edit("b.js")).body); assert.equal(see(O()).books[1].find((q) => q.p === "b.js").s[0][5], 2);
});

test("offices: places don't change, a folder's is given up in time, and a page only gets what changed", () => {
  const R = relay(), at = {}; for (let i = 0; i < PLACES; i++) begin(R, "r" + i, i, "/r" + i, { repo: "h/o/r" + i, top: "/r" + i, branch: "m" }); for (const o of R.see().live) at[o.name] = o.at; assert.deepEqual(Object.values(at), [...Array(PLACES).keys()]);
  begin(R, "again", 20 * DAY, "/r3", { repo: "h/o/r3", top: "/r3", branch: "m" }); let b = R.see(); assert.equal(b.live.find((o) => o.name === "r3").at, 3); begin(R, "new", 33 * DAY, "/new", { repo: "h/o/new", top: "/new", branch: "m" }); b = R.see(); assert.equal(b.live.find((o) => o.name === "new").at, 0, "a full building: the place of one quiet for a month"); assert.equal(b.live.find((o) => o.name === "r3").at, 3);
  const Q = relay(); begin(Q, "a", 0, "/tmp/a"); begin(Q, "b", 8 * DAY, "/tmp/b"); assert.equal(Q.see().live.find((o) => o.name === "b").at, 0); begin(Q, "a2", 8 * DAY + 1, "/tmp/a"); assert.equal(Q.see().live.find((o) => o.name === "a").at, 1);
  const v = JSON.parse(Q.off.view(0, [[1, 0]])).v; use(Q, "a2", 8 * DAY + 2, "Read", { file_path: "/tmp/a/x" }); const d = JSON.parse(Q.off.view(v, [[1, v]])); assert.deepEqual([d.offices.length, d.sessions.length, d.books[1].length], [1, 1, 1]); const n = JSON.parse(Q.off.view(d.v, [[1, d.v]])); assert.deepEqual([n.offices.length, n.sessions.length, n.books[1].length], [0, 0, 0]);
});

test("offices: every file the page shows has a book, by the same name", () => {
  const D = load(), V = D.api; for (const s of ["shSplit", "parseSeg", "flagsOf", "fileArg"]) assert.ok(D.get(s)); const E = {}; for (let seed = 1; seed < 7; seed++) {
    const evs = genSession(seed, 700, { files: 40 }), R = relay(), S = V.newSession("s1"); S.events = evs; for (const { event } of evs) R.say("s1", 0, { cwd: "/r", ...event }); const have = new Set(R.see(1).books[1].map((q) => q.p)), st = V.build(S); for (const n of st.layers.sets[1].nodes) if (n.key.startsWith("f:")) { assert.ok(have.has(n.key.slice(2)), n.key); E.some = true; } }
  assert.ok(E.some); for (const c of ["cat src/a.js && sed -i s/a/b/ b.py | tee c.md", "rm 'x y.js' z.ts", "cd relay; (npm test) > out.txt"]) assert.deepEqual([...filesIn(c).keys()], [...new Set(D.get("shSplit")(c).slice(0, 6).map(D.get("parseSeg")).filter((p) => p && p.prog !== "cd").flatMap((p) => [...p.files]))]);
});

test("offices: a path as the repository calls it", () => { for (const [r, t, p, q] of [["/a/r", "/a/r", "x.js", "x.js"], ["/a/r/s", "/a/r", "x.js", "s/x.js"], ["/a/r/s", "/a/r", "/a/r/y/x.js", "y/x.js"], ["/a/r/s", "/a/r", "../x.js", "x.js"], ["/a/r", "", "/a/r/x.js", "x.js"], ["/a/r", "/a/r", "/etc/x", "/etc/x"], ["C:\\a\\r", "C:/a/r", "c:\\a\\r\\x.js", "x.js"]]) assert.equal(bookPath(r, t, p), q); });

test("offices: a checkout that gets a remote, or whose remote gets another name, keeps its office; another repository in the same folder does not", () => {
  const g = (repo, top = "/w/shop") => ({ repo, top, branch: "main" }), R = relay(); begin(R, "a", 0, "/w/shop", g("root:abc")); use(R, "a", 1, "Read", { file_path: "/w/shop/x.js" }); let b = R.see(1); const id = b.of.a.o, at = b.live[0].at;
  const still = (n, say) => { b = R.see(id); assert.equal(b.live.length, n, say); for (const s of ["a", "b", "c", "d"]) if (b.of[s]) assert.equal(b.of[s].o, id, say + ": " + s); assert.equal(b.live[0].at, at); assert.equal(b.books[id].length, 1); };
  end(R, "a", 5); begin(R, "b", 10, "/w/shop", g("github.com/o/shop")); still(1, "a first remote, seen by the next session"); assert.equal(b.live[0].name, "shop");
  R.say("b", 20, { hook_event_name: "Git", ...g("github.com/o/store") }); still(1, "renamed in the middle of a session"); assert.equal(b.live[0].name, "store"); begin(R, "c", 30, "/w/tree", g("root:abc", "/w/tree")); still(1, "a copy that has no remote yet"); begin(R, "d", 40, "/v/x", g("github.com/o/shop", "/v/x")); still(1, "a copy that still has the old name");
  R.say("b", 50, { hook_event_name: "Git", ...g("root:abc") }); still(1, "the remote is gone"); assert.equal(b.live[0].name, "store");
  // both names have an office already: they become one
  const Q = relay(); begin(Q, "a", 0, "/w/shop", g("root:abc")); use(Q, "a", 1, "Read", { file_path: "/w/shop/x.js" }); begin(Q, "z", 2, "/v/shop", g("github.com/o/shop", "/v/shop")); use(Q, "z", 3, "Read", { file_path: "/v/shop/x.js" }); assert.equal(Q.see().live.length, 2); Q.say("a", 9, { hook_event_name: "Git", ...g("github.com/o/shop") }); b = Q.see(2); assert.equal(b.live.length, 1); assert.equal(b.of.a.o, b.of.z.o); assert.notEqual(b.of.a.w, b.of.z.w); assert.equal(b.books[b.of.z.o][0].s.length, 2);
  // a folder that holds now this and now that
  const N = relay(); begin(N, "a", 0, "/workspace", g("github.com/o/one", "/workspace")); end(N, "a", 1); begin(N, "b", 2, "/workspace", g("github.com/z/two", "/workspace")); b = N.see(); assert.equal(b.live.length, 2); assert.notEqual(b.of.a.o, b.of.b.o);
});

test("offices: a walk to a repository whose folder has the same name moves nobody and says nothing about the branch; a folder with two names is still one", () => {
  const R = relay(); begin(R, "a", 0, "/w/shop", { repo: "github.com/o/shop", top: "/w/shop", branch: "main" }); const o = R.see().of.a.o; R.say("a", 5, { hook_event_name: "Git", repo: "github.com/z/shop", top: "/v/shop", branch: "theirs" }); let b = R.see(); assert.equal(b.of.a.o, o); assert.equal(b.of.a.b, "main"); assert.equal(b.live.length, 1);
  R.say("a", 6, { hook_event_name: "Git", repo: "github.com/z/other", top: "/v/other", branch: "theirs" }); assert.equal(R.see().of.a.b, "main"); R.say("a", 7, { hook_event_name: "Git", repo: "github.com/o/shop", top: "/w/shop", branch: "feat" }); assert.equal(R.see().of.a.b, "feat");
  begin(R, "l", 10, "/link/shop", { repo: "github.com/o/shop", top: "/real/shop", branch: "x" }); b = R.see(); assert.equal(b.of.l.o, o); assert.equal(b.of.l.b, "x"); begin(R, "old", 11, "/w/shop"); R.say("old", 12, { hook_event_name: "Git", branch: "plain" }); assert.equal(R.see().of.old.b, "plain", "an older hook says only the branch");
});

test("offices: who was killed while it waited for an answer gives its wing back after a day", () => {
  const R = relay(), g = { repo: "github.com/o/r", top: "/r", branch: "m" }; begin(R, "a", 0, "/r", g); use(R, "a", 5, "AskUserQuestion", { questions: [] }); begin(R, "b", HOLD * 5, "/r", g); assert.equal(R.see().of.b.w, 1, "it still waits"); begin(R, "c", WAIT + 60, "/r", g); assert.equal(R.see().of.c.w, 0);
});

test("offices: a session that comes back to its wing in a further place has that place, also when it was given away meanwhile", () => {
  const R = relay(), g = { repo: "github.com/o/r", top: "/r", branch: "m" }, L = 40 * DAY; for (let i = 0; i < 6; i++) begin(R, "s" + i, i, "/r", g); assert.equal(R.see().of.s5.w, 5); for (let i = 0; i < 6; i++) end(R, "s" + i, 10 + i);
  for (let i = 0; i < PLACES + 2; i++) begin(R, "n" + i, L + i, "/n" + i, { repo: "github.com/n/n" + i, top: "/n" + i, branch: "m" }); let b; R.see(); const id = 1, o = () => R.off.office(id); assert.equal(o().at, null, "its places went to others"); begin(R, "s5", L + 100, "/r", g); b = R.see();
  assert.equal(b.of.s5.o, id); assert.equal(b.of.s5.w, 5); assert.equal(o().more.length, 1); const all = b.live.filter((q) => q.at != null).flatMap((q) => [q.at, ...q.more]); assert.equal(new Set(all).size, all.length, "each place once");
});
test("offices: of a book that is long gone its empty place stays, so that no other book moves", { skip }, () => {
  const g = load().get("({ ledgerTake, shelfOf, bookAt, dirKey, OFF, officeHome })"), ledger = () => ({ offices: new Map(), sessions: new Map(), who: new Map(), v: 0, ver: 0 }); for (const p of ["a.js", "src/a.js", "/etc/x y/ü/b", ""]) assert.equal(dirKey(p), g.dirKey(p), "the same number on both sides");
  for (const store of [listOffices(), sqlOffices(sqlDb())]) {
    const R = relay({ store }), put = (t, l) => l.forEach((f, i) => use(R, "a", t + i, "Read", { file_path: "/r/" + f })), at = () => { const L = ledger(); g.ledgerTake(L, R.see(1)); const e = L.offices.get(1); return new Map(e.list.filter((q) => !q.hole).map((q) => [q.path, JSON.stringify(g.bookAt({ books: e }, q.k))])); };
    begin(R, "a", 0, "/r"); put(1, Array.from({ length: 12 }, (_, i) => `old/f${i}`)); put(20, Array.from({ length: 9 }, (_, i) => `new/f${i}`)); const was = at(); assert.equal(was.size, 21);
    put(300 * DAY, Array.from({ length: 9 }, (_, i) => `new/f${i}`)); R.at(405 * DAY); const now = at(); assert.deepEqual([...now.keys()].sort(), Array.from({ length: 9 }, (_, i) => `new/f${i}`)); for (const [p, q] of now) assert.equal(q, was.get(p), p + " stands where it stood"); assert.ok(!R.off.view(0, [[1, 0]]).includes("old/"), "nothing of its name is kept");
    use(R, "a", 406 * DAY, "Read", { file_path: "/r/new/x" }); R.at(900 * DAY); R.see(1); R.at(901 * DAY); R.see(1); assert.equal(store.list("b:1", -1).length, 0, "with the office its empty places go too");
  }
});
