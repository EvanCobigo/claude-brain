// What the relay remembers. Events are kept for 7 days; of every session a short note stays for much longer: what it was asked, which
// files it changed, its commits and pull requests, its tokens by hour and model. The notes are worked out from the events in the order they
// arrived, a batch at a time, from a cursor that never goes back: nothing here scans the events table, and nothing is counted twice.
// Two things read them: the pages when they open (GET /sessions: which sessions there are, so only the ones looked at are downloaded) and the
// memory view (GET /memory). A note holds no reply, no code, no command and no output: only the short goal line of each prompt (ASK_CHARS).
// Used by the worker and the dev relay; the rules are pure and tested by test/memory.test.mjs, which compares them with the viewer's own counts.

export const DAYS = 400;               // how long a note is kept after the session's last event (MEMORY_DAYS on the worker; 0: no longer than its events)
export const ASK_CHARS = 140;          // of a prompt only its goal line, as the pages show it
export const FOLD_EVERY = 200;         // an append reads new events into the notes once this many wait: one write for many events
export const FOLD_ROWS = 4_000, FOLD_CHARS = 12_000_000;   // one batch; what is left waits for the next one
const DAY = 86400, SLOT = 300, HOUR = 3600;
const MOST = { files: 3000, asked: 300, commits: 500, prs: 100, ids: 1500, slots: 700, uses: 3000, agents: 1000, limits: 50 };   // technical ceilings, far above what a session has

// The parts of a note. h: what the pages need to open; b: what the memory view shows; o: what only the counting needs
export const fresh = (id) => ({
  h: { session: id, first: null, last: 0, events: 0, root: "", goal: "", ended: null, turn: 0, wait: 0, tok: [], lim: [] },
  b: { session: id, first: null, last: 0, root: "", branch: "", model: "", asked: [], prompts: 0, calls: 0, fails: 0, agents: 0, busy: 0, tests: [0, 0], tools: {}, files: {}, commits: [], prs: [], use: [] },
  o: { ids: [], agents: [] },
});

