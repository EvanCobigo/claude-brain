import test from "node:test";
import assert from "node:assert/strict";
import { Offices, listOffices } from "../src/offices.mjs";
import { listNotes } from "../src/memory.mjs";
import { load } from "./harness.mjs";

const names = "({ OFFICE, REST, OFF_STAND, hallWay,officePlan, officeWalls, officeSlots, homesOf, officeLedger, ledgerTake, officePlaces, officeFiles, commitsAll, officeWorld, officeMove, officeShift, officeWalkStep, OFF, loopWay, wayTo, cuts, whereIs })";
const D = load(), g = D.get(names);
const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const close = (a,b,message) => assert.ok(Math.abs(a-b) < 1e-6, message || `${a} != ${b}`);
const samePoint = (a,b) => close(distance(a,b),0);
const length = path => path.slice(1).reduce((n,p,i) => n+distance(path[i],p),0);
const shortest = (loop,a,b) => Math.min(Math.abs(a-b),loop.length-Math.abs(a-b));
function building(projects, wings, stage=0, reverse=false, api=g) {
  const homes = [], sessions = [];
  for (let i=0; i<projects; i++) {
    const repo = "project"+i, more = { library:stage, breakroom:stage*g.REST.step };
    for (const [room,[,,max]] of Object.entries(g.OFFICE.grow))
      more[room] = (stage===3 ? max : stage)*g.OFFICE.step;
    homes.push({key:repo, at:[2*i,2*i+1], more});
    for (let k=0; k<wings; k++) sessions.push({id:repo+"-"+k, repo, k, n:i*wings+k, desks:2+stage*4, more});
  }
  return api.officePlan(reverse?sessions.reverse():sessions,reverse?homes.reverse():homes);
}
const snapshot = P => JSON.stringify([P.loop.length,P.halls.map(h=>h.b),P.suites.map(S=>[S.id,S.door,S.th,S.box]),
  [...P.rooms].map(([id,r])=>[id,r.box,r.f.th]).sort()]);
