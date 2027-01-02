// node relay/preview.mjs ["step, point"] [out.html]
// Builds one self-contained page: the real viewer, opening in the office on made-up sessions (no relay, key or address).
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [step = "", out = join(tmpdir(), "claude-brain-preview.html")] = process.argv.slice(2);
let page = readFileSync(new URL("./src/viewer.html", import.meta.url), "utf8");
const swap = (from, to) => { if (!page.includes(from)) throw new Error("preview: viewer.html has changed, not found: " + from); page = page.replace(from, () => to); };

// the simulator is on whatever the address says
swap('SIM = vm?.[1] === "office" && /[#&]sim\\b/.test(location.hash);', 'SIM = true; look = "office";');
// a sandboxed page may have no storage: keep it in memory then
if (page.includes("const MUSIC_PREVIEW = false;")) swap("const MUSIC_PREVIEW = false;", "const MUSIC_PREVIEW = true;");
swap("<script>", `<script>
let previewStorage;
try { previewStorage = localStorage; previewStorage.getItem("cbLook"); previewStorage.setItem("cbPreviewStorageProbe", "1"); previewStorage.removeItem("cbPreviewStorageProbe"); }
catch {
  const m = new Map();
  Object.defineProperty(window, "localStorage", { value: {
    getItem(k) { if (m.has(k)) return m.get(k); try { return previewStorage?.getItem(k) ?? null; } catch { return null; } },
    setItem(k, v) { m.set(k, String(v)); }, removeItem(k) { m.set(k, null); },
  } });
}`);

