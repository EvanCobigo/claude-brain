import test from "node:test";
import assert from "node:assert/strict";
import { listNotes } from "../src/memory.mjs";
import { Offices, listOffices } from "../src/offices.mjs";
import { load } from "./harness.mjs";

const g=load().get("({OFFICE,officePlan,officeWalls,officeMove,officeShift,officeWorld,wayTo,cuts})");
function building(places,count=1) {
  const homes=places.map(n=>({key:"r"+n,at:[n]}));
  const sessions=places.flatMap(n=>Array.from({length:n===0?count:1},(_,k)=>({
    id:n+"-"+k,repo:"r"+n,n:n+k,k,desks:2,more:{}
  })));
  return g.officePlan(sessions,homes);
}
const coords=P=>Array.from(P.sites,t=>[t.place,t.x0,t.x1]);
for(const places of [[8],[0,4,8]]) test("short wall gaps before "+places.join(", "),()=>{
  const P=building(places),walls=g.officeWalls(P);
  assert.deepEqual(coords(P).map(t=>t[0]),places);
  assert.equal(P.segs.length,5);
  for(const s of P.segs) {
    if(s.site) {
      assert.ok(Math.abs(s.x1-s.x0-2*g.OFFICE.pitch)<1e-6);
      assert.equal(s.site.reserve.length,3);
    } else {
      assert.ok(s.x1-s.from<=4 && s.x1>s.from);
      assert.equal(s.cols.length,0);
      for(const side of [-1,1]){
        const x=(s.x0+s.x1)/2;
        assert.ok(walls.some(w=>w.lo<1 && g.cuts(w.b,[x,0],[x,side*2])));
      }
    }
  }
  assert.deepEqual(coords(building([...places].reverse())),coords(P));
});
test("a third session adds one column, a second leaves the hallway alone",()=>{
  const plan=n=>building([0,4,8],n);
  assert.deepEqual(coords(plan(1)),coords(plan(2)));
  assert.ok(Math.abs(plan(3).ends[0]-plan(2).ends[0]-g.OFFICE.pitch)<1e-6);
});
test("a returning office carries the visitor, staff, held objects and route with the next wing",()=>{
  const A=building([0,8]),B=building([0,4,8]),S=A.by.get("8-0"),T=B.by.get("8-0");
  const way=g.wayTo(A,S,{r:S.boss,i:0},{lift:0}),W=g.officeWorld();
  const [x,z]=S.boss.f.at(0,2),me={x,z},p={x,z,way,trail:way,leg:1,fig:{P:[],px:x,pz:z},carry:"book"};
  W.men.set("reader",p);
  const dx=T.F.x-S.F.x;
  assert.ok(dx>0);
  g.officeMove(W,g.officeShift(A,B),me);
  assert.equal(me.x,x+dx);
  assert.equal(p.x,me.x);
  assert.equal(p.fig.px,me.x);
  assert.equal(p.carry,"book");
  assert.equal(p.way,p.trail);
  const walls=g.officeWalls(B).filter(w=>w.lo<1 && w.y<1);
  for(let i=1;i<p.way.length;i++) assert.ok(!walls.some(w=>g.cuts(w.b,p.way[i-1],p.way[i])),"leg "+i);
  g.officeMove(W,g.officeShift(B,A),me);
  assert.ok(Math.abs(me.x-x)<1e-6);
});
test("Git identity gives Claude and ChatGPT one relay office across checkouts",()=>{
  const rows=[],now=Date.now()/1000,repo="github.com/example/shop";
  for(const [id,cwd] of [["claude","/work/shop"],["chatgpt","/cloud/copy"]]){
    for(const hook_event_name of ["SessionStart","Git","UserPromptSubmit"]){
      const event={session_id:id,ai:id,cwd,hook_event_name};
      if(hook_event_name==="Git") Object.assign(event,{repo,top:cwd,branch:"main"});
      const ts=now-20+rows.length;
      rows.push({seq:rows.length+1,ts,session:id,body:JSON.stringify({ts,event})});
    }
  }
  const relay=new Offices({store:listOffices(),events:listNotes(rows).after,now:()=>now});
  const {sessions}=JSON.parse(relay.view(0,[]));
  assert.equal(sessions.length,2);
  assert.equal(sessions[0].o,sessions[1].o);
  assert.notEqual(sessions[0].w,sessions[1].w);
});
