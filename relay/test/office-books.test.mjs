import { fileURLToPath } from "node:url";
// Shared books: one for each file of an office, with its history, a bookmark for each branch it was changed on, and the glow of a possible conflict (src/offices.mjs keeps it, viewer.html shows it).
import test from "node:test";
import strict from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listNotes } from "../src/memory.mjs";
import { Offices, editDid, listOffices } from "../src/offices.mjs";
import { load } from "./harness.mjs";
import { NAMES, books, build, paths, room } from "./library.mjs";
import { fights } from "./mesh.mjs";

// what comes out of the page has other array prototypes: compare what is in it
const flat = (v) => v === undefined ? v : JSON.parse(JSON.stringify(v)), assert = { ...strict, deepEqual: (a, b, m) => strict.deepEqual(flat(a), flat(b), m) };
const D = load(), g = D.get(`({ ${NAMES}, OFF, TEAM, LEDGER, MARKS, bookMarks, homeMarks, markLetter, markIcon, bookPast, becameOf, newLook, useHtml, useSay, menuClick, ledgerTake, officeLedger, fnNames, officePoint, officeStacks })`), T = 1_800_000_000;
const text = (h) => h.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const stateOf = (e) => Object.assign(D.api.build(D.api.newSession("a")), { offHome: { e, root: "", top: "" } });
// a relay, and what a page sees of it
function relay() {
  let seq = 0, now = T; const rows = [], notes = listNotes(rows), off = new Offices({ store: listOffices(), events: notes.after, now: () => now }), R = { off,
    say(id, t, e) { now = Math.max(now, T + t); rows.push({ seq: ++seq, ts: T + t, session: id, body: JSON.stringify({ ts: T + t, event: { session_id: id, ...e } }) }); },
    git: (id, t, branch, work, top = "/w/" + id) => R.say(id, t, { hook_event_name: "Git", repo: "github.com/o/r", top, branch, dirty: 0, ...(work ? { work: { at: T + t, is: "i" + t, head: "h" + id, base: "main", has: [], into: [], files: [], ...work } } : {}) }),
    begin(id, t, branch, work) { R.say(id, t, { hook_event_name: "SessionStart", cwd: "/w/" + id }); R.git(id, t, branch, work); }, end: (id, t) => R.say(id, t, { hook_event_name: "SessionEnd" }),
    read(id, t, f) { R.say(id, t, { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: `/w/${id}/${f}` } }); },
    edit(id, t, f, a = "x\n", b = "x\ny\n") { const q = { tool_name: "Edit", tool_input: { file_path: `/w/${id}/${f}`, old_string: a, new_string: b } }; R.say(id, t, { hook_event_name: "PreToolUse", ...q }); R.say(id, t + .1, { hook_event_name: "PostToolUse", ...q, tool_response: {} }); },
    // a page that has just been opened: its ledger. runs: the sessions it shows as running
    page() { const L = g.officeLedger(); for (let j = { behind: true }, n = 0; j.behind && n < 50; n++) { j = JSON.parse(off.view(L.v, [[1, L.offices.get(1)?.v || 0]])); g.ledgerTake(L, j); if (!j.behind && L.offices.get(1) && !L.offices.get(1).v) j = { behind: true }; } return L; },
    marks(f, runs = ["a", "b"], L = R.page()) { const e = L.offices.get(1), q = e.books.get(f); return g.homeMarks(e, L.who, new Set(runs)).at.get(q.k) || { l: [], clash: [] }; }, glows: (f = "f.js", runs) => R.marks(f, runs).clash.length > 0 }; return R;
}
// two sessions that both changed f.js, each on a branch of its own
function two(x = "one", y = "two") { const R = relay(); R.begin("a", 0, x, {}); R.begin("b", 1, y, {}); R.edit("a", 10, "f.js"); R.edit("b", 11, "f.js"); return R; }