function noOverlap(P) {
  const boxes = [
    ["tower",P.core],
    ...P.suites.map(s=>[s.id,s.box]),
    ...P.hubs.flatMap(h=>h.rooms.map(r=>[r.key,r.box])),
    ...P.halls.map((h,i)=>["hall"+i,h.b]),
    ...P.far.map(f=>[f.key,f.b])
  ];
  boxes.forEach(([name,a],i)=>{
    assert.ok(a.every(Number.isFinite) && a[0]<a[2] && a[1]<a[3],name);
    for (let j=0; j<i; j++) {
      const [other,b] = boxes[j];
      if (Math.min(a[2],b[2])-Math.max(a[0],b[0])>1e-6 && Math.min(a[3],b[3])-Math.max(a[1],b[1])>1e-6)
        assert.fail(`${name} at ${a} overlaps ${other} at ${b}`);
    }
  });
}
function circulation(P) {
  const L=P.loop, walls=g.officeWalls(P).filter(w=>w.lo<1 && w.y<1);
  const clear = (a,b) => {
    const left=Math.min(a[0],b[0]), right=Math.max(a[0],b[0]);
    const front=Math.min(a[1],b[1]), back=Math.max(a[1],b[1]);
    for (const w of walls) {
      if (w.b[0]>right || w.b[2]<left || w.b[1]>back || w.b[3]<front) continue;
      if (g.cuts(w.b,a,b)) assert.fail(`${a} to ${b} crosses ${w.b}`);
    }
  };
  assert.equal(L.sides.length,4);
  close(L.length,2*(L.width+L.height));
  let walked=0;
  for (const [i,s] of L.sides.entries()) {
    const next=L.sides[(i+1)%4];
    samePoint(s.b,next.a);
    close(s.length,distance(s.a,s.b));
    close(s.start,walked);
    close((s.b[0]-s.a[0])*(next.b[0]-s.b[0])+(s.b[1]-s.a[1])*(next.b[1]-s.b[1]),0);
    assert.ok(s.length>0);
    clear(s.a,s.b);
    for (let d=0;d<s.length;d+=1) {
      const [x,z]=s.a.map((v,j)=>v+(s.b[j]-v)*d/s.length);
      assert.ok(g.whereIs(P,x,z).hall,`missing floor at ${x}, ${z}`);
    }
    walked+=s.length;
  }
  close(walked,L.length);
  const lobby=P.house.lift.f.at(0,-1);
  for (const {door,f} of [...P.suites.map(s=>({door:s.door,f:s.F})),...P.hubs.flatMap(s=>s.rooms)]) {
    assert.ok(door>=0 && door<L.length);
    const path=g.loopWay(L,L.lobby,door);
    close(length(path),shortest(L,L.lobby,door));
    clear(lobby,path[0]);
    const into=[path.at(-1),...g.hallWay(P,path.at(-1),f.at(0,-.65)),f.at(0,-.65),f.at(0,.4)];
    for(let j=1;j<into.length;j++)clear(into[j-1],into[j]);
    for (let i=1;i<path.length;i++) clear(path[i-1],path[i]);
  }
  for (const S of P.suites) {
    for (const r of S.rooms) if (r.left!=null) clear(r.f.at(0,-.4),r.f.at(0,.4));
    for (const goal of [{lift:0},{out:1}]) {
      const path=g.wayTo(P,S,{r:S.boss,i:0},goal);
      for(let i=1;i<path.length;i++) clear(path[i-1],path[i]);
      const end=g.whereIs(P,...path.at(-1));
      if (goal.out) assert.equal(end.elevator?.key,P.house.elevator.key);
      else assert.ok(end.hall);
    }
  }
  const upstairs=P.you.f.at(0,.6);
  assert.ok(g.whereIs(P,...upstairs,true).room===P.you);
  for (const w of g.officeWalls(P)) if (w.y>1 && w.lo<1) assert.ok(!g.cuts(w.b,P.up.f.at(0,.5),upstairs));
}
const reload=load().get(names);
for (const n of [1,2,3,4,8,12]) test(`loop: ${n} projects, one to five wings, all growth stages and a reload`,()=>{
  for (let wings=1;wings<=5;wings++) for (let stage=0;stage<=3;stage++) {
    const P=building(n,wings,stage);
    assert.equal(P.suites.length,n*wings);
    assert.equal(P.hubs.length,n);
    noOverlap(P);
    if (stage===0 || stage===3) circulation(P);
    assert.equal(snapshot(P),snapshot(building(n,wings,stage,true,reload)));
  }
});
test("loop: both directions take the shorter arc, including the join at zero",()=>{
  const P=building(4,1), L=P.loop;
  const points=[L.lobby,...P.suites.map(s=>s.door),...P.hubs.flatMap(h=>h.rooms.map(r=>r.door)),.1,L.length-.1];
  for(const a of points) for(const b of points) if (a!==b)
    close(length(g.loopWay(L,a,b)), shortest(L,a,b));
  const longest=Math.max(...P.suites.map(S=>shortest(L,L.lobby,S.door)));
  assert.ok(longest+g.OFFICE.hall+g.OFFICE.wall<=80, `farthest door at ${longest} plus the doorway`);
  assert.ok(building(1,1).loop.length<L.length);
  assert.ok(building(8,1).loop.length>L.length);
});

