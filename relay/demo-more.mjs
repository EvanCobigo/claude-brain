// More made-up data for the local dev relay, beside `claude-brain demo-feed`:
//   node demo-more.mjs month [http://127.0.0.1:8787]   six weeks of finished sessions, for the memory view
//   node demo-more.mjs three [http://127.0.0.1:8787]   three Claudes at work at the same time, two of them on the same files, for the fleet; until you stop it (Ctrl+C)
//   node demo-more.mjs office [http://127.0.0.1:8787]  three Claudes at a natural pace, two of them in one repository (one in a worktree), with subagents and background commands, and one that has gone home, for the office; until you stop it
// It only sends to this machine.
const [what = "month", base = "http://127.0.0.1:8787"] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base) || !["month", "three", "office"].includes(what)) { console.error("usage: node demo-more.mjs month|three|office [http://127.0.0.1:PORT]"); process.exit(1); }
let seed = 11; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, int = (n) => Math.floor(r() * n), one = (a) => a[int(a.length)];
const post = (rows) => fetch(base + "/event", { method: "POST", headers: { Authorization: "Bearer x", "Content-Type": "application/json" }, body: JSON.stringify(rows) });
const PROJECTS = {
  "/demo/oauth-api": [["src/auth/token.rs", "src/auth/session.rs", "src/routes/login.rs", "src/db/users.rs", "tests/auth_test.rs", "docs/auth.md", "src/main.rs", "Cargo.toml"], ["rotate refresh tokens on every login", "fix the flaky session expiry test", "add rate limits to the login route", "move the user table to the new schema", "explain why the token cache misses after a deploy", "write the docs for the auth flow", "clean up the error types in the auth module"]],
  "/demo/shop-web": [["web/src/Cart.tsx", "web/src/Checkout.tsx", "web/src/api.ts", "web/src/styles.css", "web/test/cart.test.ts", "README.md"], ["the cart total is wrong with two coupons", "make the checkout work on small phones", "add a test for removing the last item", "replace the date picker", "speed up the product list"]],
  "/demo/notes": [["notes/plan.md", "scripts/export.py", "scripts/clean.py"], ["export all notes as one file", "remove duplicate notes", "make a plan for the summer release"]] };
