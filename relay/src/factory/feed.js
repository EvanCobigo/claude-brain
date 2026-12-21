// Shared plumbing for the factory prototypes: one event feed (a built-in demo, or the relay's live events with #key=...),
// a hi-dpi canvas that follows the window, the hacker-terminal header with a ticker, and the colours every design uses.
// Each design only sees normalized actions:
//   {type:"prompt", text}  {type:"reply", text}  {type:"stop"}  {type:"fail", tool}  {type:"agent", name}
//   {type:"tool", cat:"read"|"write"|"shell"|"search"|"web"|"mcp"|"skill", name, file?, write?}
(() => {
  const COL = { read: "#4fe3ff", write: "#ffb03a", shell: "#ffc446", search: "#5affd7", web: "#7aa8ff", mcp: "#c98bff", skill: "#ff7ad9", agent: "#9effb0", prompt: "#5a9bff", reply: "#ff6fb5", fail: "#ff5546", claude: "#9effb0", dim: "#1c4a29", line: "#123a1d", text: "#9effb0", hot: "#e2ffe6" };
  const CATS = ["read", "search", "shell", "web", "mcp", "skill", "write"];
  const FILE_TOOLS = { Read: "read", Edit: "write", Write: "write", MultiEdit: "write", NotebookEdit: "write" };
  const base = (p) => String(p || "").split(/[\\/]/).pop();
  const WRITES = /\b(sed\s+-i|tee|cp|mv|touch)\b|>/;

  function norm(e) {
    const k = e.hook_event_name, t = e.tool_name || "", i = e.tool_input || {}, sub = e.agent_id && e.agent_id !== "main";
    if (k === "UserPromptSubmit") return { type: "prompt", text: String(e.prompt || "") };
    if (k === "Typed") return { type: "reply", text: String(e.text || e.preview || "word ".repeat(e.words || 6)) };
    if (k === "Stop" && !sub) return { type: "stop" };
    if (k === "PostToolUseFailure" && e.is_interrupt !== true) return { type: "fail", tool: t };
    if (k === "SubagentStart") return { type: "agent", name: e.agent_type || "agent" };
    if (k !== "PreToolUse") return null;
    if (FILE_TOOLS[t]) return { type: "tool", cat: FILE_TOOLS[t], name: t, file: base(i.file_path || i.notebook_path) };
    if (t === "Bash") {
      const cmd = String(i.command || "").trim().split("\n")[0];
      const name = (cmd.match(/^(?:sudo\s+|\w+=\S+\s+)*([\w./-]+)/) || [])[1] || "sh";
      const f = (cmd.match(/[\w./-]+\.[a-z]{1,5}\b/i) || [])[0];
      return { type: "tool", cat: "shell", name: base(name), file: f ? base(f) : null, write: !!f && WRITES.test(cmd) };
    }
    if (t === "Grep" || t === "Glob") return { type: "tool", cat: "search", name: t, pattern: String(i.pattern || "") };
    if (t === "WebFetch" || t === "WebSearch") { let d = "search"; try { d = new URL(i.url).hostname; } catch {} return { type: "tool", cat: "web", name: d }; }
    if (t.startsWith("mcp__")) return { type: "tool", cat: "mcp", name: t.split("__").pop() };
    if (t === "Skill") return { type: "tool", cat: "skill", name: String(i.skill || "skill") };
    if (t === "Task" || t === "Agent") return null; // SubagentStart carries it
    return { type: "tool", cat: "shell", name: t || "tool" };
  }

  // phrase packets of 2 to 5 words, as the main viewer cuts prompts and replies
  function packets(text) {
    const w = String(text).trim().split(/\s+/).filter(Boolean), out = [];
    for (let i = 0; i < w.length;) { const n = 2 + ((i * 7 + w.length) % 4); out.push(w.slice(i, i + n).length); i += n; }
    return out.length ? out : [2];
  }

  // ---------- the demo: a made-up session, sent as hook-shaped events so norm() is exercised too
  const R = (a) => a[Math.floor(Math.random() * a.length)];
  const FILES = ["src/main.rs", "src/app.rs", "src/model.rs", "relay/src/viewer.html", "relay/src/worker.js", "README.md", "Cargo.toml", "relay/test/prism.test.mjs", "src/demo.rs", "docs/plan.md", "src/hooks.rs", "relay/package.json"];
  const PROMPTS = ["make the belt move a little faster and add a pause button", "why does the cache meter drop after compaction", "add a test for the phrase packet splitter please", "fix the failing relay test and explain what broke", "rename the demo feed flag and update the readme to match it"];
  const REPLIES = ["I found the cause: the counter was reset before the transcript was read, so the first step looked cold.", "Done. The splitter now keeps two to five words per packet and the new test covers empty prompts.", "The relay test failed because the fixture used an old event name; I updated it and all tests pass now.", "Here is what changed and why, file by file, with the one open question at the end."];
  function* script() {
    for (;;) {
      yield [{ hook_event_name: "UserPromptSubmit", prompt: R(PROMPTS) }, 1.6];
      const n = 5 + Math.floor(Math.random() * 7);
      for (let k = 0; k < n; k++) {
        const f = R(FILES), roll = Math.random();
        let e;
        if (roll < .25) e = { tool_name: "Read", tool_input: { file_path: f } };
        else if (roll < .40) e = { tool_name: "Edit", tool_input: { file_path: f } };
        else if (roll < .48) e = { tool_name: "Write", tool_input: { file_path: R(FILES) } };
        else if (roll < .60) e = { tool_name: "Grep", tool_input: { pattern: R(["fn norm", "packets", "TODO", "HOP_DELAY"]) } };
        else if (roll < .78) e = { tool_name: "Bash", tool_input: { command: R(["cargo test", "npm test", "git status", "cat " + f, "sed -i s/a/b/ " + f, "ls -la", "git diff " + f, "node dev-relay.mjs"]) } };
        else if (roll < .86) e = { tool_name: "WebFetch", tool_input: { url: R(["https://docs.rs/x", "https://developer.mozilla.org/x", "https://github.com/x"]) } };
        else if (roll < .92) e = { tool_name: "mcp__github__" + R(["get_issue", "list_pulls"]), tool_input: {} };
        else if (roll < .96) e = { tool_name: "Skill", tool_input: { skill: R(["code-review", "simplify"]) } };
        else e = { hook_event_name: "SubagentStart", agent_type: R(["Explore", "Plan"]) };
        e.hook_event_name = e.hook_event_name || "PreToolUse";
        yield [e, .45 + Math.random() * .9];
        if (Math.random() < .07) yield [{ hook_event_name: "PostToolUseFailure", tool_name: e.tool_name }, .5];
        if (Math.random() < .18) yield [{ hook_event_name: "Typed", text: R(REPLIES).slice(0, 40) }, .6];
      }
      yield [{ hook_event_name: "Typed", text: R(REPLIES) }, .5];
      yield [{ hook_event_name: "Stop" }, 3 + Math.random() * 2];
    }
  }
  function demo(emit) {
    const it = script(), speed = +(new URLSearchParams(location.search).get("speed") || 1);
    const step = () => { const [e, wait] = it.next().value; const a = norm(e); if (a) emit(a); setTimeout(step, wait * 1000 / speed); };
    setTimeout(step, 400);
  }
  // ---------- live: the relay's /events, like viewer.html (newest session only)
  function live(key, emit) {
    let since = 0, session = null, first = true;
    const poll = async () => {
      try {
        const r = await fetch(`/events?since=${since}&limit=2000`, { headers: { Authorization: "Bearer " + key }, cache: "no-store" });
        const j = await r.json();
        for (const row of j.events || []) {
          since = row.seq; const e = row.event || {};
          if (e.session_id && e.session_id !== session) session = e.session_id;
          if (first && j.more) continue; // skip history; the factory shows what happens from now on
          const a = norm(e); if (a) emit(a);
        }
        first = first && j.more;
      } catch {}
      setTimeout(poll, 1000);
    };
    poll();
  }
  function start(emit) {
    const key = (location.hash.match(/key=([^&]+)/) || [])[1];
    const wrapped = (a) => { ticker(a); emit(a); };
    if (key) live(key, wrapped); else demo(wrapped);
    const m = document.getElementById("mode"); if (m) m.textContent = key ? "live" : "demo";
  }

  // ---------- page chrome
  const DESIGNS = [["a-assembly.html", "A · assembly line"], ["b-pipeworks.html", "B · pipe works"], ["c-swarm.html", "C · pixel swarm"], ["d-board.html", "D · pick & place"], ["e-chip.html", "E · chip"]];
  function chrome(title, legend) {
    const css = document.createElement("style");
    css.textContent = `html,body{margin:0;height:100%;background:#000;color:#9effb0;font:12px/1.4 ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden}
      #hd{position:fixed;top:0;left:0;right:0;z-index:3;display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 12px;background:rgba(0,0,0,.85);border-bottom:1px solid #123a1d}
      #hd b{color:#e2ffe6;letter-spacing:.06em} #hd a{color:#3a8a52;text-decoration:none} #hd a.on{color:#000;background:#46cd69;padding:0 4px;border-radius:2px}
      #mode{background:#06180c;border:1px solid #1c4a29;padding:0 5px;border-radius:2px;color:#46cd69}
      #lg{position:fixed;right:10px;bottom:10px;z-index:3;background:rgba(3,10,5,.85);border:1px solid #123a1d;border-radius:4px;padding:6px 8px;font-size:10px;line-height:1.6}
      #lg.shut div:not(#lgt){display:none} #lg i{display:inline-block;width:8px;height:8px;margin-right:5px;vertical-align:-1px}
      #tk{position:fixed;left:10px;bottom:10px;z-index:3;font-size:10px;color:#3a8a52;max-width:55%;pointer-events:none;white-space:pre}
      #tk div:last-child{color:#9effb0} canvas{display:block;position:fixed;inset:0}
      @media (max-width:600px){#tk{display:none} #lg{font-size:9px}}`;
    document.head.appendChild(css);
    const inFrame = window.top !== window;
    const hd = document.createElement("div"); hd.id = "hd";
    hd.innerHTML = `<b>claude-brain · factory</b><span>${title}</span><span id="mode">demo</span>` + (inFrame ? "" : `<span style="flex:1"></span><a href="index.html">all</a>` + DESIGNS.map(([h, n]) => `<a href="${h}${location.hash}" class="${location.pathname.endsWith(h) ? "on" : ""}">${n[0]}</a>`).join(" "));
    document.body.appendChild(hd);
    const tk = document.createElement("div"); tk.id = "tk"; document.body.appendChild(tk);
    if (legend && !inFrame) { const lg = document.createElement("div"); lg.id = "lg"; lg.innerHTML = legend.map(([c, t, shape]) => `<div><i style="background:${COL[c] || c};border-radius:${shape === "round" ? "50%" : shape === "diamond" ? "1px;transform:rotate(45deg) scale(.8)" : "1px"}"></i>${t}</div>`).join(""); lg.insertAdjacentHTML("afterbegin", `<div id="lgt" style="cursor:pointer;color:#46cd69">legend ▾</div>`); document.body.appendChild(lg);
      const set = (open) => { lg.classList.toggle("shut", !open); lg.querySelector("#lgt").textContent = open ? "legend ▾" : "legend ▸"; };
      set(innerWidth >= 600); lg.querySelector("#lgt").onclick = () => set(lg.classList.contains("shut")); }
  }
  const lines = [];
  function ticker(a) {
    const tk = document.getElementById("tk"); if (!tk) return;
    const s = a.type === "tool" ? `> ${a.cat.padEnd(6)} ${a.name}${a.file ? " " + a.file : ""}` : a.type === "prompt" ? `> you    ${packets(a.text).length} packets` : a.type === "reply" ? `< claude ${packets(a.text).length} packets` : `· ${a.type} ${a.name || a.tool || ""}`;
    lines.push(s); if (lines.length > 5) lines.shift();
    tk.innerHTML = lines.map((l) => `<div>${l.replace(/</g, "&lt;")}</div>`).join("");
  }
  function stage() {
    const c = document.createElement("canvas"); document.body.prepend(c);
    const S = { c, ctx: c.getContext("2d"), w: 0, h: 0, dpr: 1, top: 34 };
    const fit = () => { S.dpr = Math.min(2, devicePixelRatio || 1); S.w = innerWidth; S.h = innerHeight; c.width = S.w * S.dpr; c.height = S.h * S.dpr; c.style.width = S.w + "px"; c.style.height = S.h + "px"; S.ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0); S.top = (document.getElementById("hd")?.offsetHeight || 34); S.onresize && S.onresize(); };
    addEventListener("resize", fit); fit();
    return S;
  }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const hash = (s) => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
  const lerp = (a, b, t) => a + (b - a) * t, ease = (t) => t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // a tiny pixel computer (monitor, stand, keyboard): '#' frame, 's' screen, 'k' keys
  const COMPUTER = [
    "################",
    "#ssssssssssssss#",
    "#ssssssssssssss#",
    "#ssssssssssssss#",
    "#ssssssssssssss#",
    "#ssssssssssssss#",
    "#ssssssssssssss#",
    "################",
    "......####......",
    ".....######.....",
    "................",
    ".##############.",
    ".#kkkkkkkkkkkk#.",
    "################",
  ];
  window.Feed = { COL, CATS, norm, packets, start, chrome, stage, rgba, hash, lerp, ease, clamp, COMPUTER, DESIGNS };
})();