test("books: one for each file, with who read and changed it, when, on which branch and how much", () => {
  const R = relay(); R.begin("a", 0, "one"); R.begin("b", 1, "two"); R.read("a", 5, "f.js"); R.edit("a", 6, "f.js", "function go() {\n}\n", "function go() {\n  a;\n  b;\n}\n"); R.edit("a", 7, "f.js"); R.read("b", 8, "f.js");
  const L = R.page(), e = L.offices.get(1); assert.equal(e.list.length, 1); const [a, b] = e.list[0].s; assert.deepEqual([a[1], a[4], a[5], b[1], b[4], b[5], b[6]], ["one", 1, 2, "two", 1, 0, undefined]); assert.deepEqual([a[6].p, a[6].m, a[6].f, a[6].e, a[6].k], [6, 3, ["go"], 2, 0]);
  Object.assign(g.LEDGER, L); const S = stateOf(e), h = text(g.bookPast(S, 0)); assert.match(h, /in this office/); assert.match(h, /one · read once · changed twice \(\+6 −3 lines\)/); assert.match(h, /two · read once/); assert.match(h, /in go/); assert.doesNotMatch(h, /possible conflict/);
});

test("books: what an edit did is counted by the relay as by the page", () => {
  const code = "function a() {}\nconst b = (x) => x;\nclass C {}\ndef d(x):\nfn e() {}\n"; const did = editDid("Edit", { old_string: "x\n", new_string: code }); assert.deepEqual([did.p, did.m], [5, 1]); assert.deepEqual(did.f, [...new Set(g.fnNames(code))]);
  assert.equal(editDid("MultiEdit", { edits: [{ old_string: "a", new_string: "b\nc" }, { old_string: "d\n", new_string: "" }] }).p, 2);
});

test("bookmarks: one for each branch, told apart by letter, end and shade, and they keep theirs", () => {
  const R = relay(), n = 23; for (let i = 0; i < n; i++) { R.begin("s" + i, i, "br" + i); R.edit("s" + i, 100 + i, "f.js"); } R.begin("more", 50, "br3"); R.edit("more", 300, "f.js"); R.read("more", 301, "g.js");
  const m = R.marks("f.js"); assert.equal(m.l.length, n, "none left out"); assert.deepEqual(m.l.map((x) => x.k), [...Array(n).keys()]); assert.equal(m.l[3].rows.length, 2, "two sessions on one branch share one"); assert.equal(R.marks("g.js").l.length, 0, "a file only read has none");
  assert.equal(new Set(m.l.slice(0, 20).map((x) => g.markIcon(x.k))).size, 20); assert.deepEqual([0, 25, 26, 51, 52, 702].map(g.markLetter), ["A", "Z", "AA", "AZ", "BA", "AAA"]);
  R.begin("new", 400, "aaa"); R.edit("new", 401, "f.js"); assert.deepEqual(R.marks("f.js").l.map((x) => x.b).slice(0, n), m.l.map((x) => x.b), "a new one goes behind"); assert.deepEqual(R.marks("f.js"), R.marks("f.js"), "a reload changes nothing");
  // older rows without a number, and files outside the repository
  assert.deepEqual(g.bookMarks({ path: "f", s: [[1, "z", 0, 1, 0, 2], [2, "", 0, 1, 0, 1], [3, "y", 0, 1, 4, 0]] }, new Set()).l.map((x) => [x.b, x.k]), [["z", null]]); assert.equal(g.bookMarks({ path: "/etc/x", s: [[1, "z", 0, 1, 0, 2]] }, new Set()).l.length, 0);
});

test("bookmarks: the colours stay in the families of the layers and every letter can be read", () => {
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255), lum = (c) => rgb(c).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
  for (const [a, b] of g.MARKS) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); assert.ok((x + .05) / (y + .05) >= 4.5, a); }
});