const lines = (n) => Array.from({ length: n }, (_, i) => "line " + i).join("\n") + "\n";
const git = (root, branch, top = root) => ({ hook_event_name: "Git", branch, dirty: 0, repo: "git.example/demo/" + root.split("/").pop(), top });   // which repository, and the folder of this copy of it
let id = 0;
// one session as a list of [seconds after its start, event]
function session(root, prompts) {
  const [files] = PROJECTS[root], out = []; let t = 0; const add = (e, dt = 1 + r() * 20) => { t += dt; out.push([t, { cwd: root, ...e }]); }, call = (tool_name, tool_input, tool_response = {}, more = {}, kind = "PostToolUse") => { const tool_use_id = "d" + ++id; add({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...more }); add({ hook_event_name: kind, tool_name, tool_input, tool_response, tool_use_id, ...more }); };
  const usage = (more = {}) => add({ hook_event_name: "Usage", message_id: "dm" + ++id, model: r() < .15 ? "claude-sonnet-5-5" : "claude-opus-5-5", input: int(900), output: 300 + int(2500), cache_read: 30000 + int(90000), cache_write_5m: int(9000), cache_write_1h: 0, ...more }, .5);
  add({ hook_event_name: "SessionStart", source: "startup" }, 0); add(git(root, one(["main", "feat/login", "fix/cart"])), .1);
  for (const p of prompts) {
    add({ hook_event_name: "UserPromptSubmit", prompt: p }, 30 + r() * 300);
    for (let i = 4 + int(9); i > 0; i--) {
      const f = root + "/" + files[Math.floor(r() * r() * files.length)], ag = r() < .2 ? { agent_id: "da" + id, agent_type: "Explore" } : {}; if (ag.agent_id) add({ hook_event_name: "SubagentStart", ...ag }); call("Read", { file_path: f }, "", ag); if (ag.agent_id) call("Grep", { pattern: "session" }, { filenames: [root + "/" + files[0]] }, ag); usage(ag); if (ag.agent_id) add({ hook_event_name: "SubagentStop", ...ag });
      if (r() < .6) call("Edit", { file_path: f, old_string: lines(1 + int(6)), new_string: lines(1 + int(16)) }); if (r() < .3) call("Bash", { command: "npm test" }, { stdout: r() < .3 ? "2 failed, 9 passed" : "11 passed" }); if (r() < .1) call("Bash", { command: "cat missing.txt" }, {}, { error: "exit code 1" }, "PostToolUseFailure"); usage();
    }
    if (r() < .7) call("Bash", { command: `git commit -am "${p}"` }, { stdout: `[main ${(0x1000000 + int(0xeffffff)).toString(16)}] ${p}\n 2 files changed` });
    add({ hook_event_name: "Stop" });
  }
  if (r() < .3) { const n = 20 + id % 80; call("Bash", { command: `gh pr create --title "${prompts[0]}"` }, { stdout: `https://github.com/demo/${root.split("/").pop()}/pull/${n}` }); if (r() < .7) call("Bash", { command: `gh pr merge ${n} --squash` }, { stdout: "merged" }); }
  add({ hook_event_name: "SessionEnd", reason: "exit" }); return out;
}
if (what === "month") {
  const now = Date.now() / 1000; let n = 0;
  for (let day = 44; day >= 0; day--) { const wd = new Date((now - day * 86400) * 1000).getDay(); for (let k = wd === 0 || wd === 6 ? int(2) : 1 + int(4); k > 0; k--) {
    const root = one(["/demo/oauth-api", "/demo/oauth-api", "/demo/shop-web", "/demo/shop-web", "/demo/notes"]), evs = session(root, Array.from({ length: 1 + int(4) }, () => one(PROJECTS[root][1]))), sid = `demo-${day}-${k}`, start = now - day * 86400 - 3600 * (1 + int(9)) - evs.at(-1)[0]; n++;
    await post(evs.map(([t, e]) => ({ ts: start + t, event: { session_id: sid, ...e } }))); } }
  console.log(`${n} sessions sent`);
} else if (what === "office") {
  const send = (sid, e, ts = Date.now() / 1000) => post([{ ts, event: { session_id: sid, ...e } }]), nap = (s) => new Promise((x) => setTimeout(x, s * 1000)), past = Date.now() / 1000 - 1500;
  await post(session("/demo/notes", PROJECTS["/demo/notes"][1]).map(([t, e], i, l) => ({ ts: past + t - l.at(-1)[0], event: { session_id: "office-gone", ...e } })));   // it ended: it has no office
  { const top = "/demo/oauth-api-retry", at = past - 3600; let n = 0; await post([{ hook_event_name: "SessionStart", source: "startup" }, git("/demo/oauth-api", "fix/retry", top), ...PROJECTS["/demo/oauth-api"][0].slice(0, 5).flatMap((f) => ["PreToolUse", "PostToolUse"].map((hook_event_name) => ({ hook_event_name, tool_name: "Edit", tool_input: { file_path: top + "/" + f, old_string: lines(1), new_string: lines(3) }, tool_response: {}, tool_use_id: "db" + f }))), { hook_event_name: "SessionEnd", reason: "exit" }].map((e) => ({ ts: at + n++, event: { session_id: "office-before", cwd: top, ...e } }))); }   // a third branch in the same books
  const heads = new Map(), work = async (sid, root, prompts, slow, start, branch = "main", top = root, beside = null) => {   // top: the folder of its own copy (a worktree), beside: the session on another branch whose work it merges now and then
    const files = PROJECTS[root][0].concat(Array.from({ length: 11 }, (_, i) => `src/part${i + 1}/index.ts`)).map((f) => top + "/" + f), ev = (e, ts) => send(sid, { cwd: top, ...e }, ts), usage = () => { const w = start ? 26000 + int(24000) : 2000 + int(5000), input = int(900); held += w + input; return ev({ hook_event_name: "Usage", message_id: "dm" + ++id, model: "claude-opus-5-5[1m]", input, output: 300 + int(2500), cache_read: held - w - input, cache_write_5m: w, cache_write_1h: 0 }); };   // what it holds grows with every answer, as a real one's does
    let held = start; const compact = async () => { await ev({ hook_event_name: "PreCompact", trigger: "auto" }); await nap(14); held = int(20000); await usage(); };
    const call = async (tool_name, tool_input, tool_response = {}, secs = 1 + r() * 4, more = {}, kind = "PostToolUse") => { const tool_use_id = "d" + ++id; await ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...more }); await nap(secs * slow); await ev({ hook_event_name: kind, tool_name, tool_input, tool_response, tool_use_id, ...more }); };
    const read = (more) => call("Read", { file_path: one(files) }, "", undefined, more), helper = async (n) => { const agent = { agent_id: `${sid}-a${++id}`, agent_type: one(["Explore", "general-purpose"]) }; await ev({ hook_event_name: "SubagentStart", ...agent }); for (let i = 0; i < n; i++) { await (r() < .6 ? read(agent) : call("Grep", { pattern: one(["token", "session", "retry"]) }, { filenames: [one(files)] }, undefined, agent)); await nap(2 * slow); } await ev({ hook_event_name: "SubagentStop", ...agent }); };
    // what the hook says of the work on the branch: the files that differ, and which commits the branch holds
    const sha = () => (0x1000000 + int(0xeffffff)).toString(16) + "00000", did = new Set(), has = [], state = (mark = " ") => { heads.set(sid, sha()); return { ...git(root, branch, top), work: { at: Date.now() / 1000, is: sha(), head: heads.get(sid), base: branch === "main" ? "@" + sha() : "main", has: has.slice(), into: [], files: [...did].map((f) => mark + f.slice(top.length + 1)) } }; }, edit = (f) => { did.add(f); return { tool_name: "Edit", tool_input: { file_path: f, old_string: lines(2), new_string: `function refresh${int(9)}() {\n${lines(4)}}\n` } }; };
    // so that there is something on the shelves when the page is opened
    let t = Date.now() / 1000 - 600; const old = [{ hook_event_name: "SessionStart", source: "startup" }, git(root, branch, top), { hook_event_name: "UserPromptSubmit", prompt: prompts[0] }]; for (const f of files.slice(0, 15)) { const tool_use_id = "d" + ++id, e = { tool_name: "Read", tool_input: { file_path: f }, tool_use_id }; old.push({ hook_event_name: "PreToolUse", ...e }, { hook_event_name: "PostToolUse", tool_response: "", ...e }); } if (start) old.push({ hook_event_name: "Usage", message_id: "dm" + ++id, model: "claude-opus-5-5[1m]", input: 400, output: 900, cache_read: start, cache_write_5m: 3000, cache_write_1h: 0 }); await post(old.map((e) => ({ ts: t += 8, event: { session_id: sid, cwd: top, ...e } })));
    for (const f of [files[0], files[2]]) await call(...Object.values(edit(f)), {}, .1); await ev(state("*"));   // both changed the same two files, each on its own branch
    for (let k = 1; ; k++) {
      for (let i = 0; i < 4; i++) { await read(); if (r() < .5) await call("Grep", { pattern: "total" }, { filenames: [one(files)] }); await usage(); } if (start && held > start) await compact();   // now and then it gets too much and is compacted
      const team = [helper(6), helper(9)]; await call("Bash", { command: "npm run dev", run_in_background: true }, { backgroundTaskId: "bg" + ++id }, .3);
      for (let i = 0; i < 3; i++) { const f = one(files); await call(...Object.values(edit(f))); await ev(state("*")); await usage(); await call("Bash", { command: "npm test" }, { stdout: r() < .3 ? "2 failed, 9 passed" : "11 passed" }, 6); }
      if (r() < .5) await call("Bash", { command: "cat missing.txt" }, {}, 1, { error: "exit code 1" }, "PostToolUseFailure"); await call("WebFetch", { url: "https://example.org/docs" }, "ok", 5); await Promise.all(team);
      await call("Bash", { command: `git commit -am "${prompts[k % prompts.length]}"` }, { stdout: `[${branch} ${(0x1000000 + int(0xeffffff)).toString(16)}] ${prompts[k % prompts.length]}\n 2 files changed` }); await ev(state()); await call("Bash", { command: "git push" }, { stdout: `${branch} -> ${branch}` });
      if (beside && k % 2 === 0) { await call("Bash", { command: "git merge main" }, { stdout: "Merge made by the 'ort' strategy." }); has.push(heads.get(beside)); await ev(state()); } await ev({ hook_event_name: "Stop" }); await nap(20 * slow); await ev({ hook_event_name: "UserPromptSubmit", prompt: prompts[k % prompts.length] }); await nap(4 * slow);
    }
  };
  console.log("three Claudes at a natural pace; stop with Ctrl+C"); await Promise.all([work("office-one", "/demo/oauth-api", PROJECTS["/demo/oauth-api"][1], 1, 612000), work("office-two", "/demo/oauth-api", PROJECTS["/demo/oauth-api"][1].slice(2), 1.4, 0, "feat/limits", "/demo/oauth-api-limits", "office-one"), work("office-three", "/demo/shop-web", PROJECTS["/demo/shop-web"][1], 1.2, 318000)]);
} else {
  const TEAM = [["demo-one", "/demo/oauth-api", "rotate refresh tokens on every login"], ["demo-two", "/demo/oauth-api", "add rate limits to the login route"], ["demo-three", "/demo/shop-web", "make the checkout work on small phones"]], queue = TEAM.map(() => []);
  console.log("three Claudes at work; stop with Ctrl+C");
  for (;;) for (const [i, [sid, root, prompt]] of TEAM.entries()) { const q = queue[i]; if (!q.length) q.push(...session(root, [prompt]).filter(([, e]) => e.hook_event_name !== "SessionEnd").map(([, e]) => e)); const e = q.shift(); await post([{ ts: Date.now() / 1000, event: { session_id: sid, ...e } }]); await new Promise((x) => setTimeout(x, 180)); }
}
