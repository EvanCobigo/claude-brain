import test from "node:test";
import assert from "node:assert/strict";
import {load} from "./harness.mjs";

const g=load().get("({officePlan,officeRooms,officeWalls,officeAtlas,atlasPath,atlasPosition,atlasDots,atlasSize,atlasAngle,cuts})");
function building(n) {
  const homes=Array.from({length:n},(_,i)=>({key:"repo"+i,name:"Project "+i,at:[i]}));
  return g.officePlan(homes.map(({key},i)=>({id:"session"+i,repo:key,k:0,n:i+1,desks:3,more:{}})),homes);
}
for(const n of [1,4,8]) test("directory and door routes for "+n+" projects",()=>{
  const P=building(n),A=g.officeAtlas(P),walls=g.officeWalls(P).filter(w=>w.lo<1 && w.y<1);
  assert.equal(A.labels.filter(x=>x.name.startsWith("Project")).length,n);
  for(const name of ["Lobby","Lift","Private","YOU"]) assert.ok(A.labels.some(l=>l.name===name));
  for(const h of P.halls) assert.ok(A.shapes.includes('x="'+h.b[0]+'" y="'+h.b[1]+'"'));
  for(const r of g.officeRooms(P)) if(!r.within) assert.equal(A.destinations.get(r.key).r,r);
  for(const S of P.suites) {
    const start=[P.house.x,P.house.z],k={up:false},[path]=g.atlasPath(A,k,start,S.boss.key);
    assert.ok(path.length>3);
    for(let i=1;i<path.length;i++) for(const w of walls)
      assert.ok(!g.cuts(w.b,path[i-1],path[i]),S.id+" through wall "+w.b);
    assert.equal(g.atlasPath(A,k,path.at(-1),S.boss.key).length,0);
    assert.deepEqual(k,{up:false});
  }
  const f=P.far[0]?.f;
  if(f) {const [x,z]=f.at(0,2);assert.deepEqual(g.atlasPosition(P,{x,z}),f.at(0,0));}
});
test("turn, departure and replacement of a building while navigating",()=>{
  const k={yaw:0};k.yaw+=Math.PI/2;assert.equal(g.atlasAngle(k),-90);
  const men=[{sid:"a",x:1,z:2,boss:true}],by=new Map([["a",{d:{mode:"wait"}}]]);
  assert.equal(g.atlasDots(men,by)[0].wait,true);men.pop();assert.equal(g.atlasDots(men,by).length,0);
  const A=g.officeAtlas(building(4)),B=g.officeAtlas(building(1));
  assert.ok(A.destinations.has("session3|boss"));
  assert.equal(g.atlasPath(B,k,[0,0],"session3|boss").length,0);
  assert.equal(g.atlasPath(B,k,[0,B.P.house.z],"you").length,2);
});
test("phone portrait and landscape leave the center and caption clear",()=>{
  for(const [w,h] of [[390,488],[844,296],[320,390],[568,204]]) {
    const box=g.atlasSize(w,h,false,true);
    assert.ok(box.top>=80 && box.w+8<w/2 && box.h+box.top<h-44);
    const big=g.atlasSize(w,h,true,false);
    assert.ok(big.w<w && big.h<h);
  }
});