test("loop: after ten empty minutes there is no footprint, but the relay still has the books and commits",()=>{
  const rows=[], events=new Map(), now0=1_790_000_000;
  let now=now0;
  const relay=new Offices({store:listOffices(),events:listNotes(rows).after,now:()=>now});
  function say(id,hook_event_name,more={}) {
    const event={session_id:id,cwd:"/w/"+id[0],hook_event_name,...more};
    const entry={ts:++now,event};
    rows.push({seq:rows.length+1,ts:now,session:id,body:JSON.stringify(entry)});
    if (!events.has(id)) events.set(id,[]);
    events.get(id).push(entry);
  }
  function start(id) {
    say(id,"SessionStart");
    say(id,"Git",{repo:"github.com/shop/"+id[0],top:"/w/"+id[0],branch:"main"});
    say(id,"UserPromptSubmit",{prompt:"inspect the shop"});
  }
  const page=()=>{
    const L=g.officeLedger(), M=g.officePlaces();
    return ids=>{
      const list=ids.map(id=>{
        const s=D.api.newSession(id);
        s.events=events.get(id).slice();
        s.root=s.events[0].event.cwd;
        s.state=D.api.build(s);
        s.last=s.state.last;
        return s;
      });
      for(let i=0;i<12;i++) {
        const open=[...L.offices].map(([o,q])=>[o,q.v||0]);
        const result=JSON.parse(relay.view(L.v,open));
        g.ledgerTake(L,result);
        if (!result.behind && ids.every(id=>L.offices.get(L.sessions.get(id)?.o)?.v)) break;
      }
      g.officeSlots(M,list,L,now);
      const P=g.officePlan(list.map(s=>({id:s.id,...M.at.get(s.id),desks:2,more:{}})),g.homesOf(M));
      return {P,states:list.map(s=>s.state)};
    };
  };
  start("a1");
  for(const [tool_name,tool_input,tool_response] of [
    ["Read",{file_path:"/w/a/src/old.js"},{}],
    ["Bash",{command:'git commit -am "one"'},{stdout:"[main abc1234] one\n 1 file changed"}]
  ]) {
    const call={tool_name,tool_input,tool_use_id:"u"+tool_name};
    say("a1","PreToolUse",call);
    say("a1","PostToolUse",{...call,tool_response});
  }
  start("b1");
  const see=page(), before=see(["a1","b1"]);
  assert.equal(before.P.hubs.length,2);
  say("a1","SessionEnd");
  assert.equal(g.OFF_STAND,600);
  assert.equal(see(["b1"]).P.hubs.length,2);
  now+=598;
  assert.equal(see(["b1"]).P.hubs.length,2);
  now+=3;
  const after=see(["b1"]).P;
  assert.equal(after.hubs.length,1);
  assert.equal(after.sites.length,1);
  assert.equal(after.loop.length,building(1,1).loop.length);
  assert.equal(snapshot(after),snapshot(page()(["b1"]).P));
  start("a2");
  for(const view of [see,page()]) {
    const {P,states}=view(["a2","b1"]);
    assert.equal(P.hubs.length,2);
    assert.deepEqual(Array.from(g.officeFiles(states[0]),q=>q.path),["src/old.js"]);
    assert.equal(g.commitsAll(states[0]).length,1);
  }
});

test("loop: a project joins and leaves while a wing turns with a visitor and a loaded worker",()=>{
  let A,B,S,T;
  for(let n=1;n<=11;n++) {
    A=building(n,1);
    B=building(n+1,1);
    S=A.suites.find(s=>Math.cos(s.th-B.by.get(s.id).th)<.1);
    if(S) break;
  }
  assert.ok(S,"at least one wing changed sides");
  T=B.by.get(S.id);
  for(const walking of [false,true]) {
    const W=g.officeWorld(), [x,z]=S.F.at(0,.8);
    const visitor={x,z,yaw:S.th,pitch:0,vx:0,vz:0,up:false,y:0,bob:0,gone:0,turn:0};
    if(walking) {
      g.OFF.world=W;
      g.OFF.walk=visitor;
      g.OFF.keys.add("w");
      g.officeWalkStep(A,1/30,10);
      g.OFF.keys.clear();
      assert.ok(Math.hypot(visitor.x-x,visitor.z-z)>0);
    }
    const offset=S.F.back(visitor.x,visitor.z);
    const way=g.wayTo(A,S,{r:S.boss,i:0},{lift:0}), [px,pz]=way[0];
    const p={sid:S.id,x:px,z:pz,face:S.th+.4,way,trail:way,leg:1,fig:{P:[],px,pz},carry:"book"};
    W.men.set("reader",p);
    for(const [from,to,wing] of [[A,B,T],[B,A,S]]) {
      g.officeMove(W,g.officeShift(from,to),visitor);
      samePoint(wing.F.back(visitor.x,visitor.z),offset);
      close(Math.cos(visitor.yaw-wing.th),1);
      samePoint(wing.F.back(p.x,p.z),S.F.back(px,pz));
      samePoint([p.fig.px,p.fig.pz],[p.x,p.z]);
      close(Math.cos(p.face-wing.th-.4),1);
      assert.equal(p.carry,"book");
      const walls=g.officeWalls(to).filter(w=>w.y<1 && w.lo<1);
      const remaining=[[p.x,p.z],...p.way.slice(p.leg)];
      assert.ok(remaining.length>1);
      for(let i=1;i<remaining.length;i++)
        assert.ok(!walls.some(w=>g.cuts(w.b,remaining[i-1],remaining[i])),"next leg through a wall");
      assert.ok(g.whereIs(to,...remaining.at(-1)).hall);
    }
    g.OFF.walk=null;
  }
});

