import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

function floor(storage=new Map()) {
  const D=load();
  D.ctx.sessionStorage={getItem:key=>storage.get(key),setItem:(key,s)=>storage.set(key,s)};
  const g=D.get("({officePlan,officeStep,officeState,officeDesks,officeWorld,officeOptions,officeShift,officeMove,onDeck,whereIs})");
  Object.assign(g.officeOptions,{fissures:0,breakChance:0});
  let t=Date.now()/1000-300, s, W=g.officeWorld(), P;
  const events=[], plan={id:"a",repo:"project",n:0,k:0,desks:14,more:{}};
  function shift() {
    const next=g.officePlan([plan,...(P?[{...plan,id:"b",repo:"other",n:1}]:[])]);
    if(P) g.officeMove(W,g.officeShift(P,next));
    P=next;
  }
  shift();
  function emit(hook_event_name,info={}) {
    events.push({ts:t,event:{hook_event_name,session_id:"a",cwd:"/project",...info}});
    s=D.api.newSession("a"); s.events=events.slice(); s.root="/project"; s.state=D.api.build(s); s.last=t;
  }
  function run(seconds,check=()=>{},calm=false,over=false) {
    for(let i=0;i<Math.round(seconds*10);i++) {
      t+=.1;
      const d=g.officeState(s,t);
      g.officeStep(W,P,[{d:{...d,over},desks:g.officeDesks(d.crew)}],t,t-100,.1,calm);
      check(W,P);
    }
  }
  emit("SessionStart"); emit("UserPromptSubmit",{prompt:"begin"}); run(.2);
  return {g,emit,run,shift,get W(){return W;},get P(){return P;},reload(){W=g.officeWorld();run(.1);}};
}
test("ten arrivals reserve ten landing spots, bend and stand",()=>{
  const a=floor(), bent=new Set();
  for(let i=0;i<10;i++)a.emit("SubagentStart",{agent_id:"g"+i,agent_type:"Explore"});
  a.run(.1);
  const l=[...a.W.men.values()].filter(p=>p.role==="sub");
  assert.equal(l.length,10); assert.equal(new Set(l.map(p=>p.slot)).size,10);
  assert.ok(l.every(p=>p.height>2 && a.g.onDeck(a.P,p)));
  a.run(3,()=>{for(const p of l)if(p.bend>0)bent.add(p.id);});
  assert.equal(bent.size,10); assert.ok(l.every(p=>!p.ride && !p.bend && !p.height));
});
test("the rail yields to the trapdoor, the building shifts and a new arrival follows",()=>{
  const a=floor(); a.g.officeOptions.crew=7;
  let issued=false,opened=false,landed=false;
  a.run(245,(W,P)=>{
    if(W.trap?.bell!=null && !issued) {
      const p=W.men.get(W.trap.key), pos=[p.x,p.z];
      a.shift(); assert.deepEqual([p.x,p.z],pos);
      a.emit("SubagentStart",{agent_id:"next",agent_type:"Explore"}); issued=true;
    }
    if(W.trap?.open>.5)opened=true;
    if(issued && W.men.get("a|next")?.ride){assert.ok(!W.trap);landed=true;}
  });
  assert.ok(issued && opened && landed);
  assert.equal([...a.W.men.values()].filter(p=>p.role==="temp").length,7);
});
test("new work recalls an idle employee before stepping on",()=>{
  const a=floor(); a.g.officeOptions.crew=7;
  let worker;
  a.run(185,W=>{
    if(worker)return;
    worker=[...W.men.values()].find(p=>p.leaving && p.way && !p.committed);
    if(worker) for(let i=0;i<8;i++)a.emit("PreToolUse",{tool_name:"Grep",tool_use_id:"job"+i,tool_input:{pattern:"job"+i}});
  });
  assert.ok(worker && !worker.leaving && worker.plan.length && a.W.men.has(worker.key));
});
test("closing the session empties the wing through the same opening",()=>{
  const a=floor(), gone=new Set();
  a.emit("SessionEnd",{reason:"other"});
  a.run(240,W=>{if(W.trap?.open>.5)gone.add(W.trap.key);},false,true);
  assert.equal(a.W.men.size,0); assert.equal(gone.size,10);
});
test("real prompts at the same instant remain ordered across two reloads",()=>{
  const storage=new Map(),a=floor(storage),goals=["first","second","third"], seen=[];
  for(const prompt of goals)a.emit("UserPromptSubmit",{prompt});
  a.run(2.5);
  const before=a.W.staff.get("a").mail;
  assert.equal(new Set(before.map(m=>m.key)).size,3);
  assert.equal(a.W.tray,before[0]); assert.equal(before.filter(m=>m.sounded).length,1); assert.ok(!JSON.stringify([...storage]).includes("first"));
  a.reload();
  a.run(300,W=>{
    assert.ok(!W.sounds.some(s=>s[0]==="chute"));
    const goal=W.staff.get("a").socket?.goal;
    if(goal && seen.at(-1)!==goal)seen.push(goal);
  });
  assert.deepEqual(seen,goals);
  a.reload(); assert.equal(a.W.staff.get("a").mail.length,0);
});
test("reduced motion uses no descent or moving doors",()=>{
  const a=floor(); a.emit("SubagentStart",{agent_id:"agent",agent_type:"Explore"});
  a.emit("UserPromptSubmit",{prompt:"read the new file"});
  a.run(1,W=>{
    assert.ok(!W.trap && ![...W.men.values()].some(p=>p.ride||p.height||p.bend));
    assert.equal(W.staff.get("a").mail.length,0);
  },true);
  a.run(.2,()=>{},true,true); assert.equal(a.W.men.size,0);
});