test("glow: two running sessions, two branches; the popup names both and says only possible", () => {
  const R = two(); assert.equal(R.glows(), true); const m = R.marks("f.js"); assert.equal(m.clash.length, 2);
  const L = R.page(); Object.assign(g.LEDGER, L); g.OFF.runs = new Set(["a", "b"]); g.TEAM.nos.set("a", 1).set("b", 2); const S = stateOf(L.offices.get(1)), h = g.bookPast(S, 0), t = text(h);
  assert.match(t, /possible conflict Session 1 and session 2 changed this file on different branches/); assert.match(t, /session 1 one · \+2 −1 lines/); assert.match(t, /session 2 two · \+2 −1 lines/); assert.doesNotMatch(t.replace(/possible conflict/g, ""), /conflict/);
});

test("glow: the same branch gives none, nor one session alone, nor two that don't both run", () => {
  assert.equal(two("one", "one").glows(), false); const R = two(); assert.equal(R.glows("f.js", ["a"]), false); assert.equal(R.glows("f.js", ["a", "b"]), true);
  const Q = relay(); Q.begin("a", 0, "one", {}); Q.edit("a", 1, "f.js"); Q.git("a", 2, "two", {}); Q.edit("a", 3, "f.js"); assert.equal(Q.glows(), false); const P = relay(); P.begin("a", 0, "one"); P.begin("b", 0, "two"); P.edit("a", 1, "f.js"); P.read("b", 2, "f.js"); assert.equal(P.glows(), false, "a file only read is no change");
});

test("glow: it stops only on what git says, and a new edit starts it again", () => {
  const f = { files: [" f.js"] }, base = () => { const R = two(); R.git("a", 20, "one", f); R.git("b", 21, "two", f); assert.equal(R.glows(), true, "still there on both"); return R; }, why = (R, b) => R.marks("f.js").l.find((m) => m.b === b).rows[0][6].g?.[1];
  let R = base(); R.git("a", 30, "one", { files: [] }); assert.equal(R.glows(), false, "restored"); assert.equal(why(R, "one"), "same"); R.edit("a", 40, "f.js"); assert.equal(R.glows(), true, "changed again");
  R = base(); R.git("a", 30, "one", { files: ["-f.js"] }); assert.equal(R.glows(), false); assert.equal(why(R, "one"), "deleted");
  R = base(); R.git("a", 30, "one", { files: ["=f.js"] }); assert.equal(R.glows(), false, "a squash merge: the default branch has it like this");
  R = base(); R.git("a", 30, "one", { files: [], into: ["ha"] }); assert.equal(R.glows(), false); assert.equal(why(R, "one"), "merged");
  R = base(); R.git("a", 30, "one", { ...f, head: "hm", has: ["hb", "ha"] }); assert.equal(R.glows(), false, "one branch holds the other"); assert.equal(why(R, "one"), undefined, "and both are still open");
  R = base(); R.git("a", 30, "one", { files: [], more: true }); assert.equal(R.glows(), true, "a list that was cut is no evidence"); R.git("a", 31, "one", { files: ["*g.js"], more: true }); assert.equal(R.glows(), true);
  R = base(); R.say("a", 30, { hook_event_name: "Git", repo: "github.com/o/r", top: "/w/a", branch: "one", dirty: 0 }); assert.equal(R.glows(), true, "no word about the work says nothing");
  R = base(); R.end("a", 30); assert.equal(R.glows("f.js", ["b"]), false);
});

