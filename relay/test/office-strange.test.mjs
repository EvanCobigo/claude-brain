import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { office } from "./office-card.mjs";

const sizes = [1, 2, 4, 8, 12];
const setup = () => load().get(`({
  OFF, OFFICE, officeOptions, officePlan, officeWalls, officeSigns, officeHits, officeSight,
  officeWalkStep, officeAtlas, atlasPosition, atlasPath, wayTo, wayLong,
  whereIs, cuts, shaper, strangeRoomAt, strangeOverlap, riftPlaces, officeSpace, ceilingFeed
})`);
const data = n => Array.from({length:n}, (_,i) => ({
  id:"session"+i, repo:"repo"+i, k:0, n:i+1, desks:2, more:{}
}));
const plain = x => JSON.parse(JSON.stringify(x));

function realBuilding(g,P) {
  const said=[], occupied=[];
  const by=new Map(P.suites.map((s,i)=>[s.id,{id:s.id,no:i+1,start:1,project:s.site.repo,goal:"Test the office"}]));
  g.officeSigns(g.shaper(),P,{by,desks:new Map(),said,occupied});
  const A=g.officeAtlas(P), from={x:P.house.x,z:P.house.z};
  const ways=P.suites.flatMap(S=>[S.boss,...S.common.rooms].map(r=>g.wayTo(P,S,from,{r,i:0})));
  return plain({
    halls:P.halls.map(q=>q.b), sites:P.sites.map(q=>q.box),
    far:P.far.map(q=>q.b), lift:P.house.elevator.box,
    rooms:[...P.rooms].map(([key,r])=>[key,r.box]), sides:P.loop.sides,
    shapes:A.shapes, labels:A.labels, goals:[...A.destinations.keys()], ways,
    distances:ways.map(g.wayLong), said, signs:occupied[0].fixed.filter(q=>q.kind==="sign")
  });
}

for (const n of sizes) test(`real building, routes, collision and repeat visits with ${n} projects`,()=>{
  const g=setup();
  g.officeOptions.strangeSpaces=false;
  const original=g.officePlan(data(n));
  assert.equal(original.strange.rooms.length,0);
  assert.equal(original.strange.window,null);
  g.officeOptions.strangeSpaces=true;
  const P=g.officePlan(data(n)), reloaded=setup().officePlan(data(n));
  assert.ok(P.strange.window);
  assert.equal(P.strange.rooms.length,3);
  assert.deepEqual(plain(P.strange),plain(reloaded.strange));
  assert.deepEqual(realBuilding(g,P),realBuilding(g,original));
  const walls=P.walls=g.officeWalls(P);
  const w=P.strange.window;
  assert.ok(g.officeHits(P,...w.f.at(0,-.05),false),"the glass cannot be walked through");
  const sight=g.officeSight(P,...w.f.at(0,-2.5));
  const target=depth=>{
    const [x,z]=w.f.at(0,depth);
    return sight.sees([x-.02,1,z-.02],[x+.02,2,z+.02]);
  };
  assert.ok(target(-.05),"the window can be seen");
  assert.ok(!target(7),"the real building beyond the cubicles is occluded");
  for (const q of P.strange.rooms) {
    assert.ok(q.doors.every(d=>!g.officeHits(P,...d.anchor,false)));
    assert.ok(q.cells.every(b=>P.halls.every(h=>!g.strangeOverlap(b,h.b))));
    for (const [a,b,X,Z] of q.plan) {
      assert.ok(!g.officeHits(P,...q.f.at((a+X)/2,(b+Z)/2),false));
      assert.equal(g.whereIs(P,...q.f.at((a+X)/2,(b+Z)/2)).hall,undefined);
    }
  }
  for (const {f} of g.riftPlaces(P)) {
    assert.ok(!g.strangeRoomAt(P,...f.at(0,1.5)));
  }
  const solid=walls.filter(w=>w.lo<1 && !w.trim && w.y===0);
  const A=g.officeAtlas(P);
  for (const q of P.strange.rooms) for (const d of q.doors) {
    const [x,z]=q.f.at(d.x,.65), k={x,z,up:false,strange:{id:q.id,x:d.x}};
    assert.deepEqual(plain(g.atlasPosition(P,k,null)),plain(d.anchor));
    assert.ok(!A.destinations.has(q.id));
    const [route]=g.atlasPath(A,k,[x,z],"lobby");
    assert.deepEqual(plain(route[0]),plain(d.anchor));
    assert.deepEqual(plain(route.at(-1)),[P.house.x,P.house.z]);
    for (let i=1;i<route.length;i++)
      assert.ok(!solid.some(w=>g.cuts(w.b,route[i-1],route[i])),`a lobby route touches a wall: ${q.id}`);
  }
});

