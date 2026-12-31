import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
const g=load().get("({drawTube, KEY_PATCH, strokes, fieldPulse})");
test("each physical key has a repeatable distinct patch and overlapping hits fade",()=>{
  assert.equal(new Set(g.KEY_PATCH.map(a=>a.join())).size,45);
  const list=g.strokes(9,0).list, s=g.strokes(9,list[0].t);
  assert.deepEqual([...g.fieldPulse(s)].flatMap((x,i)=>x?[i]:[]),[...g.KEY_PATCH[list[0].k]].sort((a,b)=>a-b));
  assert.ok(g.fieldPulse({...s,t:s.t+.6}).every(x=>!x));
  assert.ok(g.fieldPulse(g.strokes(9,list[1].t)).some(x=>x>0&&x<1));
});
test("the idle monitor drifts, conveys no information and holds still with motion reduced",()=>{
  const frame=(t,calm,type)=>{const data=[], c={save(){},restore(){},fillRect(){},fillText(...v){data.push(v)}};
    g.drawTube(c,{seed:78,type,text:"private",goal:"private",lines:[["private"]]},t,calm);
    assert.ok(data.length && data.every(([n])=>/^\d$/.test(n)));return data;};
  assert.notDeepEqual(frame(2,false),frame(3,false));
  assert.deepEqual(frame(2,true,[7,4]),frame(8,true));
});
test("boot goes from digits through letters to real text in reading order",()=>{
  const letter=load().get("bootLetter");
  assert.match(letter("!",.1,0),/^\d$/);
  assert.match(letter("!",.1,.3),/^[A-Z]$/);
  assert.equal(letter("!",.1,.6),"!");
  assert.notEqual(letter("!",.9,.6),"!");
  assert.equal(letter("!",.99,1),"!");
});
test("the face of each monitor points to its seat, including rotated rooms",()=>{
  const {monitorPlane,OTERM,OROOM,frameAt}=load().get("({monitorPlane,OTERM,OROOM,frameAt})");
  for(const id of Object.keys(OTERM)) for(const yaw of [0,1.57,3.14,-1.57]) {
    const f=frameAt(2,0,7,yaw), q=monitorPlane({id,key:id,f}), a=q.points[0];
    const {a:x,b:z}=OROOM[id].spots[0],eye=f([x,1.5,z]);
    assert.ok((eye[0]-a[0])*q.nx+(eye[2]-a[2])*q.nz>0,id);
    for(const p of q.points) for(const i of [0,1,2]) assert.ok(p[i]>=q.lo[i]-1e-6 && p[i]<=q.hi[i]+1e-6);
  }
});
