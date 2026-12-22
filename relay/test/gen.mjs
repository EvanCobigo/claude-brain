// Seeded random sessions with every kind of event build() handles, and a strict comparison of two states
// (used by build.test.mjs: the incremental build must give exactly what a full build gives).
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// n events of one session: [{ ts, event }], in the order they reach the viewer. late: the share that arrives after later ones; files: how many
// different files; odd: also half-broken events (missing fields, wrong types)
export function genSession(seed, n, { sid = "s1", t0 = 1.7e9, late = 0, files = 60, odd = false, step = 1 } = {}) {
  const r = rng(seed), int = (k) => Math.floor(r() * k), pick = (a) => a[int(a.length)], chance = (p) => r() < p;
  const dirs = ["src", "src/auth", "relay/src", "tests", "docs", "a/b/c/d", ""], exts = ["rs", "py", "js", "ts", "md", "json", "html", "go"];
  const file = () => { const k = int(files), d = dirs[k % dirs.length], x = exts[(k * 7) % exts.length]; return "/r/" + (d ? d + "/" : "") + (k % 11 === 3 ? "test_f" + k + ".py" : k % 23 === 5 ? "CLAUDE.md" : k % 29 === 7 ? "PLAN.md" : "f" + k + "." + x); };
  const code = () => pick(["fn alpha_%() {}\n#[test]\nfn check_%() { assert!(true); }\n", "def test_%():\n    pass\ndef helper_%(a):\n    return a\n", "import { x } from 'pkg-%';\nexport const go% = (a) => a + 1;\nfunction run%() {}\n", "plain words number %\nand a second line", ""]).replaceAll("%", int(9));
  const out = [], open = [], subs = []; let ts = t0, id = 0, msg = 0, pr = 10, commit = 0xabc1234, bg = 0;
  const push = (kind, o = {}, ag) => { const event = { hook_event_name: kind, session_id: sid, ...(chance(.93) ? { cwd: "/r" } : {}), ...(ag ? { agent_id: ag, agent_type: "Explore" } : {}), ...o }; out.push({ ts, event }); };
  const bash = () => pick([
    () => ({ command: `cat -n ${file().slice(3)} | head -20` }), () => ({ command: `cargo test --release ${chance(.5) ? "auth" : ""}` }), () => ({ command: "npm test" }), () => ({ command: `git add ${chance(.5) ? "-A" : file().slice(3)}` }),
    () => ({ command: `git commit -am "work ${id}"` }), () => ({ command: `git checkout -b feat/b${int(4)}` }), () => ({ command: "git push origin main" }), () => ({ command: `gh pr create --title "PR ${id}"` }), () => ({ command: `gh pr merge ${pr}` }),
    () => ({ command: `sed -i s/a/b/ ${file().slice(3)}` }), () => ({ command: `rm -f ${file().slice(3)}` }), () => ({ command: `echo hi > ${file().slice(3)}` }), () => ({ command: `curl -s https://site${int(9)}.dev/p/${int(9)}?q=1` }), () => ({ command: "npm run dev &" }),
    () => ({ command: `python serve${++bg % 3}.py`, run_in_background: true }), () => ({ command: "pkill -f serve1" }), () => ({ command: "npm run build -- --out dist/app.js" }), () => ({ command: `grep -rn alpha src && ls -la; wc -l ${file().slice(3)}` }), () => ({ command: "git status -s" }), () => ({ command: "cat <<EOF > a.txt\nx\nEOF" }), () => ({ command: "take screenshot --full" })])();
  const input = (t) => ({ Read: () => ({ file_path: file(), ...(chance(.3) ? { offset: 10, limit: 20 } : {}) }), NotebookRead: () => ({ notebook_path: "/r/n.ipynb" }), Edit: () => ({ file_path: file(), old_string: code(), new_string: code() }), Write: () => ({ file_path: file(), content: code() }),
    MultiEdit: () => ({ file_path: file(), edits: [{ old_string: code(), new_string: code() }, { old_string: "a", new_string: "b\nc" }] }), NotebookEdit: () => ({ notebook_path: "/r/n.ipynb", new_source: code() }), Bash: bash, Grep: () => ({ pattern: pick(["alpha", "fn \\w+", "TODO", "check"]) }), Glob: () => ({ pattern: "**/*." + pick(exts) }),
    WebFetch: () => ({ url: `https://site${int(9)}.dev/p/${int(9)}` }), WebSearch: () => ({ query: "how to " + int(20) }), Skill: () => ({ skill: "skill" + int(4) }), Agent: () => ({ description: "look at " + int(9), subagent_type: pick(["Explore", "Plan"]) }), Task: () => ({ description: "do " + int(9) }),
    TodoWrite: () => ({ todos: Array.from({ length: 1 + int(5) }, (_, i) => ({ content: "item " + i, activeForm: "doing " + i, status: pick(["pending", "in_progress", "completed"]) })) }), TaskCreate: () => ({ subject: "task " + id, activeForm: "tasking" }), TaskUpdate: () => ({ taskId: String(1 + int(5)), status: pick(["in_progress", "completed", "deleted"]) }),
    ExitPlanMode: () => ({}), AskUserQuestion: () => ({ questions: [] }), SendUserFile: () => ({ files: ["/r/out.png"] }), PushNotification: () => ({ message: "x" }), Artifact: () => ({ title: "page" }), KillShell: () => ({ shell_id: chance(.3) && subs.length ? pick(subs) : "b" + int(3) }), TaskStop: () => ({ task_id: subs.length ? pick(subs) : "b1" }),
    mcp__github__create_pull_request: () => ({ owner: "o", repo: "r", title: "New " + id }), mcp__github__merge_pull_request: () => ({ owner: "o", repo: "r", pullNumber: pr }), mcp__browser__navigate: () => ({ url: "https://app.dev/" + int(5) }), mcp__browser__screenshot: () => ({}), "mcp__claude-artifacts__publish_version": () => ({ title: "Art" + int(3) }) })[t]();
  const answer = (t, i) => { const c = String(i.command || "");
    if (t === "Read") return chance(.5) ? { file: { content: code() + "\nuse serde::Serialize;" } } : code();
    if (t === "Grep" || t === "Glob") return { filenames: Array.from({ length: int(12) }, file), content: Array.from({ length: 4 }, () => `${file()}:12:fn found_${int(9)}() {`).join("\n") };
    if (/commit/.test(c)) return { stdout: `[feat/b${int(4)} ${(commit += 977).toString(16)}] work done here\n 2 files changed` };
    if (/cargo test/.test(c)) return { stdout: `test auth::check_${int(9)} ... ok\ntest auth::check_${int(9)} ... FAILED\ntest result: ok. ${int(9)} passed; ${int(2)} failed` };
    if (/npm test/.test(c)) return { stdout: "Test Suites: 1 passed\nTests: 3 passed, 4 total\n ✓ alpha works (3 ms)\n ✕ beta", exit_code: int(2) };
    if (/pr create/.test(c)) return { stdout: `https://github.com/o/r/pull/${++pr}` };
    if (/build/.test(c)) return { stdout: "wrote dist/app.js 12kB\nwrote dist/app.css" };
    if (i.run_in_background) return { backgroundTaskId: "b" + bg % 3 };
    if (t === "Agent" || t === "Task") return pick([{ agentId: subs.length && chance(.7) ? pick(subs) : "a" + int(9) }, { isAsync: true, agentId: subs.length ? pick(subs) : "a0" }, { status: "async_launched" }, "done"]);
    if (t === "WebSearch") return { results: [{ url: `https://site${int(9)}.dev/p/${int(9)}` }, "see https://x.org/a." ] };
    if (t === "WebFetch") return "links: https://other.dev/z and https://site1.dev/p/1";
    if (/create_pull/.test(t)) return { number: ++pr, html_url: `https://github.com/o/r/pull/${pr}` };
    return pick([{ stdout: "x".repeat(int(9000)) }, "ok", {}, null, { content: [{ type: "text", text: "done" }] }]); };
  const tools = ["Read", "Read", "Read", "Edit", "Edit", "Write", "MultiEdit", "NotebookRead", "NotebookEdit", "Bash", "Bash", "Bash", "Bash", "Bash", "Grep", "Glob", "WebFetch", "WebSearch", "Skill", "Agent", "Task", "TodoWrite", "TaskCreate", "TaskUpdate", "ExitPlanMode", "AskUserQuestion", "SendUserFile", "PushNotification", "Artifact", "KillShell", "TaskStop", "mcp__github__create_pull_request", "mcp__github__merge_pull_request", "mcp__browser__navigate", "mcp__browser__screenshot", "mcp__claude-artifacts__publish_version"];
  const again = [];   // calls made before, made again now and then (loops, re-runs, re-reads)
  push("SessionStart");
  while (out.length < n) {
    ts += r() < .02 ? r() * 400 : r() < .15 ? 0 : r() * step; const x = r(), ag = subs.length && chance(.35) ? pick(subs) : undefined;
    if (x < .3 || open.length > 6) {
      if (open.length && (open.length > 6 || chance(.55))) { const c = open.splice(int(open.length), 1)[0], bad = chance(.12);
        if (bad) push("PostToolUseFailure", { tool_name: c.t, tool_input: c.i, tool_use_id: c.id, ...(chance(.1) ? { is_interrupt: true } : {}), error: pick(["exit 1\nboom", "Permission denied by user", "The user doesn't want to proceed", ""]) }, c.ag);
        else push("PostToolUse", { tool_name: c.t, tool_input: c.i, tool_use_id: c.id, tool_response: answer(c.t, c.i) }, c.ag); }
      else { let t = pick(tools), i = input(t); if (again.length && chance(.15)) [t, i] = pick(again); else if (again.length < 40) again.push([t, i]); const c = { t, i, id: "u" + ++id, ag }; open.push(c); push("PreToolUse", { tool_name: t, tool_input: i, tool_use_id: c.id }, ag); }
    }
    else if (x < .55) push("Usage", { message_id: chance(.9) ? "m" + ++msg : "m" + msg, model: pick(["claude-opus-5-5", "claude-sonnet-5", "claude-haiku-4-5", "<synthetic>", "other", "claude-opus-5-5[1m]"]), input: int(900), output: int(3000), cache_read: int(2) * int(250000), cache_write_5m: int(9000), think: int(5000) }, ag);
    else if (x < .7) push("Typed", { words: int(80), text: chance(.8) ? "Reply number " + out.length : "", preview: "" });
    else if (x < .74) push("UserPromptSubmit", { prompt: pick(["please fix the bug in the parser now", "go", "", "ultracode: check everything in the codebase", "  two  words "]) + (chance(.5) ? " " + out.length : "") });
    else if (x < .77) push("Stop", {}, chance(.2) ? ag : undefined);
    else if (x < .8) { const a = "a" + (subs.length + int(3)); if (chance(.7)) { if (subs.length < 30) subs.push(a); push("SubagentStart", { agent_type: pick(["Explore", "Plan", undefined]), ...(chance(.3) && open.length ? { parent_tool_use_id: pick(open).id } : {}) }, a); } else if (subs.length) push("SubagentStop", { last_assistant_message: chance(.2) ? "reached max turns" : "done" }, pick(subs)); }
    else if (x < .84) push("PermissionRequest", { tool_name: open.length ? open[open.length - 1].t : "Bash", tool_use_id: chance(.7) && open.length ? open[open.length - 1].id : undefined }, ag);
    else if (x < .85) push("PermissionDenied", { tool_name: "Bash", tool_use_id: chance(.6) && open.length ? pick(open).id : undefined }, ag);
    else if (x < .88) push("Notification", pick([{ notification_type: "permission_prompt" }, { notification_type: "idle_prompt" }, { message: "Claude needs your permission" }, { notification_type: "elicitation_dialog" }, {}]));
    else if (x < .9) push("Git", { branch: "main", dirty: int(5), pr: chance(.3) ? pr : undefined });
    else if (x < .91) push("Effort", { effort: pick(["high", "low", "ultracode", null]) });
    else if (x < .915) push("Limit", { text: pick(["limit reached, resets in 1h 5m", "resets |1700009999", "limit"]) });
    else if (x < .93) push(pick(["PreCompact", "PostCompact"]));
    else if (x < .94) push(pick(["Interrupt", "StopFailure"]));
    else if (x < .943) { push("SessionEnd"); if (chance(.7)) push("SessionStart"); }
    else if (odd && x < .99) pick([
      () => push("PreToolUse"), () => push("PostToolUse", { tool_name: "Edit" }), () => push("PreToolUse", { tool_name: "Bash", tool_input: { command: 7 } }), () => push("PreToolUse", { tool_name: "Read", tool_input: null }), () => push("Usage", {}), () => push("Nonsense", { a: 1 }), () => push(undefined),
      () => push("PreToolUse", { tool_name: "TodoWrite", tool_input: { todos: [null] } }), () => push("PreToolUse", { tool_name: "MultiEdit", tool_input: { file_path: "/r/x.rs", edits: 5 } }), () => push("PreToolUse", { tool_name: "Read", tool_input: { file_path: 9 } }), () => push("PostToolUseFailure", { error: { a: 1 } }), () => push("UserPromptSubmit", { prompt: { a: 1 } }),
      () => push("PostToolUse", { tool_name: "Grep", tool_input: { pattern: "x" }, tool_response: { filenames: [null, 4] } }), () => push("PreToolUse", { tool_name: "Grep", tool_input: { pattern: ["x"] } }), () => push("Typed", { text: 5 }), () => push("SubagentStop", {}, "ghost"), () => push("SubagentStart")])();
  }
  if (late) for (let i = out.length - 1; i > 0; i--) if (r() < late) { const e = out.splice(i, 1)[0]; out.splice(Math.min(out.length, i + 1 + int(12)), 0, e); }   // some reach the viewer after later ones, as transcript events do
  return out;
}