function walk(g,P,k,heading,seconds,monitor) {
  k.yaw=heading;
  for (let t=0;t<seconds;t+=.125) {
    g.officeWalkStep(P,.125,t);
    assert.ok(!g.officeHits(P,k.x,k.z,k.up),"visitor remains on the walkable floor");
    monitor?.();
  }
}
function exitPoints(q, x, z) {
  const [a,b]=q.f.back(x,z);
  const door=q.doors.reduce((d,e)=>Math.abs(d.x-a)<Math.abs(e.x-a)?d:e);
  if (q.id==="corners") {
    const bend=b>=2.55 ? [[a,3.35],[door.x,3.35]] : [];
    return [...bend,[door.x,-.62]];
  }
  return b>=q.plan[0][3] ? [[door.x,b],[door.x,-.62]] : [[door.x,-.62]];
}
function follow(g,P,k,q,points) {
  let seconds=0;
  for (const [a,b] of points) {
    const [x,z]=q.f.at(a,b);
    for (let i=0;Math.hypot(x-k.x,z-k.z)>.19;i++) {
      assert.ok(i<160 && seconds<20,`trapped in ${q.id} at ${q.f.back(k.x,k.z)} aiming at ${[a,b]}`);
      walk(g,P,k,Math.atan2(x-k.x,z-k.z),.125);
      seconds+=.125;
    }
    k.vx=k.vz=0;
  }
}

test("ten minutes of seeded walking in each building, with exits and solid walls",()=>{
  const g=setup(), K=g.OFF.keys;
  K.add("w");
  let seed=1874;
  const roll=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  for (const n of sizes) {
    const P=g.officePlan(data(n));
    for (const q of P.strange.rooms) {
      const door=q.doors[0], [x,z]=door.approach;
      const k=g.OFF.walk={x,z,y:0,yaw:q.f.th,pitch:0,vx:0,vz:0};
      follow(g,P,k,q,[[door.x,.66]]);
      assert.equal(g.strangeRoomAt(P,k.x,k.z),q);
      // The walker chooses a new heading at irregular intervals. When the
      // walk reaches the hall, start the next trial at an entrance.
      for (let elapsed=0;elapsed<200;) {
        const seconds=.375+roll()*1.625;
        walk(g,P,k,roll()*Math.PI*2,seconds,()=>{
          const inside=g.strangeRoomAt(P,k.x,k.z);
          assert.ok(inside===q || g.whereIs(P,k.x,k.z).hall,"no crossing through the outer wall");
        });
        elapsed+=seconds;
        if (!g.strangeRoomAt(P,k.x,k.z)) {
          Object.assign(k,{x:door.approach[0], z:door.approach[1], vx:0, vz:0});
          follow(g,P,k,q,[[door.x,.66]]);
        }
      }
      follow(g,P,k,q,exitPoints(q,k.x,k.z));
      assert.ok(g.whereIs(P,k.x,k.z).hall,"back on the loop in under 20 seconds");
      if (q.id==="corners") {
        const other=q.doors[1];
        follow(g,P,k,q,[[door.x,3.4],[other.x,3.4],[other.x,-.62]]);
        assert.ok(g.whereIs(P,k.x,k.z).hall);
        assert.notDeepEqual(plain(door.anchor),plain(other.anchor));
      }
    }
  }
});