// the hook itself with a real repository: what it says about each kind of end
const python = process.platform === "win32" ? ["py", "-3"] : ["python3"];
const can = (() => { try { execFileSync("git", ["--version"]); execFileSync(python[0], [...python.slice(1), "--version"]); return false; } catch { return "needs git and python3"; } })();
test("glow: with the hook and a real repository", { skip: can }, () => {
  const run = (end) => {
    const d = mkdtempSync(join(tmpdir(), "books-")), A = join(d, "a"), B = join(d, "b"), git = (at, ...c) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...c], { stdio: ["ignore", "pipe", "ignore"] }).toString(), R = relay(), mem = {}; let t = 0;
    try {
      execFileSync("git", ["init", "-q", "-b", "main", A]); const body = Array.from({ length: 30 }, (_, i) => "line " + i), put = (at, i, w) => { const l = body.slice(); if (w) l[i] = w; writeFileSync(join(at, "f.js"), l.join("\n") + "\n"); }; put(A); git(A, "add", "."); git(A, "commit", "-qm", "0"); git(A, "branch", "two"); git(A, "worktree", "add", "-q", B, "two"); git(A, "checkout", "-qb", "one");
      const say = (id, at) => { t += 1; const branch = git(at, "branch", "--show-current").trim(), py = "import importlib.util as u,json,sys\ns=u.spec_from_file_location('r',sys.argv[1]);m=u.module_from_spec(s);s.loader.exec_module(m)\nl=json.loads(sys.argv[4]);w=m.git_work(sys.argv[2],sys.argv[3],l);print(json.dumps([w,l]))"; const [w, l] = JSON.parse(execFileSync(python[0], [...python.slice(1), "-c", py, fileURLToPath(new URL("../../cloud/claude_brain_relay.py", import.meta.url)), at, branch, JSON.stringify(mem[id] || {})]).toString()); mem[id] = l; R.git(id, t, branch, { ...w, at: T + t }, "/w/" + id); };
      R.begin("a", 0, "one"); R.begin("b", 0, "two"); say("a", A); say("b", B); t++; put(A, 1, "a"); R.edit("a", t, "f.js"); put(B, 25, "b"); R.edit("b", t, "f.js"); say("a", A); say("b", B); assert.equal(R.glows(), true, "open"); git(A, "commit", "-qam", "1"); git(B, "commit", "-qam", "2"); say("a", A); say("b", B); assert.equal(R.glows(), true, "committed");
      end({ git, A, B, put, say, R }); return [R.glows(), R.marks("f.js").l.flatMap((m) => m.rows.map((r) => r[6].g?.[1]))];
    } finally { rmSync(d, { recursive: true, force: true }); }
  };
  assert.deepEqual(run(({ git, A, say }) => { git(A, "commit", "--allow-empty", "-qm", "x"); say("a", A); }), [true, [undefined, undefined]]);
  assert.deepEqual(run(({ git, A, say }) => { git(A, "merge", "-q", "two", "-m", "m"); say("a", A); }), [false, [undefined, undefined]], "one branch merged into the other");
  assert.deepEqual(run(({ git, A, say }) => { git(A, "revert", "--no-edit", "HEAD"); say("a", A); }), [false, ["same", undefined]], "reverted");
  assert.deepEqual(run(({ git, A, say }) => { git(A, "rm", "-q", "f.js"); say("a", A); }), [false, ["deleted", undefined]], "deleted");
  assert.deepEqual(run(({ git, A, say }) => { git(A, "checkout", "-q", "main"); git(A, "merge", "-q", "--no-ff", "one", "-m", "m"); git(A, "checkout", "-q", "one"); say("a", A); }), [false, ["merged", undefined]], "merged into the default branch");
  assert.equal(run(({ git, A, say }) => { git(A, "checkout", "-q", "main"); git(A, "merge", "-q", "--squash", "one"); git(A, "commit", "-qm", "s"); git(A, "checkout", "-q", "one"); say("a", A); })[0], false, "squashed into it");
  assert.equal(run(({ git, A, say }) => { git(A, "checkout", "-q", "main"); git(A, "branch", "-qD", "one"); say("a", A); })[0], false, "the branch was deleted");
});