for (const sim of [true,false]) test(sim ? "60-agent simulator keeps moving" : "four full crews arrive together without blocking", () => {
  const D=load(), g=D.get("({officeOptions,officeWorld,officePlaces,officeSlots,officeStep,officeShift,officeMove,officeState,officeDesks,officeMore,officePlan,officeList,simStart,simStep,SIMR,sessions})");
  let clock=1800000000;
  D.ctx.Date=class extends Date {constructor(...a){super(...(a.length?a:[clock*1000]));} static now(){return clock*1000;}};
  g.officeOptions.crew=12;
  const W=g.officeWorld(), M=g.officePlaces(), prev=new Map(), seen=new Set(), most=new Map();
  let P, sig, worst=0, missing=0, peak=0, who;
  const absent=new Map();
  for(let i=0;i<=600;i++){
    clock+=.1;
    if(i===1){
      if(sim){Object.assign(g.SIMR,{preset:60,speed:1,seed:1,on:false,paused:false,id:null});g.simStart();}
      else for(let j=0;j<4;j++){
        const id="crew"+j,s=D.api.newSession(id);
        s.root="/w/"+id;
        s.events=[{hook_event_name:"SessionStart"},{hook_event_name:"UserPromptSubmit",prompt:"fix the cart"},...Array.from({length:12},(_,k)=>({hook_event_name:"SubagentStart",agent_id:id+"-"+k,agent_type:"Explore"}))].map(event=>({ts:clock,event:{cwd:s.root,session_id:id,...event}}));
        s.state=D.api.build(s); s.last=clock; g.sessions.set(id,s);
      }
    }
    if(sim && i){g.simStep();const s=g.sessions.get(g.SIMR.id);s.state=D.api.build(s);}
    const list=g.officeList([...g.sessions.values()]);g.officeSlots(M,list);
    const offices=list.map(s=>{const d=g.officeState(s,clock);return {d,...M.at.get(s.id),desks:g.officeDesks(d.crew)};});
    const plan=offices.map(o=>{
      const id=o.d.id,q=most.get(id)||{desks:0,more:{}};
      most.set(id,q); q.desks=Math.max(q.desks,o.desks.n);
      for(const [key,n] of Object.entries(g.officeMore(o.d.info,o.d.crew.length))) q.more[key]=Math.max(q.more[key]||0,n);
      return {id,repo:o.repo,k:o.k,n:o.n,...q};
    });
    const next=JSON.stringify([M.repos,plan]);
    if(sig!==next){
      const old=P; P=g.officePlan(plan,M.repos);sig=next;
      if(old)g.officeMove(W,g.officeShift(old,P));
    }
    g.officeStep(W,P,offices,clock,100+i/10,.1,false);
    const present=new Set();
    for(const p of W.men.values()){
      if(p.role==="sub"){present.add(p.id);if(!p.ride)seen.add(p.id);}
      if(!p.way||p.ride){prev.delete(p);continue;}
      const q=prev.get(p);
      if(!q||Math.hypot(p.x-q.x,p.z-q.z)>.01) prev.set(p,{x:p.x,z:p.z,i});
      else if(i-q.i>worst){worst=i-q.i;who=[p.key,i,p.stage,p.act,p.x,p.z];}
    }
    peak=Math.max(peak,present.size);
    if(sim&&i)for(const [id,a] of g.SIMR.agents){
      if(a.how!=="running"||present.has(id))absent.delete(id);
      else {if(!absent.has(id))absent.set(id,i);missing=Math.max(missing,i-absent.get(id)+1);}
    }
  }

  console.log("Longest stop",sim?"sim":"crews",worst/10,"s");
  assert.ok(worst<=50,JSON.stringify({worst,who}));
  assert.equal(missing,0,"running agent missing from office");
  assert.ok(peak>=(sim?32:48)); assert.ok(seen.size>=(sim?32:48),"agents never left the lift");
});



test("a subagent finishing before the new wing is built can pack at Claude's desk",()=>{
  const a=floor();
  a.emit("SubagentStart",{agent_id:"early",agent_type:"Explore"});
  a.run(.2);
  const p=a.W.men.get("a|early");
  a.P.rooms.delete(p.home);
  a.emit("SubagentStop",{agent_id:"early",agent_type:"Explore"});
  a.run(90);
  assert.ok(p.brought);
  assert.equal(p.stage,null);
});

test("the next box slides in only after pickup",()=>{
  const a=floor();
  for(const prompt of ["one","two"]) a.emit("UserPromptSubmit",{prompt});
  a.run(.1);
  const [first,second]=a.W.staff.get("a").mail;
  let replaced=false;
  a.run(90,W=>{
    if(!first.picked) assert.equal(W.tray,first);
    if(W.tray===second && !replaced) {
      assert.ok(first.picked);
      assert.ok(second.start>first.start);
      assert.ok(W.sounds.some(s=>s[0]==="chute"));
      replaced=true;
    }
  });
  assert.ok(replaced);
});