test("the drawing waits for the visitor to leave a changing pocket",()=>{
  const {V,g,draw,add}=office({many:0,subs:0});
  const options=V.get("officeOptions");
  options.fissures=0;
  for(let i=0;i<4;i++) add("work"+i,"/w/repo"+i,0);
  draw(10,80);
  g.officeWalk(true);
  const previous=g.OFF.plan, q=previous.strange.rooms.find(q=>q.id==="large");
  const [x,z]=q.f.at(0,4);
  Object.assign(g.OFF.walk,{x,z,yaw:q.f.th});
  for(let i=4;i<8;i++) add("work"+i,"/w/repo"+i,0);
  draw(52,700);
  assert.equal(g.OFF.plan,previous);
  assert.equal(g.OFF.walk.x,x);
  assert.equal(g.OFF.walk.z,z);
  assert.ok(g.OFF.next?.ready,"the replacement is prepared");
  Object.assign(g.OFF.walk,{x:previous.house.x,z:previous.house.z,yaw:Math.PI});
  draw(4,80);
  assert.notEqual(g.OFF.plan,previous);
  assert.equal(g.OFF.plan.suites.length,8);
  assert.ok(g.OFF.walk);
});

test("visually gated scenery remains separate from the live staff and event lists",()=>{
  const {V,g,draw,say}=office({many:4,subs:1});
  const {cubicleWorkers,strangeRoomAt,atlasDots,officeOptions}=V.get("({cubicleWorkers,strangeRoomAt,atlasDots,officeOptions})");
  Object.assign(officeOptions,{fissures:0, motion:"On"});
  const P=g.OFF.plan, w=P.strange.window, paint=g.ROOM.paint;
  let parts=[];
  g.ROOM.paint=q=>{parts=[...q.parts]; return paint(q);};
  const present=()=>parts.some(k=>k.startsWith("cubicles"));
  draw(4,80);
  assert.ok(!present());
  g.officeWalk(true);
  const [x,z]=w.f.at(0,-2.5);
  Object.assign(g.OFF.walk,{x,z,yaw:w.f.th+Math.PI});
  draw(12,80);
  assert.ok(!present());
  assert.ok(!g.ROOM.has("cubicles"+g.OFF.key),"no hidden window mesh was built");
  Object.assign(g.OFF.walk,{yaw:w.f.th});
  draw(12,80);
  assert.ok(present());
  assert.ok(g.ROOM.has("cubicles"+g.OFF.key));
  const men=[...g.OFF.world.men.values()], dots=atlasDots(men,new Map()).length;
  assert.equal(g.OFF.heads.size,men.length);
  const geometry=(time,calm)=>{
    const m=g.shaper(); cubicleWorkers(m,w,time,calm);
    return Array.from(m.d.slice(0,m.n*12));
  };
  assert.deepEqual(geometry(0,true),geometry(20,true));
  assert.notDeepEqual(geometry(0,false),geometry(20,false));
  assert.equal(atlasDots(men,new Map()).length,dots);
  say("s0","PreToolUse",{tool_name:"Grep",tool_use_id:"look",tool_input:{pattern:"material"}});
  draw(12,80);
  assert.ok([...g.OFF.world.men.values()].every(p=>
    !strangeRoomAt(P,p.x,p.z) && (!p.at?.r || !p.at.r.key.startsWith("strange:")) &&
    p.plan.every(step=>!step.r?.key?.startsWith("strange:"))));
  g.OFF.walk.yaw+=Math.PI;
  draw(12,80);
  assert.ok(!present());
  assert.ok(!parts.some(key=>key.startsWith("strange:")));
});

test("the floor plan stays acoustically open at a doorway and quietens inside",()=>{
  const g=setup(),P=g.officePlan(data(4));
  for (const q of P.strange.rooms) for (const d of q.doors) {
    const hear = v => {
      const [x,z]=q.f.at(d.x,v), tone=g.officeSpace(P,x,1.55,z);
      return {tone,feed:g.ceilingFeed(tone,x,z)};
    };
    const hall=hear(-.15), threshold=hear(0), inside=hear(1), end=hear(q.id==="corners"?3.8:5);
    assert.ok(Math.abs(hall.feed-threshold.feed)<.03);
    assert.equal(threshold.tone.wet,hall.tone.wet);
    assert.ok(inside.feed<threshold.feed && end.feed<inside.feed);
    assert.ok(inside.tone.cutoff<threshold.tone.cutoff && end.tone.cutoff<inside.tone.cutoff);
  }
});
