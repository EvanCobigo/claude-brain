// Which office a session has in the building of the page (viewer.html, "The office"), and what stands in it: one office a repository, for good.
//
// The page can't know this by itself: what a session did before the last 7 days is gone from the events, two pages must agree, and a reload must change nothing.
// So the relay keeps, in a table of its own: the offices (place number, name, repository), the folders that belong to them, the wing of each session,
// a book for every file any session read, changed or named in a command (its number never changes; who, on which branch, when, how often, how many lines and which functions, and what git says became of it) and the commits.
// No file's content, no prompt, no reply. Kept as long as the notes (memory.mjs), after the last use.
//
// A repository is known by what the hooks send with a Git event: `repo`, its remote without user, password and token, or its first commit, and `top`, the checkout's folder.
// Hooks from before that send neither: then the session's folder says it.
import { DAYS, FOLD_CHARS, FOLD_EVERY, FOLD_ROWS } from "./memory.mjs";

const DAY = 86400;
export const HOLD = 3600;             // a session quiet for this long, that asked nothing, keeps no wing from another
export const WAIT = 86400;            // one that asked and got no answer keeps it for a day (OPEN_ASKS in the viewer): it may have been killed while it waited
const holds = (s) => s.wait ? WAIT : HOLD;
export const PLACES = 12, QUIET = 30 * DAY;   // with this many offices a new one may take the place of one quiet for so long; its books stay
const FOLDER_QUIET = 7 * DAY;         // an office of a mere folder keeps its place this long
const AWAY = /^(\/|[a-z]:\/|~|\.\.\/)/i;   // a path outside the checkout is on no branch
const NOTES = 200;                    // notes read in one go when the table is new