if (step.startsWith("private elevator,")) swap("const idleLimit = () => officeOptions.idleMinutes*60;", "const idleLimit = () => 20;");
if (step.startsWith("office atlas,")) {
  swap("PA_LIMIT=10*PA_MINUTE","PA_LIMIT=PA_MINUTE");
  swap("minutes*PA_MINUTE","PA_MINUTE");
}
const signs = step.startsWith("signs and elevator,");
const seated = step.startsWith("3B part 2,") || step.startsWith("private elevator,");
const square = step.startsWith("square loop,");
if (square) {
  // Only the synthetic page accelerates the ten-minute vacancy clock.
  swap(page.match(/const OFF_STAND = [0-9]+;/)[0], "const OFF_STAND = 45;");
}
const compact = step === "3B part 1, 6";
const mixed = compact || step === "hooks, 4";
if (compact) swap("officeSlots(OFF.slots, list, opened ? LEDGER : null, wall)", "officeSlots(OFF.slots, list, LEDGER, wall)");
const label = ("PREVIEW " + step).trim().replace(/[<>&]/g, "");
// The ultracode simulator, and four more made-up repositories, so that there are two places on each side of the tower.
const extra = `<div style="position:fixed;left:8px;bottom:8px;z-index:99;font:12px monospace;color:#cfe8d6;background:#0a100c;border:1px solid #3a5a46;padding:3px 7px;pointer-events:none">${label}</div>
<script>
SIMR.speed = 5; simStart();
if (${step.startsWith("private elevator,")}) {
  let turn=0;
  function shiftChange() {
    const id="preview-shift-"+ ++turn, cwd="/sim/night-shift";
    const emit=(kind,more={})=>{take(sessOf(id),{ts:Date.now()/1000,event:{session_id:id,cwd,hook_event_name:kind,...more}});refreshSessions();};
    emit("SessionStart",{source:"startup"});
    emit("UserPromptSubmit",{prompt:"Count the missing buttons"});
    for(const [i,prompt] of ["Check the indicator lamps","Test the bell"].entries())
      setTimeout(()=>emit("UserPromptSubmit",{prompt}),6500+i*950);
    for(let i=0;i<12;i++) setTimeout(()=>{
      const call={tool_name:"Grep",tool_input:{pattern:"floor"+i},tool_use_id:id+"-"+i};
      emit("PreToolUse",call);
      setTimeout(()=>emit("PostToolUse",{...call,tool_response:{}}),2500);
    },12500+i*140);
    setTimeout(()=>emit("SessionEnd",{reason:"other"}),94000);
  }
  setTimeout(shiftChange,5500); setInterval(shiftChange,136000);
}
// Synthetic usage keeps the glass and the liquid visible even in a new simulation.
const fillTank = (session_id,cwd,input) => take(sessOf(session_id),{ts:Date.now()/1000,event:{
  hook_event_name:"Usage", session_id,cwd,input,output:320,cache_read:0,cache_write_5m:0,
  cache_write_1h:0,model:"claude-opus-5-5",message_id:"preview-"+session_id
}});
fillTank(SIMR.id,"/sim/shop",134000);
if (${signs}) {
  for (const [i, repo] of ["shop", "books", "books", "maps", "mail"].entries()) {
    const id = "signs-" + i, cwd = "/sim/" + repo;
    const now = Date.now() / 1000;
    const git = { repo: "github.com/example/" + repo, top: cwd, branch: i % 2 ? "main" : "feature/wayfinding" };
    const emit = (hook_event_name, data = {}, sid = id) =>
      take(sessOf(sid), { ts: now, event: { session_id: sid, cwd, hook_event_name, ...data } });
    emit("SessionStart", { source: "startup" });
    emit("Git", git);
    emit("UserPromptSubmit", { prompt: "Review " + repo });
    fillTank(id, cwd, 54000 + i * 8000);
    if (repo === "shop") emit("Git", { ...git, branch: "main" }, SIMR.id);
    setInterval(() => { emit("UserPromptSubmit", { prompt: "Check the next change" }); refreshSessions(); }, 45000);
  }
  refreshSessions();
} else if (${square}) {
  for(const [i,repo] of ["shop","shop","books","maps","mail"].entries()) {
    const id="sample-"+i,cwd="/sim/"+repo;
    const emit=(hook_event_name,data={})=>take(sessOf(id),{ts:Date.now()/1000,event:{session_id:id,cwd,hook_event_name,...data}});
    let on=false;
    const start=()=>{on=true;emit("SessionStart",{source:"startup"});emit("UserPromptSubmit",{prompt:"Review "+repo});fillTank(id,cwd,55000+i*9000);refreshSessions();};
    start();
    setInterval(()=>{if(on){emit("UserPromptSubmit",{prompt:"Check the next change"});refreshSessions();}},45000);
    if(repo==="mail")setInterval(()=>{if(!on)return start();on=false;emit("SessionEnd",{reason:"other"});refreshSessions();},150000);
  }
} else if (${mixed}) {
  const id = "sim-codex", cwd = "/sim/shop";
  const send = (hook_event_name, data) => take(sessOf(id), { ts: Date.now()/1000,
    event: { session_id: id, cwd, ai: "chatgpt", hook_event_name, ...data } });
  send("SessionStart", { source: "startup" });
  send("UserPromptSubmit", { prompt: "Check the sample catalog" });
  if (${compact}) {
    const now=Date.now()/1000;
    const git={repo:"github.com/example/shop",top:cwd,branch:"main"};
    send("Git",git);
    take(sessOf(SIMR.id),{ts:now,event:{hook_event_name:"Git",session_id:SIMR.id,cwd,...git}});
    const books=(hook_event_name,data)=>take(sessOf("sim-books"),{ts:Date.now()/1000,
      event:{session_id:"sim-books",cwd:"/sim/books",hook_event_name,...data}});
    books("SessionStart",{source:"startup"});
    books("UserPromptSubmit",{prompt:"Check the book index"});
    fillTank("sim-books","/sim/books",64000);
    ledgerTake(LEDGER,{v:1,offices:[{id:1,at:0,name:"shop",last:now},{id:2,at:8,name:"books",last:now}],
      sessions:[{id:SIMR.id,i:1,o:1,w:0},{id,i:2,o:1,w:1},{id:"sim-books",i:3,o:2,w:0}]});
    setInterval(()=>books("UserPromptSubmit",{prompt:"Review the next shelf"}),45000);
  }
  let turn = 0;
  const run = () => {
    const tool = { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: "test-" + ++turn };
    send("Usage", { model: "gpt-demo", message_id: tool.tool_use_id, input: 4800, cache_read: 300, output: 125 });
    send("PreToolUse", tool);
    refreshSessions();
    setTimeout(() => { send("PostToolUse", { ...tool, tool_response: "Exit code: 0" }); refreshSessions(); }, 6000);
  };
  run(); setInterval(run, 9000);
} else {
for (const [i, repo] of ["books", "mail", "maps", "games"].entries()) {
  const id = "sim-" + repo, list = simEvents(16, 7 + i, id), from = Date.now() / 1000 - 30; let at = 0;
  const feed = () => { const t = (Date.now() / 1000 - from) * (1 + i / 4); let n = 0; while (at < list.length && list[at].ts <= t) { take(sessOf(id), { ts: Date.now() / 1000, event: JSON.parse(JSON.stringify(list[at++].event).replaceAll("/sim/shop", "/sim/" + repo)) }); n++; } if (n) refreshSessions(); };
  feed(); fillTank(id,"/sim/"+repo,45000+i*38000); setInterval(feed, 250);
}
// One more, in which Claude itself keeps its assistants busy: long command lines, searches, files, a subagent now and then.
{
  const id = "sim-day", cwd = "/sim/daily"; let n = 0; const ev = (hook_event_name, more = {}) => take(sessOf(id), { ts: Date.now() / 1000, event: { hook_event_name, session_id: id, cwd, ...more } });
  const call = (tool_name, tool_input, secs, more = {}) => { const u = { tool_name, tool_input, tool_use_id: "day" + ++n, ...more }; ev("PreToolUse", u); setTimeout(() => { ev("PostToolUse", { ...u, tool_response: {} }); refreshSessions(); }, secs * 1000); };
  const sh = (command, secs = 5) => () => call("Bash", { command }, secs), read = (f) => () => call("Read", { file_path: cwd + "/src/" + f }, 1), agent = () => { const agent_id = "day-ag" + n; ev("SubagentStart", { agent_id, agent_type: "Explore" }); setTimeout(() => call("Grep", { pattern: "total" }, 3, { agent_id }), 4000); setTimeout(() => { ev("SubagentStop", { agent_id, agent_type: "Explore", last_assistant_message: "Done." }); refreshSessions(); }, 26000); };
  const day = [sh("cd /sim/daily && NODE_ENV=test npm test -- --watch=false 2>&1 | tail -20"), () => { sh("grep -rn 'total' src | head -40", 2)(); sh("cd web; FOO=1 cargo build --release", 6)(); sh("curl -s https://example.org/a?b=c | jq .", 3)(); }, read("cart.js"), agent, sh("ls -la src/deep/folder", 1), () => call("Edit", { file_path: cwd + "/src/cart.js", old_string: "a", new_string: "b" }, 1), sh("sed -i 's/a/b/' src/deep/viewer.html && echo ok"), () => { agent(); setTimeout(agent, 50); sh("npm run lint -- --fix", 4)(); }];
  ev("SessionStart", { source: "startup" }); ev("UserPromptSubmit", { prompt: "keep the shop in order" }); fillTank(id,cwd,92000); let i = 0; const next = () => { day[i++ % day.length](); refreshSessions(); }; setTimeout(next, 4000); setInterval(next, 12000);
  if (${step.startsWith("office atlas,")}) {
    let round=0;
    function laboratory(){
      const failed=round++%2===0;
      for(let j=0;j<5;j++) {
        const agent_id="lab-"+round+"-"+j, name=["login","cart","index","search","logout"][j]+"_test";
        ev("SubagentStart",{agent_id,agent_type:"Explore"});
        if(j===1) for(let i=0;i<56;i++) {
          const review={agent_id,tool_name:"Grep",tool_input:{pattern:"invoice"+i},tool_use_id:"review-"+round+"-"+i};
          ev("PreToolUse",review);
          ev("PostToolUse",{...review,tool_response:{matches:i%4}});
        }
        const u={agent_id,tool_name:"Bash",tool_input:{command:"pytest "+name+".py"},tool_use_id:"run-"+agent_id};
        ev("PreToolUse",u);
        setTimeout(()=>{
          ev(failed&&!j?"PostToolUseFailure":"PostToolUse",{...u,error:failed&&!j?name+" failed":undefined,tool_response:failed&&!j?"FAILED":"passed"});
          setTimeout(()=>ev("SubagentStop",{agent_id,agent_type:"Explore",last_assistant_message:name+" finished"}),4500);
          refreshSessions();
        },36000);
      }
      refreshSessions();
    }
    laboratory(); setInterval(laboratory,48000);
  }
  if (${seated}) {
    const deliveries = () => {
      sh("npm test", 2)();
      sh("cargo test", 2.5)();
      call("Grep", { pattern: "invoice" }, 3);
      agent();
      ev("UserPromptSubmit", { prompt: "Check the waiting orders" });
      refreshSessions();
    };
    setTimeout(deliveries, 10000);
    setInterval(deliveries, 41000);
  }
  for (const [delay, prompt] of [[16000,"check the cart total"],[16600,"verify the shipping fee"]]) setTimeout(() => { ev("UserPromptSubmit",{prompt}); refreshSessions(); }, delay);
}
}
</script>
</body>`;
swap("</body>", extra);

swap("<title>claude-brain</title>", `<title>claude-brain office preview</title>
<meta name="claude:search" content="A preview of the claude-brain office view: a low-poly office building where made-up ${mixed ? "Claude and ChatGPT" : "Claude Code"} sessions run. Drag to turn it, zoom, walk about and tap things.">`);

writeFileSync(out, page);
console.log(out, Math.round(page.length / 1024) + " KB");