test("loop: sessions arriving together wait for a single change after 30 seconds",()=>{
  const page=load(), api=page.get("({OFF,sessions,drawOffice})");
  // The live view schedules changes while the card is active.
  const card=page.get("ROOM");
  for(const key of Object.keys(card)) if(typeof card[key]==="function") card[key]=()=>true;
  card.cut=function*(){};
  let ms=1000;
  page.ctx.performance.now=()=>ms;
  function add(id) {
    const s=page.api.newSession(id), t=Date.now()/1000-10;
    s.root="/w/"+id;
    s.events=["SessionStart","UserPromptSubmit"].map((hook_event_name,i)=>({
      ts:t+i, event:{session_id:id,cwd:s.root,hook_event_name,prompt:"inspect"}
    }));
    s.state=page.api.build(s);
    s.last=s.state.last;
    api.sessions.set(id,s);
  }
  function draw(time) {
    ms=time;
    api.drawOffice(900,600,.05);
    return api.OFF.plan;
  }
  add("first");
  const initial=draw(1000);
  assert.equal(initial.suites.length,1);
  add("second");
  assert.ok(draw(11000)===initial, "held at 10 seconds");
  add("third");
  assert.ok(draw(30999)===initial, "held before 30 seconds");
  const next=draw(32000);
  assert.deepEqual([...next.by.keys()].sort(),["first","second","third"]);
  assert.ok(draw(33000)===next, "no second change");
});

test("loop: the directory and four corners follow the shorter arc", () => {
  const { officeGuide } = D.get("({officeGuide})");
  for (const n of [4, 12]) {
    const P = building(n, 1), { directory, arrows } = officeGuide(P);
    assert.equal(directory.length, n);
    assert.equal(arrows.length, 6);
    for (const { rows } of arrows) {
      assert.ok(rows.length <= 4);
      assert.equal(rows.at(-1).to, P.loop.lobby);
      for (const { dir, at, to } of rows) {
        const delta = (to - at + P.loop.length) % P.loop.length;
        close(dir === 1 ? delta : P.loop.length - delta, shortest(P.loop, at, to));
      }
    }
  }
});

test("loop: a walker in each hall stays on the floor and can keep walking after a change",()=>{
  const small=building(3,1), large=building(7,1);
  for(const [A,B] of [[small,large],[large,small]]) for(const side of A.loop.sides) {
    const x=(side.a[0]+side.b[0])/2, z=(side.a[1]+side.b[1])/2;
    const yaw=Math.atan2(side.b[0]-side.a[0],side.b[1]-side.a[1]);
    const me={x,z,yaw,up:false,pitch:0,bob:0,turn:0,gone:0,y:0,vx:0,vz:0};
    g.OFF.walk=me;
    g.OFF.world=g.officeWorld();
    g.officeMove(g.OFF.world,g.officeShift(A,B),me);
    assert.ok(g.whereIs(B,me.x,me.z).hall);
    const start=[me.x,me.z];
    g.OFF.keys.add("w");
    for(let i=0;i<10;i++) g.officeWalkStep(B,1/30,10+i/30);
    g.OFF.keys.clear();
    assert.ok(distance(start,[me.x,me.z])>.2);
    assert.ok(g.whereIs(B,me.x,me.z).hall);
  }
  g.OFF.walk=null;
});