const slash = (p) => String(p || "").replace(/\\/g, "/"), base = (p) => slash(p).replace(/\/+$/, "").split("/").pop();
const folder = (p) => slash(p).replace(/\/+$/, "").replace(/^\/private(?=\/(tmp|var)\/)/, "").toLowerCase();   // one folder, however it is written
const inside = (a, b) => a === b || b.startsWith(a + "/");
// the folder of a path as a number, the same as in viewer.html: all that is kept of a book that is gone, so that those that came after it stay where they stand (the place of a book follows from the folders of all before it)
export const dirKey = (path) => { const i = path.lastIndexOf("/"); let h = 2166136261; for (const c of i < 0 ? "" : path.slice(0, i)) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return h; };
// a path as the whole repository calls it: from the top of the checkout, so a copy, a worktree and a session begun in a subfolder all mean the same book. The same in viewer.html
export function bookPath(root, top, p) {
  p = slash(p).replace(/^\.\//, ""); root = slash(root).replace(/\/+$/, ""); top = slash(top).replace(/\/+$/, ""); const whole = /^(\/|[a-z]:\/|~)/i.test(p), low = p.toLowerCase();
  if (whole) { for (const r of [top, root]) if (r && low.startsWith(r.toLowerCase() + "/")) return p.slice(r.length + 1); return p; }
  if (!top || !root.toLowerCase().startsWith(top.toLowerCase() + "/")) return p;
  const at = root.slice(top.length + 1).split("/"); while (p.startsWith("../") && at.length) { p = p.slice(3); at.pop(); } return [...at, p].join("/");
}

// ---------- the files a command names, as the page reads them (the same lines, tested) ----------
function shSplit(cmd) {
  cmd = String(cmd || ""); { const i = cmd.indexOf("<<"); if (i >= 0) { const nl = cmd.indexOf("\n", i); cmd = nl >= 0 ? cmd.slice(0, nl) : cmd; } }  // a heredoc's body is data
  const segs = []; let cur = "", q = "";
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { cur += c; if (c === "\\" && q === '"' && i + 1 < cmd.length) cur += cmd[++i]; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; cur += c; continue; }
    if (c === "\\" && i + 1 < cmd.length) { cur += c + cmd[++i]; continue; }
    if (c === "&" && (cur.endsWith(">") || cmd[i + 1] === ">")) { cur += c; continue; }   // 2>&1, &>
    if (c === ";" || c === "\n" || c === "|" || c === "&") { if ((c === "|" || c === "&") && cmd[i + 1] === c) i++; if (cur.trim()) segs.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) segs.push(cur.trim());
  return segs;
}
const shTokens = (seg) => String(seg).match(/"(?:[^"\\]|\\.)*"|'[^']*'|`[^`]*`|(?:\\.|[^\s"'`\\])+/g) || [];
const FILE_EXT = new Set(["rs","py","js","ts","tsx","jsx","json","toml","md","html","css","go","sh","yml","yaml","txt","c","h","cpp","java","rb","php","sql","lock","cs","swift","mjs","cjs","kt","vue","svelte"]);
const fileArg = (t) => { t = String(t).replace(/^["'`,]+|["'`,]+$/g, ""); if (!t || /\s/.test(t) || t.startsWith("-") || /:\/\/|[=*$]/.test(t)) return null; const e = t.includes(".") ? t.slice(t.lastIndexOf(".") + 1) : ""; return FILE_EXT.has(e) ? t : null; };
const FLAG_RE = /^--?[A-Za-z][\w.-]*(=|$)/;
// the flags of one command: each as written (-abc stays one flag), a --name=value gives --name, no values
const flagsOf = (toks) => { const out = []; for (const t of toks) if (FLAG_RE.test(t)) { const f = t.split("=")[0]; if (!out.includes(f)) out.push(f); } return out; };
const WRAP = new Set(["sudo", "time", "nohup", "env", "exec", "command", "nice"]);
const SH_LEAD = new Set(["do", "then", "else", "elif", "if", "while", "until", "!"]), SH_WORD = new Set(["for", "case", "select", "function", "done", "fi", "esac", "return", "break", "continue", "in", "[", "[[", "test", "exit", "true", "false", ":"]);
function parseSeg(seg) {
  const toks = shTokens(seg);
  // a loop, a condition or a bracket is not a command: what it runs is
  for (;;) { if (!toks.length) return null; const w = toks[0]; if (/^[({]+$/.test(w) || SH_LEAD.has(w) || /^[A-Za-z_]\w*=/.test(w) || WRAP.has(w)) toks.shift(); else if (w[0] === "(") toks[0] = w.replace(/^\(+/, ""); else break; }
  if (SH_WORD.has(toks[0])) return null;
  const prog = toks[0].replace(/^["'`]+|["'`]+$/g, "").split(/[\\/]/).pop(); if (!/^[\w.][\w.+@-]*$/.test(prog)) return null;
  let rest = toks.slice(1); if (prog === "git" && rest[0] === "-C" && rest.length > 2) rest = rest.slice(2);
  const args = rest.filter((x) => !x.startsWith("-")), plain = args.filter((x) => !/^["'`]/.test(x));
  return { prog, toks: rest, flags: flagsOf(rest), args, sub: plain[0] || "", files: [...new Set(args.map(fileArg).filter(Boolean))].slice(0, 3), seg };
}

const LOOKS = new Set(["cat", "head", "tail", "less", "bat", "grep", "rg", "wc", "sed", "awk", "diff", "nl"]);
export function filesIn(cmd) { const out = new Map(); for (const seg of shSplit(String(cmd || "")).slice(0, 6)) { const p = parseSeg(seg); if (p && !["cd", "echo", "export"].includes(p.prog)) for (const f of p.files) out.set(f, out.get(f) || LOOKS.has(p.prog)); } return out; }

// ---------- what a finished edit did, as the page counts it (the same lines, tested): lines added and removed, and the names of the functions in them ----------
const lines = (s) => typeof s === "string" && s.length ? s.split("\n").length - (s.endsWith("\n") ? 1 : 0) || 1 : 0;
function fnNames(code, skip) {
  code = String(code || ""); const out = [], res = [/\bfn\s+([A-Za-z_]\w*)/g, /\bdef\s+([A-Za-z_]\w*)/g, /\bfunction\s*\*?\s+([A-Za-z_$][\w$]*)/g, /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g];
  for (const re of res) for (const m of code.matchAll(re)) out.push(m[1]);
  const drop = new Set(skip || []);
  return [...new Set(out)].filter((n) => !drop.has(n)).slice(0, 6);
}
export function editDid(tool, x) {
  const l = tool === "MultiEdit" && Array.isArray(x.edits) ? x.edits.filter((q) => q && typeof q === "object") : [x], is = tool === "Write" ? "content" : tool === "NotebookEdit" ? "new_source" : "new_string"; let p = 0, m = 0; const f = [];
  for (const q of l) { p += lines(q[is]); m += lines(q.old_string); for (const c of [q.old_string, q[is]]) if (typeof c === "string") for (const n of fnNames(c)) if (!f.includes(n)) f.push(n); } return { p, m, f: f.slice(0, FNS).map((n) => n.slice(0, 60)) };
}
const FNS = 12, HEADS = 6, OPEN = 2000;   // names of functions kept of a change, commits it was seen in, and changes a session has open at the same time

const CREW = 40;   // more people than that need no larger break room (`REST` in viewer.html)
const KIND = /"hook_event_name":"(\w+)"/, READ = new Set(["SessionStart", "SessionEnd", "UserPromptSubmit", "Git", "Stop", "SubagentStart"]), FILES = /"tool_name":"(?:Bash|Read|NotebookRead|Edit|Write|MultiEdit|NotebookEdit|AskUserQuestion)"/, EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const EDITED = /"tool_name":"(?:Edit|Write|MultiEdit|NotebookEdit)"/, COMMIT = /\bgit\b[^|;&\n]*\bcommit\b/, words = (r) => typeof r === "string" ? r : r && typeof r === "object" ? String(r.stdout || r.output || "") : "";

// `store` keeps rows {k, g, t, v, d}: a name, the group it belongs to, when it was last used, the number of the change that wrote it, and the data
export class Offices {
  constructor({ store, events, notes = null, days = DAYS, keep = 7 * DAY, now = () => Date.now() / 1000 }) { Object.assign(this, { store, events, notes, now, window: keep }); this.keep = Math.max(keep, (Number.isFinite(+days) && +days >= 0 ? +days : DAYS) * DAY); this.due = FOLD_EVERY; this.swept = 0; this.rows = new Map(); }
  get(k) { let r = this.rows.get(k); if (r === undefined) this.rows.set(k, r = this.store.get(k)); return r ? r.d : null; }
  put(k, g, t, d) { this.rows.set(k, { k, g, t, d, dirty: true }); return d; }
  flush() { for (const r of this.rows.values()) if (r && r.dirty) { r.v = ++this.at.v; this.store.put(r); r.dirty = false; } }
  list(g, since = -1) { this.flush(); return this.store.list(g, since); }
  office(id) { return this.get("o:" + id); }
  keepOffice(o, t) { o.last = Math.max(o.last || 0, t); return this.put("o:" + o.id, "o", o.last, o); }

  // the lowest place nobody has. The number is the place in the building: it never changes while the office is in use
  place(o, t) {
    const all = this.list("o").map((r) => this.office(r.d.id)).filter((q) => q.at != null && q !== o && !q.gone), at = new Map(); for (const q of all) for (const n of [q.at, ...q.more]) at.set(n, q);
    const old = (q) => q.last < t - (q.repo ? QUIET : FOLDER_QUIET), free = (n) => { const q = at.get(n); return !q || (old(q) && (!q.repo || at.size >= PLACES)); }; let n = 0; while (!free(n)) n++;
    const q = at.get(n); if (q) { q.at = null; q.more = []; this.keepOffice(q, 0); } return n;
  }
  open(name, t) { const o = { id: ++this.at.o, at: null, more: [], name, repo: "", books: 0, commits: 0, last: t }; this.put("o:" + o.id, "o", t, o); o.at = this.place(o, t); return this.keepOffice(o, t); }
  key(k, id) { this.put("k:" + k, "k", 9e12, { o: id }); }
  // the office of a folder: its own, or that of the checkout it lies in
  home(root, t) {
    const f = folder(root), own = this.get("k:f:" + f), was = own && this.office(own.o); if (was) return was;
    for (let p = f; p; p = p.slice(0, Math.max(0, p.lastIndexOf("/")))) { const q = this.get("k:t:" + p); if (q && this.office(q.o)) { this.key("f:" + f, q.o); return this.office(q.o); } }
    const o = this.open(base(root) || "no folder", t); this.key("f:" + f, o.id); return o;
  }
  // a Git event said which repository it is. Says false when it is not the session's own: it only went for a walk in another one, and nothing of that event is about it.
  // The checkout holds the folder the session began in. Where a folder has two names (/tmp and /private/tmp) that can't be seen: then its last part must be the same, and it may not name another repository than the one known
  belongs(s, e, ts) {
    const repo = String(e.repo || "").slice(0, 200), top = slash(e.top).slice(0, 500), f = folder(s.root), at = folder(top), k = "r:" + repo.toLowerCase(), now = this.office(s.o), tk = top && this.get("k:t:" + at), stood = tk && this.office(tk.o);
    if (top && s.root && !inside(at, f) && at !== folder(s.top) && !(f.split("/").includes(base(at)) && (!now.repo || !repo || "r:" + now.repo.toLowerCase() === k || stood === now))) return false;
    if (!repo) return true;
    const known = this.get("k:" + k); let to = known && this.office(known.o);
    if (stood && stood !== to && stood.repo && this.renamed(s, stood, repo, top)) {   // the same checkout under a new name: the same office
      if (/^root:/.test(repo)) to = stood; else if (to) this.merge(stood, to, ts); else { to = stood; to.repo = repo; to.name = base(repo); this.keepOffice(to, ts); this.key(k, to.id); }
    }
    const o = this.office(s.o); if (!to) { to = o && !o.repo ? o : this.open("", ts); to.repo = repo; to.name = /^root:/.test(repo) ? base(top || s.root) : base(repo); this.keepOffice(to, ts); this.key(k, to.id); }
    this.key("f:" + f, to.id); if (top) this.key("t:" + at, to.id);
    if (top && s.top !== top) { const was = s.top; s.top = top; if (!was && folder(s.root) !== at) this.rename(s, o || to); }
    if (o && o.id !== to.id) { if (!o.repo) this.merge(o, to, ts); s.o = to.id; s.w = null; } return true;
  }
  // a checkout that was known as another repository: has it only got another name (a first remote, a renamed or lost one), or has another one been put in the same folder (/workspace)? The same one, when the session was in it before under the old name; else when the names say so
  renamed(s, o, repo, top) {
    const same = (a, b) => base(a).toLowerCase() === base(b).toLowerCase(), was = /^root:/.test(o.repo), is = /^root:/.test(repo);
    return (s.o === o.id && s.top === top) || (was ? !is : same(top, o.repo) || (!is && same(repo, o.repo)));
  }
  // books of a session that began in a subfolder, from before its checkout was known
  rename(s, o) { for (const r of this.list("b:" + o.id)) { const b = r.d; if (!b.s || !b.s.every((q) => q[0] === s.i)) continue; const p = bookPath(s.root, s.top, b.p); if (p !== b.p) this.shift(b, o, o, p, r.t); } }
  gap(id, b) { this.put(`h:${id}:${b.k}`, "b:" + id, 9e12, { k: b.k, h: dirKey(b.p) }); }   // the empty place of book b
  shift(b, from, to, p, t) {
    const k = `b:${to.id}:${p}`, had = this.get(k); if (from === to && had && !had.x) this.gap(to.id, b); const q = had && !had.x ? had : { k: from === to ? b.k : to.books++, p, s: [] }; for (const x of b.s) { if (x[6]) x[6].k = this.branch(to, x[1], t); this.join(q, x); }
    this.put(k, "b:" + to.id, t, q); this.put(`b:${from.id}:${b.p}`, "b:" + from.id, t, { p: b.p, x: 1 });
  }
  merge(a, b, ts) {
    for (const r of this.list("b:" + a.id).sort((p, q) => p.d.k - q.d.k)) if (r.d.s) this.shift(r.d, a, b, r.d.p, r.t);
    for (const r of this.list("c:" + a.id).sort((p, q) => p.d.k - q.d.k)) { const k = `c:${b.id}:${r.d.h}`; if (!this.get(k)) this.put(k, "c:" + b.id, r.t, { ...r.d, k: b.commits++ }); }
    for (const r of this.list("s")) if (r.d.o === a.id) { const s = this.get(r.k); s.o = b.id; s.w = null; this.put(r.k, "s", r.t, s); }
    for (const r of this.list("k")) if (r.d.o === a.id) this.key(r.k.slice(2), b.id); b.crew = Math.max(b.crew || 0, a.crew || 0); a.gone = b.id; a.at = null; a.more = []; this.keepOffice(a, 0); this.keepOffice(b, ts);
  }
  // the lowest wing no session that still runs has. Four stand at an office; for more it gets a further place, six to each
  wing(s, o, ts, keep) {
    const held = new Set(this.list("s").map((r) => r.d).filter((q) => q.o === o.id && q.i !== s.i && q.w != null && q.ended == null && ts - q.last < holds(q)).map((q) => q.w));
    if (!keep || s.w == null || held.has(s.w)) { let w = 0; while (held.has(w)) w++; s.w = w; } while (s.w >= 4 + 6 * o.more.length) { o.more.push(this.place({ id: 0 }, ts)); this.keepOffice(o, ts); }
  }
  // a row of a book: [session, branch, first, last, reads, edits, change]. The change is what this session's edits on that branch did since the file was last as it had been:
  // {p, m: lines added and removed, f: functions, e: finished edits, t: the last one, k: the branch's number, h: commits it was seen in, n: [[branch, when]] other branches that hold it, g: [when, why, which] once it is no longer a difference}
  join(b, x) {
    const y = b.s.find((y) => y[0] === x[0] && y[1] === x[1]); if (!y) { b.s.push(x); return; } y[2] = Math.min(y[2], x[2]); y[3] = Math.max(y[3], x[3]); y[4] += x[4]; y[5] += x[5]; const a = y[6], c = x[6]; if (!a || !c) { if (c) y[6] = c; return; }
    const [u, w] = a.t > c.t ? [c, a] : [a, c]; if (u.g || w.g) { y[6] = w.g && !u.g ? u : w; return; } y[6] = { ...w, p: a.p + c.p, m: a.m + c.m, f: [...new Set([...a.f, ...c.f])].slice(0, FNS), e: a.e + c.e };
  }
  // the number of a branch in its office, for good: it says which letter its bookmarks carry
  branch(o, name, t) { const k = `n:${o.id}:${name}`, had = this.get(k), g = "n:" + o.id; if (had) { if (this.rows.get(k).t < t - 30 * DAY) this.put(k, g, t, had); return had.k; } o.branches = (o.branches || 0) + 1; this.put(k, g, t, { k: o.branches - 1 }); this.keepOffice(o, 0); return o.branches - 1; }
  change(s, o, path, ts, did, note) {
    path = bookPath(s.root, s.top, path).slice(0, 500); const key = `b:${o.id}:${path}`, b = this.get(key), q = b && b.s && b.s.find((q) => q[0] === s.i && q[1] === s.b); if (!q || !s.b || AWAY.test(path) || /^detached /.test(s.b)) return;
    const c = q[6] && !q[6].g ? q[6] : { p: 0, m: 0, f: [], e: 0 }; q[3] = Math.max(q[3], ts); q[6] = { p: c.p + did.p, m: c.m + did.m, f: [...new Set([...c.f, ...did.f])].slice(0, FNS), e: c.e + (did.e || 1), t: ts, k: this.branch(o, s.b, ts) }; this.put(key, "b:" + o.id, q[3], b); if (note) return;
    const l = this.work(s), i = l.open.indexOf(path); if (i >= 0) l.open.splice(i, 1); l.open.push(path); l.sig = ""; if (l.open.length > OPEN) { const p = l.open.shift(), k = `b:${o.id}:${p}`, b = this.get(k); for (const q of b?.s || []) if (q[0] === s.i && q[6]) q[6].x = 1; if (b) this.put(k, "b:" + o.id, b.s ? Math.max(...b.s.map((q) => q[3])) : ts, b); } this.put("l:" + s.i, "l", ts, l);
  }
  touch(s, o, path, ts, read, edit) { path = bookPath(s.root, s.top, path).slice(0, 500); if (!path) return; const k = `b:${o.id}:${path}`; let b = this.get(k); if (!b || b.x) b = { k: o.books++, p: path, s: [] }; let q = b.s.find((q) => q[0] === s.i && q[1] === s.b); if (!q) b.s.push(q = [s.i, s.b, ts, ts, 0, 0]); q[2] = Math.min(q[2], ts); q[3] = Math.max(q[3], ts); q[4] += read; q[5] += edit; this.put(k, "b:" + o.id, q[3], b); }
  // ---------- what became of a change: only git's own word counts ----------
  // l: what is kept of a session for that: its paths with a change that is still open, and what git last said of its checkout (`work` of a Git event, git_work in cloud/claude_brain_relay.py)
  work(s) { return this.get("l:" + s.i) || { b: "", top: "", at: 0, open: [], heads: [], has: [], into: [], base: "", since: 0, is: "", files: [], more: false, sig: "" }; }
  facts(s, o, w, ts) {
    const l = this.work(s), at = Math.min(Number(w.at) || ts, ts), list = (x, n, k) => (Array.isArray(x) ? x : []).slice(0, n).map((v) => String(v).slice(0, k)); if (at < l.at) return;
    if (!Array.isArray(w.files)) { if (!w.is || w.is !== l.is) return; }   // "as before", and the one before never came
    else { const base = String(w.base || "").slice(0, 200); if (base !== l.base) l.since = at; Object.assign(l, { is: String(w.is || ""), base, files: list(w.files, 400, 501), more: !!w.more, has: list(w.has, 40, 12), into: list(w.into, 80, 12), lost: list(w.lost, 20, 200) }); const h = String(w.head || "").slice(0, 12); if (h) l.heads = [h, ...l.heads.filter((q) => q !== h)].slice(0, 20); l.head = h; }
    const sig = JSON.stringify([l.is, s.b, s.top, o.id]), was = { b: l.b, top: l.top, at: l.at }; l.at = at; l.b = s.b; l.top = s.top; const news = l.sig !== sig; l.sig = sig;
    let early = false; const files = new Map(l.files.map((f) => [f.slice(1), f[0]])), all = this.list("s").map((r) => r.d).filter((q) => q.o === o.id && q.i !== s.i && q.ended == null).map((q) => [q, this.work(q)]), own = [[s, l], ...all.filter((q) => q[1].at)];
    if (news) l.open = this.judge(s, o, l, (q, c, path) => {
      const mark = files.get(path);
      if (q[1] !== s.b) {   // the branch was changed in the same checkout: what was not committed yet went along; so did what was edited before git was asked
        if (was.top !== s.top || q[1] !== was.b || c.t >= at) { if (q[1] === was.b && c.t >= at) early = true; return; } const dead = (l.lost || []).includes(q[1]);
        if (mark && mark !== "=" && (dead || (mark !== " " ? !c.h : c.t > was.at))) { q[1] = s.b; c.k = this.branch(o, s.b, ts); } else if (dead && !l.more) c.g = [at, "branch"]; else return;
      }
      if (c.t >= at) early = true; if (c.t >= at || c.g) return; const first = l.base[0] === "@" && c.t < l.since;   // edited after git was asked, or before there was anything to compare it with
      if (mark === "-") c.g = [at, "deleted"]; else if (mark === "=") c.g = [at, "merged", l.base]; else if (!mark) { if (!l.more && !first) c.g = c.h && l.base[0] !== "@" && l.into.includes(l.head) ? [at, "merged", l.base] : [at, "same", l.base[0] === "@" ? "" : l.base]; } else if (mark === " " && l.head) c.h = [l.head, ...(c.h || []).filter((h) => h !== l.head)].slice(0, HEADS);
    }, own, ts);
    if (early) l.sig = ""; this.put("l:" + s.i, "l", ts, l); for (const [q, z] of all) if (z.heads.some((h) => l.has.includes(h) || l.into.includes(h))) { const n = z.open.length; z.open = this.judge(q, o, z, null, [[s, l]], ts); if (z.open.length !== n) this.put("l:" + q.i, "l", q.last, z); }
  }
  // goes through the open changes of a session: `own` (what its own checkout says), then which other branch holds a commit it is in. Gives those still open
  judge(s, o, l, own, others, ts) {
    return l.open.filter((path) => {
      const k = `b:${o.id}:${path}`, b = this.get(k); if (!b || !b.s) return false; let open = false, moved = false; const was = JSON.stringify(b.s);
      for (const q of [...b.s]) { const c = q[6]; if (q[0] !== s.i || !c || c.g) continue; const br = q[1]; if (own) own(q, c, path); if (q[1] !== br) moved = q;
        if (!c.g && c.h) for (const [z, w] of others) { if (w.b && w.b !== q[1] && !/^detached /.test(w.b) && !(c.n || []).some((n) => n[0] === w.b) && c.h.some((h) => w.has.includes(h))) (c.n ||= []).push([w.b, w.at]); if (l.base && l.base[0] !== "@" && w.base && c.h.some((h) => w.into.includes(h))) { c.g = [w.at, "merged", l.base]; break; } }
        if (!c.g) open = true; }
      if (moved) { b.s.splice(b.s.indexOf(moved), 1); this.join(b, moved); } if (JSON.stringify(b.s) !== was) this.put(k, "b:" + o.id, Math.max(...b.s.map((q) => q[3])), b); return open;
    });
  }
  commit(s, o, h, title, branch, ts) { const k = `c:${o.id}:${h}`; if (!this.get(k)) this.put(k, "c:" + o.id, ts, { k: o.commits++, h, t: Math.round(ts), n: title, i: s.i, b: branch }); }
  session(id, ts) { return this.get("s:" + id) || { id, i: ++this.at.s, o: null, w: null, first: ts, last: ts, ended: null, wait: 0, root: "", top: "", b: "" }; }

  step(seq, ts, id, body) { this.read(seq, ts, id, body); const r = this.get("s:" + id); this.put("s:" + id, "s", r.last, r); if (r.o != null) this.keepOffice(this.office(r.o), 0); }   // whatever was changed since the last write is written
  read(seq, ts, id, body) {
    const kind = (KIND.exec(body) || [])[1] || "", s = this.session(id, ts), gap = ts - s.last > holds(s); s.first = Math.min(s.first, ts); s.last = Math.max(s.last, ts); this.put("s:" + id, "s", s.last, s);
    if (/^Post/.test(kind)) s.wait = 0; else if (kind === "PermissionRequest") s.wait = ts; let e = null; const o0 = s.o != null && this.office(s.o); if (o0) this.keepOffice(o0, ts);
    if (READ.has(kind) || (kind === "PreToolUse" && FILES.test(body)) || (kind === "PostToolUse" && (EDITED.test(body) || COMMIT.test(body))) || (!s.root && body.includes('"cwd":'))) try { e = JSON.parse(body).event; } catch { /* an odd event says nothing */ }
    if (e && !s.root && e.cwd) s.root = String(e.cwd).slice(0, 500); if (s.o == null && s.root) s.o = this.home(s.root, ts).id; if (e && s.o != null && kind === "Git" && !this.belongs(s, e, ts)) e = null;
    const back = s.ended != null && ["SessionStart", "UserPromptSubmit", "PreToolUse"].includes(kind) && ts >= s.ended; if (back) s.ended = null;
    const o = s.o == null ? null : this.office(s.o); if (o) { const none = o.at == null; if (none) { o.at = this.place(o, ts); this.keepOffice(o, ts); } if (none || s.w == null || gap || back) this.wing(s, o, ts, true); } if (!e) return;
    const x = e.tool_input && typeof e.tool_input === "object" ? e.tool_input : {}, tool = String(e.tool_name || "");
    if (kind === "SessionEnd") { s.ended = ts; s.wait = 0; } else if (kind === "Git") { if (e.branch) s.b = String(e.branch).slice(0, 200); if (o && s.b && s.top && e.work && typeof e.work === "object" && !/^detached /.test(s.b)) this.facts(s, o, e.work, ts); } else if (kind === "UserPromptSubmit" || kind === "Stop") { if (!e.agent_id) s.wait = 0; }
    else if (kind === "SubagentStart" && o && e.agent_id && (o.crew || 0) < CREW) {   // how many may rest in its break room at once: the most subagents its running sessions had at one time, never less again
      const a = String(e.agent_id).slice(0, 40), l = s.subs ||= []; if (!l.includes(a)) l.push(a); o.crew = Math.max(o.crew || 0, this.list("s").map((r) => r.d).filter((q) => q.i !== s.i && q.o === o.id && q.ended == null && ts - q.last < holds(q)).reduce((n, q) => n + (q.subs || []).length, l.length)); }
    else if (kind === "PreToolUse" && o) { s.wait = tool === "AskUserQuestion" ? ts : 0; const once = !(s.nb && seq <= this.at.seq0);   // what a note counted already
      if (tool === "Bash") for (const [f, r] of filesIn(x.command)) this.touch(s, o, f, ts, r ? 1 : 0, 0); else { const f = x.file_path || x.notebook_path || x.path, w = EDITS.has(tool); if (typeof f === "string" && tool !== "AskUserQuestion") this.touch(s, o, f, ts, w ? 0 : 1, w && once ? 1 : 0); } }
    else if (kind === "PostToolUse" && o && EDITS.has(tool)) { const f = x.file_path || x.notebook_path; if (typeof f === "string" && !(s.nb && seq <= this.at.seq0)) this.change(s, o, f, ts, editDid(tool, x)); }
    else if (kind === "PostToolUse" && o && tool === "Bash" && COMMIT.test(String(x.command || ""))) { const m = /^\[([^\]\s]+)(?: \([^)]*\))? ([0-9a-f]{7,40})\]\s*(.*)$/m.exec(words(e.tool_response)); if (m) { s.b = m[1].slice(0, 200); this.commit(s, o, m[2].slice(0, 7), m[3].trim().slice(0, 120), s.b, ts); } }
  }
  // a session known only by its note: from before there were offices
  past(b) {
    if (b.first > this.now() - this.window || !b.root || this.get("s:" + b.session)) return; const s = this.session(b.session, b.first ?? b.last); Object.assign(s, { root: b.root, b: b.branch || "", last: b.last, nb: 1 }); const o = this.home(b.root, b.first), pr = (b.prs || []).find((p) => base(p[0]).toLowerCase() === base(b.root).toLowerCase()); s.o = o.id; this.put("s:" + s.id, "s", s.last, s); if (pr) this.belongs(s, { repo: "github.com/" + pr[0] }, b.last);
    const to = this.office(s.o); this.keepOffice(to, b.last); for (const [p, c] of Object.entries(b.files || {})) { this.touch(s, to, p, b.last, 0, c[0]); if (c[0]) this.change(s, to, p, b.last, { p: c[1] || 0, m: c[2] || 0, f: [], e: c[0] }, true); } for (const c of b.commits || []) this.commit(s, to, c[1], c[2], s.b, c[0]); this.keepOffice(to, 0); this.put("s:" + s.id, "s", s.last, s);
  }

  fold(most = FOLD_ROWS) {
    this.at = this.store.get("m")?.d || { v: 0, o: 0, s: 0, seq: 0, seq0: this.notes ? this.notes.at() : 0, notes: 0 }; this.rows = new Map(); let n = 0, chars = 0, behind = false;
    if (this.at.notes >= 0) { const l = this.notes ? this.notes.past(this.at.notes, NOTES) : []; for (const t of l) try { this.past(JSON.parse(t)); } catch { /* an odd note */ } this.at.notes = l.length < NOTES ? -1 : this.at.notes + l.length; behind = this.at.notes >= 0; n = l.length; }
    if (!behind) for (const r of this.events(this.at.seq, most + 1)) { if (n >= most || chars >= FOLD_CHARS) { behind = true; break; } try { this.step(r.seq, r.ts, r.session, r.body); } catch { /* an event of an odd shape says nothing */ } this.at.seq = r.seq; n++; chars += r.body.length; }
    if (n || !this.swept) { this.flush(); this.store.put({ k: "m", g: "m", t: 9e12, v: this.at.v, d: this.at }); } this.due = behind ? FOLD_EVERY : 0; const t = this.now(); if (t - this.swept > DAY / 4) { this.swept = t; this.sweep(t - this.keep); } return behind;
  }
  // what was not used for so long goes; of a book its empty place stays, as long as the office does
  sweep(t) {
    for (const r of this.store.old(t)) { const id = r.g.slice(2), o = this.office(id); if (o && !o.gone && o.last >= t) this.gap(id, r.d); }
    for (const r of this.list("o")) if (r.d.gone || r.d.last < t) for (const b of this.list("b:" + r.d.id)) if (b.d.h != null) this.put(`h:${r.d.id}:${b.d.k}`, b.g, 0, b.d);
    this.flush(); this.store.drop(t); this.rows = new Map(); const m = this.store.get("m"); if (m) this.store.put({ ...m, v: this.at.v, d: this.at });
  }
  append(n) { try { this.due += n; if (this.due >= FOLD_EVERY) this.fold(); } catch (err) { console.error("offices:", err?.name); } }   // storing an event never fails because of an office

  // GET /offices?since=V&open=id:V,id:V : the offices and the sessions of the last days that changed since V, and of each office asked for its books and commits (and all its sessions, whose numbers the books name)
  view(since = 0, open = []) {
    const behind = this.fold(), from = this.now() - this.window, ask = new Map(open), out = { v: this.at.v, behind, offices: this.list("o", since).map((r) => r.d), sessions: [], books: {}, commits: {} };
    const low = Math.min(since, ...ask.values()); for (const r of this.list("s", low)) { const s = r.d, own = ask.get(s.o); if ((r.v > since && r.t >= from) || (own != null && r.v > own)) out.sessions.push(s); }
    for (const [id, v] of ask) { out.books[id] = this.list("b:" + id, v).map((r) => r.d); out.commits[id] = this.list("c:" + id, v).map((r) => r.d); } this.rows = new Map(); return JSON.stringify(out);
  }
}
export const openArgs = (p) => [Math.max(0, +p.get("since") || 0), String(p.get("open") || "").split(",").map((q) => q.split(":").map(Number)).filter((q) => q[0] > 0 && q[1] >= 0).slice(0, 500)];

export function sqlOffices(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS office (k TEXT PRIMARY KEY, g TEXT NOT NULL, t REAL NOT NULL, v INTEGER NOT NULL, d TEXT NOT NULL) WITHOUT ROWID"); sql.exec("CREATE INDEX IF NOT EXISTS office_group ON office(g, v)"); sql.exec("DROP INDEX IF EXISTS office_time");   // it cost a row written for every row kept, and is asked for only by the clean-up every six hours
  const row = (r) => ({ ...r, d: JSON.parse(r.d) });
  return { get: (k) => { const r = sql.exec("SELECT k, g, t, v, d FROM office WHERE k = ?", k).toArray()[0]; return r ? row(r) : null; }, list: (g, v) => sql.exec("SELECT k, g, t, v, d FROM office WHERE g = ? AND v > ? ORDER BY v", g, v).toArray().map(row),
    put: (r) => { sql.exec("INSERT INTO office (k, g, t, v, d) VALUES (?, ?, ?, ?, ?) ON CONFLICT (k) DO UPDATE SET g = excluded.g, t = excluded.t, v = excluded.v, d = excluded.d", r.k, r.g, r.t, r.v, JSON.stringify(r.d)); }, old: (t) => sql.exec("SELECT k, g, t, v, d FROM office WHERE g >= 'b:' AND g < 'b;' AND +t < ?", t).toArray().map(row).filter((r) => r.d.s), drop: (t) => { sql.exec("DELETE FROM office WHERE t < ?", t); } };
}
export const sqlPast = (sql, at) => ({ at, past: (from, n) => sql.exec("SELECT b FROM notes ORDER BY json_extract(b, '$.first'), session LIMIT ? OFFSET ?", n, from).toArray().map((r) => r.b) });
// the same without a database
export function listOffices(m = new Map()) { const copy = (r) => ({ ...r, d: JSON.parse(r.d) }); return { get: (k) => m.has(k) ? copy(m.get(k)) : null, list: (g, v) => [...m.values()].filter((r) => r.g === g && r.v > v).sort((a, b) => a.v - b.v).map(copy), put: (r) => { m.set(r.k, { k: r.k, g: r.g, t: r.t, v: r.v, d: JSON.stringify(r.d) }); }, old: (t) => [...m.values()].filter((r) => r.t < t && r.g.startsWith("b:")).map(copy).filter((r) => r.d.s), drop: (t) => { for (const [k, r] of m) if (r.t < t) m.delete(k); } }; }