const hash = (s) => { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + (s.length % 36).toString(36); };
const push = (list, x, most) => { list.push(x); if (list.length > most) list.shift(); };
const oneLine = (s, n) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).replace(/[\ud800-\udbff]$/, "") + "…" : s; };
const lines = (s) => typeof s === "string" && s.length ? s.split("\n").length - (s.endsWith("\n") ? 1 : 0) || 1 : 0;
const slash = (p) => String(p).replace(/\\/g, "/");
function rel(root, p) { p = slash(p); const r = slash(root || "").replace(/\/$/, ""); return r && p.toLowerCase().startsWith(r.toLowerCase() + "/") ? p.slice(r.length + 1) : p.replace(/^\.\//, ""); }
// one short line of what was asked: without tags the harness adds, code blocks and markdown
export const goalLine = (t) => oneLine(String(t || "").slice(0, 20_000).replace(/<(system-reminder|task-notification|command-[a-z]+|local-command-[a-z]+|pasted_content|ide_[a-z_]+)[^>]*>[\s\S]*?<\/\1>/g, " ").replace(/<[^>]{1,80}>/g, " ").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]+/g, " "), ASK_CHARS);
export const GO_ON = /^((ok(ay)?|yes|yep|yeah|no|sure|please|thanks?|thank you|go( on| ahead)?|continue|proceed|next|keep going|carry on|do it|now|great|good|perfect|nice|and)[\s.,!?]*)+$/i;   // says nothing about the work
export const TEST_CMD = /cargo (test|nextest)|npm (run )?test|npm t\b|yarn test|pnpm test|bun test|pytest|unittest|go test|jest|vitest|mvn test|gradle test|dotnet test|rspec|phpunit|ctest/i;   // as in the pages
const words = (r) => typeof r === "string" ? r : r && typeof r === "object" ? [r.stdout, r.stderr, r.output, r.error, ...(Array.isArray(r.content) ? r.content.map((c) => c?.text) : [])].filter((x) => typeof x === "string").join("\n") : "";
const prOf = (text) => { const m = /github\.com\/([^\s/]+)\/([^\s/]+)\/pull\/(\d+)/.exec(text); return m ? { repo: m[1] + "/" + m[2], n: +m[3] } : null; };
const titleOf = (cmd) => { const m = /(?:--title|-t)(?:=|\s+)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+)/.exec(cmd); return m ? m[1].replace(/^["']|["']$/g, "") : ""; };
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

// which stored events say something beyond "it was here": the others are not even parsed
const KIND = /"hook_event_name":"(\w+)"/, READ = new Set(["SessionStart", "SessionEnd", "UserPromptSubmit", "PreToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied", "Usage", "Limit", "Git", "Stop", "StopFailure", "Interrupt", "SubagentStart"]);
const TELLS = /"tool_name":"(?:Bash|[^"]*pull_request[^"]*)"/;

// one stored event into the note of its session
export function step(N, ts, body) {
  const { h, b, o } = N, kind = (KIND.exec(body) || [])[1] || "";
  h.events++; h.first = b.first = h.first == null ? ts : Math.min(h.first, ts); h.last = b.last = Math.max(h.last, ts);
  if (/^Post|^PermissionDenied/.test(kind)) h.wait = 0;
  if (!(READ.has(kind) || (kind === "PostToolUse" && TELLS.test(body)) || (!h.root && body.includes('"cwd":')))) return;
  let e; try { e = JSON.parse(body).event || {}; } catch { return; }
  const ag = e.agent_id || "main", main = ag === "main", tool = String(e.tool_name || ""), x = e.tool_input && typeof e.tool_input === "object" ? e.tool_input : {};
  if (typeof e.ai === "string" && e.ai) h.ai = b.ai = e.ai.slice(0, 40);
  if (!h.root && e.cwd) h.root = b.root = String(e.cwd).slice(0, 500);
  if (!main && kind !== "SubagentStop") { const k = hash(ag); if (!o.agents.includes(k)) { push(o.agents, k, MOST.agents); b.agents++; } }
  const rest = () => { if (h.turn) { b.busy += Math.max(0, ts - h.turn); h.turn = 0; } h.wait = 0; };
  if (kind === "SessionStart") h.ended = null;
  else if (kind === "SessionEnd") { rest(); h.ended = ts; }
  else if (kind === "UserPromptSubmit") {
    if (!main || !String(e.prompt || "").trim() || /^\s*<task-notification>/.test(e.prompt)) return;   // Claude Code's own notices are no prompts of yours
    rest(); h.turn = ts; h.ended = null; b.prompts++; const g = goalLine(e.prompt); if (g && (!GO_ON.test(g) || !b.asked.length)) { h.goal = g; push(b.asked, [Math.round(ts), g], MOST.asked); }
  } else if (kind === "Stop" || kind === "StopFailure" || kind === "Interrupt") { if (main) rest(); }
  else if (kind === "PermissionRequest") h.wait = ts;
  else if (kind === "Limit") push(h.lim, ts, MOST.limits);
  else if (kind === "Git") b.branch = String(e.branch || "").slice(0, 200);
  else if (kind === "Usage") {
    if (e.message_id) { const k = hash(e.message_id); if (o.ids.includes(k)) return; push(o.ids, k, MOST.ids); } if (e.model === "<synthetic>") return;
    const u = [e.input, e.output, e.cache_read, e.cache_write_5m, e.cache_write_1h].map((v) => +v || 0), sum = u.reduce((p, q) => p + q, 0), hr = Math.floor(ts / HOUR), model = String(e.model || "").slice(0, 80), slot = Math.floor(ts / SLOT);
    let r = b.use.findLast((q) => q[0] === hr && q[1] === model); if (!r) push(b.use, r = [hr, model, 0, 0, 0, 0, 0], MOST.uses); u.forEach((v, i) => { r[i + 2] += v; });
    const s = h.tok.findLast((q) => q[0] === slot); if (s) s[1] += sum; else push(h.tok, [slot, sum], MOST.slots); if (main && model) b.model = model;
  } else if (kind === "PreToolUse") {
    b.calls++; const nm = tool.slice(0, 120) || "?"; b.tools[nm] = (b.tools[nm] || 0) + 1; h.wait = tool === "AskUserQuestion" ? ts : 0; if (!h.turn && main) h.turn = ts;
    const f = EDITS.has(tool) && (tool === "NotebookEdit" ? x.notebook_path || x.file_path : x.file_path); if (!f) return;
    const p = rel(h.root, f).slice(0, 500), c = Object.hasOwn(b.files, p) ? b.files[p] : Object.keys(b.files).length < MOST.files ? (b.files[p] = [0, 0, 0]) : null; if (!c) return;
    c[0]++; if (tool === "Write") c[1] += lines(x.content); else if (tool === "NotebookEdit") c[1] += lines(x.new_source); else for (const q of tool === "MultiEdit" ? (Array.isArray(x.edits) ? x.edits : []) : [x]) { c[1] += lines(q?.new_string); c[2] += lines(q?.old_string); }
  } else if (kind === "PostToolUseFailure") { if (e.is_interrupt === true) { if (main) rest(); return; } b.fails++; if (tool === "Bash" && TEST_CMD.test(String(x.command || ""))) b.tests[0]++; }
  else if (kind === "PostToolUse") {
    const r = e.tool_response, out = words(r), cmd = tool === "Bash" ? String(x.command || "") : "", pr = (p, title) => { if (p && !b.prs.some((q) => q[0] === p.repo && q[1] === p.n)) push(b.prs, [p.repo, p.n, oneLine(title, 120), "open"], MOST.prs); }, over = (n, how) => { for (const q of b.prs) if (q[1] === n && q[3] === "open") q[3] = how; };
    if (cmd) {
      if (TEST_CMD.test(cmd) && !(r && (r.backgroundTaskId || r.taskId || r.shellId))) { let bad = 0; for (const l of out.split("\n")) if (!/^\s*Test Suites/.test(l)) for (const m of l.matchAll(/(\d+)\s+failed\b/g)) bad += +m[1]; b.tests[0]++; if (!(r && r.exit_code) && !bad) b.tests[1]++; }
      if (/\bgit\b[^|;&\n]*\bcommit\b/.test(cmd)) { const m = /^\[([^\]\s]+)(?: \([^)]*\))? ([0-9a-f]{7,40})\]\s*(.*)$/m.exec(out); if (m && !b.commits.some((c) => c[1] === m[2].slice(0, 7))) { push(b.commits, [Math.round(ts), m[2].slice(0, 7), oneLine(m[3], 120)], MOST.commits); b.branch = m[1].slice(0, 200); } }
      if (/\bgh\s+pr\s+create\b/.test(cmd)) pr(prOf(out), titleOf(cmd));
      else { const m = /\bgh\s+pr\s+(merge|close)\b([^|;&\n]*)/.exec(cmd); if (m) over(+((/(?:^|\s)#?(\d+)(?:\s|$)/.exec(m[2]) || [])[1] || (prOf(m[2]) || prOf(out) || {}).n || 0), m[1] === "merge" ? "merged" : "closed"); }
    } else if (/create_pull_request$/.test(tool)) { let a = r; if (typeof a === "string") try { a = JSON.parse(a); } catch { a = null; } pr(prOf(out + " " + String(a?.html_url || a?.url || "")) || (a?.number ? { repo: [x.owner, x.repo].filter(Boolean).join("/") || "repo", n: +a.number } : null), x.title || a?.title); }
    else { const n = +(x.pullNumber || x.pull_number || x.number || 0); if (/merge_pull_request$/.test(tool)) over(n, "merged"); else if (/update_pull_request$/.test(tool) && x.state === "closed") over(n, "closed"); }
  }
}

// ---------- the relay's side. `store` keeps the notes: after(seq, n) gives the next n events {seq, ts, session, body} above it, in order
export class Memory {
  constructor({ store, days = DAYS, events = 7 * DAY, now = () => Date.now() / 1000 }) { Object.assign(this, { store, events, now }); this.keep = Math.max(events, (Number.isFinite(+days) && +days >= 0 ? +days : DAYS) * DAY); this.due = FOLD_EVERY; this.swept = 0; }

  // reads the events that no note knows yet. behind: there are more
  fold(most = FOLD_ROWS) {
    const at = this.store.at(), by = new Map(); let seq = at, n = 0, chars = 0, behind = false;
    for (const r of this.store.after(at, most + 1)) {
      if (n >= most || chars >= FOLD_CHARS) { behind = true; break; }
      let N = by.get(r.session); if (!N) by.set(r.session, N = this.store.load(r.session) || fresh(r.session));
      try { step(N, r.ts, r.body); } catch { /* an event of an odd shape says nothing */ }
      seq = r.seq; n++; chars += r.body.length;
    }
    if (n) { for (const [id, N] of by) this.store.save(id, N); this.store.setAt(seq); } this.due = behind ? FOLD_EVERY : 0;
    const t = this.now(); if (t - this.swept > DAY / 4) { this.swept = t; this.store.drop(t - this.keep); }
    return { at: seq, behind };
  }
  append(n) { try { this.due += n; if (this.due >= FOLD_EVERY) this.fold(); } catch (err) { console.error("memory:", err?.name); } }   // storing an event never fails because of a note

  // GET /sessions: every session whose events are still here, newest first, and the number of the last event they cover: a page polls on from there. With
  // each go its tokens by hour and model (`use`, as in the memory), so a page knows what it cost without its events
  sessions() { const { at, behind } = this.fold(), from = this.now() - this.events; return `{"sessions":[${this.store.heads(from).join(",")}],"head":${at},"behind":${behind}}`; }
  // GET /memory: all notes, newest first. `events`: a session younger than this many seconds can still be opened
  notes() { const { behind } = this.fold(); return `{"notes":[${this.store.bodies().join(",")}],"events":${Number.isFinite(this.events) ? this.events : 1e12},"behind":${behind}}`; }
}

export function sqlNotes(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS notes (session TEXT PRIMARY KEY, last REAL NOT NULL, h TEXT NOT NULL, b TEXT NOT NULL, o TEXT NOT NULL)");
  sql.exec("CREATE TABLE IF NOT EXISTS notes_at (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL)");
  const row = (q, ...a) => sql.exec(q, ...a).toArray(), col = (k) => (r) => r[k];
  return {
    at: () => row("SELECT seq FROM notes_at WHERE id = 1")[0]?.seq || 0, setAt: (s) => { sql.exec("INSERT INTO notes_at (id, seq) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET seq = excluded.seq", s); },
    after: (s, n) => sql.exec("SELECT seq, ts, session, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?", s, n),
    load: (id) => { const r = row("SELECT h, b, o FROM notes WHERE session = ?", id)[0]; return r ? { h: JSON.parse(r.h), b: JSON.parse(r.b), o: JSON.parse(r.o) } : null; },
    save: (id, N) => { sql.exec("INSERT INTO notes (session, last, h, b, o) VALUES (?, ?, ?, ?, ?) ON CONFLICT (session) DO UPDATE SET last = excluded.last, h = excluded.h, b = excluded.b, o = excluded.o", id, N.h.last, JSON.stringify(N.h), JSON.stringify(N.b), JSON.stringify(N.o)); },
    heads: (from) => row("SELECT h, json_extract(b, '$.use') AS u FROM notes WHERE last >= ? ORDER BY last DESC", from).map((r) => `${r.h.slice(0, -1)},"use":${r.u || "[]"}}`), bodies: () => row("SELECT b FROM notes ORDER BY last DESC").map(col("b")), drop: (t) => { sql.exec("DELETE FROM notes WHERE last < ?", t); },
  };
}
// the same without a database, over the dev relay's list of events (rows[i] has seq i + 1)
export function listNotes(rows, m = new Map()) {
  let at = 0; const all = () => [...m.values()].map((t) => JSON.parse(t)).sort((a, b) => b.h.last - a.h.last);
  return { at: () => at, setAt: (s) => { at = s; }, *after(s, n) { for (let i = s; i < rows.length && i < s + n; i++) yield rows[i]; }, load: (id) => m.has(id) ? JSON.parse(m.get(id)) : null, save: (id, N) => { m.set(id, JSON.stringify(N)); },
    heads: (from) => all().filter((N) => N.h.last >= from).map((N) => JSON.stringify({ ...N.h, use: N.b.use })), bodies: () => all().map((N) => JSON.stringify(N.b)), drop: (t) => { for (const [id, v] of m) if (JSON.parse(v).h.last < t) m.delete(id); } };
}
