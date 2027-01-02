import test from "node:test";
import assert from "node:assert/strict";
import {load} from "./harness.mjs";
const D=load(),g=D.get("({LAB_STATIONS,labCycle,labTrack,drawPerson,OFF_TALL,shaper,OROOM,stir,officeState,officeStep,officeDesks,officePlan,officeWorld,officeMore,paNext,frameAt})");
test("five real agents can work at five different stations together",()=>{
  const s=D.api.newSession("a"),events=s.events=[],T=Date.now()/1000;
  s.root="/sim/shop";
  const ev=(hook_event_name,e)=>events.push({ts:T,event:{session_id:"a",cwd:s.root,hook_event_name,...e}});
  ev("SessionStart",{});ev("UserPromptSubmit",{prompt:"test"});
  for(let j=0;j<5;j++) {
    const agent_id="lab-"+j;
    ev("SubagentStart",{agent_id,agent_type:"Explore"});
    ev("PreToolUse",{agent_id,tool_name:"Bash",tool_input:{command:"pytest login_test.py"},tool_use_id:"run-"+agent_id});
  }
  s.state=D.api.build(s);s.last=s.state.last;
  const d=g.officeState(s,T+1),desks=g.officeDesks(d.crew);
  const P=g.officePlan([{id:"a",desks:desks.n,n:1,more:g.officeMore(d.info)}]),W=g.officeWorld();
  for(let j=0;j<300;j++)g.officeStep(W,P,[{d,desks}],T+1,10+j*.1,.1,false);
  const staff=[...W.men.values()].filter(p=>p.role==="sub" && p.act==="check");
  assert.equal(staff.length,5);
  assert.equal(new Set(staff.map(p=>p.at.i)).size,5);
  const labs=staff.map(p=>g.labTrack(p,d,40,false));
  assert.equal(new Set(labs.map(l=>l.t)).size,5);
  g.stir(g.shaper(),"testlab",p=>p,{labs,busy:5},40,false);
});
test("the drawn hands reach each contact within 2 cm",()=>{
  const m=g.shaper();
  for(const [i,list] of g.LAB_STATIONS.entries()) for(let turn=0;turn<list.length;turn++) {
    const {a,b,face}=g.OROOM.testlab.spots[i],fig={};let samples=0;
    for(let t=0;t<7;t+=.1) {
      const lab=g.labCycle(i,t,1,false,0,6,turn);
      lab.world=lab.hands;
      fig.probe=(j,sh,el,h)=>{
        if(!lab.hands[j] || lab.weight!==1) return;
        const s=g.OFF_TALL*fig.look.tall,x=h[0]*s,z=h[2]*s;
        const pt=[a+x*Math.cos(face)+z*Math.sin(face),h[1]*s,b+z*Math.cos(face)-x*Math.sin(face)];
        assert.ok(Math.hypot(...pt.map((q,k)=>q-lab.hands[j][k]))<.02,lab.device);
        samples++;
      };
      m.clear();
      g.drawPerson(m,{x:a,y:0,z:b,face,act:"check",lab,now:10+t,since:t,fig,dt:.1,kind:"sub",size:g.OFF_TALL,seed:1,detail:2,fade:1});
    }
    assert.ok(samples>10,list[turn]);
  }
});
test("short pass, long failure, no invented result and no extension of work",()=>{
  for(const ok of [true,false]) {
    const p={there:true,act:"check",at:{r:{id:"testlab",f:g.frameAt(0,0,0,0)},i:2},seed:3,job:{id:"a"},since:0,plan:[]};
    const run={id:"a",ok:null},d={runs:[run]},t=ok?.001:7200;
    assert.equal(g.labTrack(p,d,t,false).ok,undefined);
    run.ok=ok;g.labTrack(p,d,t+.01,false);
    p.act="stand";
    const v=g.labTrack(p,d,t+.15,false);
    assert.equal(v.ok,ok);assert.ok(ok?v.nod:v.shake);assert.equal(v.weight,0);
    assert.equal(g.labTrack(p,d,t+1,false),undefined);assert.deepEqual(p.plan,[]);
  }
});
test("reduced motion keeps every instrument still",()=>{
  for(let i=0;i<5;i++)assert.deepEqual(g.labCycle(i,3,2,true),g.labCycle(i,630,2,true));
});
test("intercom needs a recent event, an open channel and ten quiet minutes",()=>{
  const s={last:-Infinity},result={end:10,ok:true},offices=[{d:{lastResult:result}}];
  const line=(t,blocked=false)=>g.paNext(s,offices,t,t,blocked,10);
  assert.equal(line(10,true),"");assert.match(line(11),/passed/);
  result.end=610;assert.equal(line(610),"");assert.match(line(611),/passed/);
  assert.equal(line(1280),"");
});
test("a staff member delivers a real failed run, the boss reads it and bins it after recovery",()=>{
  const session=D.api.newSession("shop"),T=Date.now()/1000;
  session.root="/sim/shop";session.events=[];
  let t=0;
  const add=(hook_event_name,e)=>session.events.push({ts:T+t,event:{session_id:"shop",cwd:session.root,hook_event_name,...e}});
  add("SessionStart",{});add("UserPromptSubmit",{prompt:"test"});
  function run(id,fail) {
    const u={tool_name:"Bash",tool_input:{command:"pytest login_test.py"},tool_use_id:id};
    add("PreToolUse",u);t+=.1;add(fail?"PostToolUseFailure":"PostToolUse",{...u,tool_response:fail?"FAILED":"1 passed"});
    session.state=D.api.build(session);session.last=session.state.last;
    return g.officeState(session,T+t+1);
  }
  let d=run("one",true),held=false,read=false,restored=false;
  const desks=g.officeDesks(d.crew),P=g.officePlan([{id:"shop",desks:desks.n,n:1,more:g.officeMore(d.info)}]),W=g.officeWorld();
  for(let j=0;j<1900;j++){
    t+=.1;
    if(j===800)d=run("two",true);
    if(j===1450)d=run("three",false);
    g.officeStep(W,P,[{d,desks}],T+t,10+t,.1,false);
    const q=W.staff.get("shop");
    held||=[...W.men.values()].some(p=>p.role==="temp" && p.carry==="paper");
    read||=q.sheaf.some(x=>x.names);
    restored||=read && q.papers.some(x=>x.names);
    assert.ok(q.forms.size<=1);
  }
  assert.ok(held && read && restored);
  const q=W.staff.get("shop");
  assert.ok(q.binned>0 && !q.forms.size && !q.papers.some(x=>x.names));
});