test("popup: the bookmarks switch between the branches", () => {
  const R = two("one", "feat/<b>"); R.edit("b", 12, "f.js", "", "function other() {\n}\n"); const L = R.page(); Object.assign(g.LEDGER, L); g.OFF.runs = new Set(["a", "b"]); const S = stateOf(L.offices.get(1)), G = g.newLook(), at = () => { const h = g.bookPast(S, 0, G), i = h.indexOf("bookmarks:"); return h.slice(i, h.indexOf("in this office")); };
  assert.match(at(), /in other/, "the last change first"); assert.doesNotMatch(at(), /<b>/); assert.equal((at().match(/data-br=/g) || []).length, 2); assert.equal((at().match(/aria-pressed="true"/g) || []).length, 1);
  g.OFF.pop = { u: { kind: "book", i: 0, sid: "a" }, first: {}, back: [], G }; g.menuClick({ dataset: { br: "one" } }, true); g.OFF.pop = null; assert.equal(G.br, "one"); assert.match(at(), /data-br="one" aria-pressed="true"/); assert.doesNotMatch(at(), /in other/);
  assert.match(g.becameOf({ g: [T, "merged", "main"] }), /^merged into main, /); assert.match(g.becameOf({ g: [T, "same", "@abc"] }), /as it was/); assert.match(g.becameOf({ n: [["x", T]] }), /open, also in x/);
});

test("popup: a book on the shelf can be pointed at, though the shelves are drawn in stacks", () => {
  const r = room(g, books(g, paths(300)), null, 300), F = g.OFF, was = { ...F }; r.key = "x|library"; r.left = 0; r.f = { at: (a, b) => [a, b] }; const l = g.officeStacks(r); assert.ok(l.length > 1); F.rooms = new Map([[r.key, { uses: [] }], ...l.map((q, i) => [q.key, { uses: [{ kind: "book", i, at: [0, 1, 0], is: [1, 1, 1], yaw: 0 }] }])]);
  Object.assign(F, { walk: { x: 0, z: 0 }, pop: null, gliding: false, cam: null, hits: [], mouse: null }); g.officePoint({ house: {}, by: new Map() }, 9, 9, null, null, null, true, { room: r, suite: {} }, 4, 4); assert.deepEqual(F.uses.map((u) => u.i), l.map((_, i) => i)); Object.assign(F, was);
});

test("library: bookmarks and the glow lie in no other plane, near and far, and thousands of books stay quick", () => {
  const e = books(g, paths(5000, 40)), r = room(g, e, null, 5000), marks = new Map(); e.list.forEach((q, i) => { if (i % 3) return; q.s = Array.from({ length: 1 + i % 7 }, (_, b) => [b, "b" + b, 0, i, 0, 1, { p: 1, m: 0, f: [], e: 1, t: 0, k: b, h: [], n: [] }]); });
  const t0 = performance.now(), M = g.homeMarks(e, new Map([[0, "a"], [1, "b"]]), new Set(["a", "b"])), ms = performance.now() - t0; assert.ok(M.at.size > 1600); assert.ok(ms < 600, ms + " ms"); assert.equal(g.homeMarks(e, new Map([[0, "a"], [1, "b"]]), new Set(["a", "b"])), M, "not worked out again");
  for (const near of [true, false]) { const x = build(g, r, 5000, { marks: M.at }, (p) => p, near), plain = build(g, r, 5000, {}, (p) => p, near); assert.ok(x.m.n > plain.m.n); }
  const small = books(g, paths(300)); small.list.forEach((q, i) => { q.s = Array.from({ length: i % 9 }, (_, b) => [b, "b" + b, 0, i, 0, 1, { p: 1, m: 0, f: [], e: 1, t: 0, k: b, h: [], n: [] }]); }); const at = g.homeMarks(small, new Map([[0, "a"], [1, "b"]]), new Set(["a", "b"])).at;
  for (const near of [true, false]) { const x = build(g, room(g, small, null, 300), 300, { marks: at }, (p) => p, near), l = fights({ d: x.m.d, n: x.m.n }, { skip: (k) => k === 2 }); assert.equal(l.length, 0, JSON.stringify(l.slice(0, 3)).slice(0, 400)); }
});