test("loop: a seated call, its rolled chair and waiting deliveries follow a turning office", () => {
  const { officeState, officeStep, officeDesks, dial, phoneRoll, telUp, officeShown,
    drawPerson, shaper, deskPoint, OROOM, inRoom } = D.get("({officeState, officeStep, officeDesks, dial, phoneRoll, telUp, officeShown, drawPerson, shaper, deskPoint, OROOM, inRoom})");
  let A, B, S;
  for (let n = 1; n < 12 && !S; n++) {
    A = building(n, 1);
    B = building(n + 1, 1);
    S = A.suites.find(wing => Math.cos(wing.th - B.by.get(wing.id).th) < .1);
  }
  assert.ok(S);
  A.walls = g.officeWalls(A);
  B.walls = g.officeWalls(B);
  let now = 100;
  const W = g.officeWorld(), t = Date.now() / 1000 - 20;
  const session = D.api.newSession(S.id);
  session.root = "/w/" + S.id;
  session.events = [{ ts: t, event: { hook_event_name: "SessionStart", session_id: S.id, cwd: session.root } }];
  session.state = D.api.build(session);
  session.last = session.state.last;
  const tick = (P) => {
    now += .05;
    const d = officeState(session, t + now - 100);
    officeStep(W, P, [{ d, desks: officeDesks(d.crew) }], t + now - 100, now, .05, false);
  };
  tick(A);
  const boss = W.men.get(S.id + "|main"), room = S.boss;
  dial(W, S.id, S.id + "|clerk", "here");
  tick(A);
  assert.equal(boss.call?.from, "desk");
  const call = boss.call;
  const q = W.staff.get(S.id), paper = { n: 1, says: [] }, mail = { key: S.id + "|prompt", goal: "check the loop", sent: true };
  q.papers.push(paper);
  q.mail.push(mail);
  q.inbox.push({ kind: "paper", paper }, { kind: "parcel", mail });
  const box = { room: room.key, t0: t, you: true };
  W.drops.set(mail.key, box);
  for (let i = 0; i < 30 && !telUp(boss, now); i++) tick(A);
  assert.ok(telUp(boss, now));
  assert.equal(phoneRoll(boss, now), 1);
  const chair = W.chairs.get(room.key);
  const at = room.f.back(boss.x, boss.z), turn = boss.face - room.f.th;
  const model = shaper();
  const draw = () => drawPerson(model.clear(), { ...officeShown(W, boss, now), now, dt: 0, detail: 1 }).thing.slice();
  const before = draw(), handset = room.f.back(before[0], before[2]);
  assert.ok(before.every(Number.isFinite));
  const source = [deskPoint("paper"), OROOM.boss.drop].map(point => inRoom(room, point));
  const move = g.officeShift(A, B), moved = B.by.get(S.id).boss;
  g.officeMove(W, move);
  samePoint(moved.f.back(boss.x, boss.z), at);
  close(Math.cos(boss.face - moved.f.th - turn), 1);
  const after = draw();
  samePoint(moved.f.back(after[0], after[2]), handset);
  close(after[1], before[1]);
  for (const [i, point] of [deskPoint("paper"), OROOM.boss.drop].entries()) {
    const [x, , z] = source[i], [dx, dz] = move(x, z);
    const [a, , b] = inRoom(moved, point);
    samePoint([a, b], [x + dx, z + dz]);
  }
  tick(B);
  assert.equal(boss.call, call);
  assert.ok(telUp(boss, now));
  assert.equal(W.chairs.get(moved.key).a, chair.a);
  assert.equal(q.inbox.length, 2);
  assert.equal(q.papers[0], paper);
  assert.equal(W.drops.get(mail.key), box);
});