// where two states differ first ("" when they are equal): keys, order of Maps and Sets, array lengths, exact numbers, and which objects are shared
// (an object met twice in one must be the same object met twice in the other)
export function diff(a, b, skip = () => false) {
  const ab = new Map(), ba = new Map(), todo = [[a, b, "S"]];
  while (todo.length) {
    const [x, y, at] = todo.pop();
    if (x === null || y === null || typeof x !== "object") { if (typeof x === "function" && typeof y === "function") continue; if (!Object.is(x, y)) return `${at}: ${String(x).slice(0, 60)} | ${String(y).slice(0, 60)}`; continue; }
    if (typeof y !== "object") return `${at}: object | ${typeof y}`;
    if (ab.has(x) || ba.has(y)) { if (ab.get(x) !== y || ba.get(y) !== x) return `${at}: shared differently`; continue; }
    ab.set(x, y); ba.set(y, x);
    const tx = Object.prototype.toString.call(x); if (tx !== Object.prototype.toString.call(y)) return `${at}: ${tx} | another type`;
    {
      if (tx === "[object Map]" || tx === "[object Set]") { if (x.size !== y.size) return `${at}: size ${x.size} | ${y.size}`; const ey = [...y.entries()]; let i = 0; for (const [k, v] of x.entries()) { todo.push([k, ey[i][0], `${at}<key ${i}>`]); todo.push([v, ey[i][1], `${at}<${String(k).slice(0, 40)}>`]); i++; } }
      if (tx === "[object Array]" && x.length !== y.length) return `${at}: length ${x.length} | ${y.length}`;
      const kx = Object.keys(x).filter((k) => !skip(k)).sort(), ky = Object.keys(y).filter((k) => !skip(k)).sort();
      if (kx.join("\n") !== ky.join("\n")) return `${at}: keys ${kx.filter((k) => !ky.includes(k)).slice(0, 5)} | ${ky.filter((k) => !kx.includes(k)).slice(0, 5)}`;
      for (const k of kx) todo.push([x[k], y[k], `${at}.${k}`]);
    }
  }
  return "";
}
