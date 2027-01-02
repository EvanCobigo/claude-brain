import test from "node:test";
import assert from "node:assert/strict";
import {load} from "./harness.mjs";
const D=load(),g=D.get("({stackLayer,stackTake,workerPile,workerStacks,agentSheets,incidentUpdate,incidentTrip,officeResult,frameAt})");

test("a deposit, lifting the sheets over the middle one and emptying",()=>{
  const q={papers:[],inbox:[],todo:[]};
  g.incidentUpdate(q,{failures:new Map([["login_test",1]])},1);
  const form=q.todo[0].form;
  g.incidentTrip(q,form).at(-1).then();
  assert.equal(q.papers[0],form);
  assert.equal(form.says[0].say,"We regret to report that login_test has failed. We are so sorry.");
  q.papers.unshift("older");q.papers.push("newest");
  assert.deepEqual(g.stackTake(q.papers,form),["newest"]);
  assert.deepEqual(q.papers,["older","newest"]);
  while(q.papers.length) g.stackTake(q.papers,q.papers.at(-1));
  assert.equal(q.papers.length,0);
});
test("two hundred sheets touch and stay compressed",()=>{
  for(const book of [false,true]) {
    let y=.75;
    for(let i=0;i<200;i++) {
      const l=g.stackLayer(i,200,book,.75);
      assert.ok(Math.abs(y-l.bottom)<1e-9 && l.top>y);y=l.top;
    }
    assert.ok(y<=.75+(book?.42:.16)+1e-9);
  }
});
test("two staff share a desk, one hands over, the desk moves",()=>{
  const r={id:"pool",key:"a|pool1"},a={home:r.key,plan:[{orders:["one"]}]},b={home:r.key,plan:[{orders:["two"]}]};
  const W={men:new Map([[1,a],[2,b]])};
  assert.deepEqual([...g.workerStacks(W,r).papers],["one","two"]);
  a.plan[0].turned=true;
  const point=g.workerPile(r.id),at=f=>f.at(point[0],point[2]);
  assert.notDeepEqual(at(g.frameAt(0,0,0,0)),at(g.frameAt(3,0,4,1)));
  assert.deepEqual([...g.workerStacks(W,r).papers],["two"]);
});
test("reloading the same task and completed results never adds pending work",()=>{
  const a={task:"read",results:[{tool:"Read",end:1},{tool:"Bash",end:null}]};
  const sheets=g.agentSheets(a,2);
  assert.equal(sheets.length,2);
  assert.equal(JSON.stringify(sheets),JSON.stringify(load().get("agentSheets")(a,2)));
});
test("repeated and simultaneous failures are one form, cleared after success",()=>{
  const s={},q={todo:[],inbox:[],papers:[],sheaf:[]};
  for(const label of ["login_test","index_test","login_test"])g.officeResult(s,{ok:false,label},"");
  for(let i=0;i<2;i++)g.incidentUpdate(q,{failures:s.officeFailures},i);
  assert.equal(q.todo.length,1);
  assert.match(q.todo[0].say,/2 tests.*login_test, index_test/);
  for(const label of ["login_test","index_test"])g.officeResult(s,{ok:true,label},"");
  g.incidentUpdate(q,{failures:s.officeFailures},3);
  assert.equal(q.forms.size,0);assert.equal(q.todo.length,0);
});
test("the drawn stacks stay clear of desk geometry at full height",async()=>{
  const {fights}=await import("./mesh.mjs");
  const {shaper,furnish,stir}=D.get("({shaper,furnish,stir})");
  for(const id of ["desk","pool","boss"]) {
    const m=shaper(),f=p=>p,papers=Array.from({length:200},()=>({n:1})),books=Array.from({length:5},(_,k)=>({k}));
    const info={seed:7,tests:[],files:0,edited:0,calls:0,commits:0,searches:0,done:0,more:0,busy:0,papers,books,worker:{papers,books}};
    furnish(m,id,f,info,{block(){},sign:()=>[0,0,1,1]});stir(m,id,f,info,5,false);
    assert.equal(fights(m,{skip:k=>k===2}).length,0,id);
  }
});
