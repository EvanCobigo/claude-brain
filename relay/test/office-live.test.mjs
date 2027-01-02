import test from "node:test";
import assert from "node:assert/strict";
import { office } from "./office-card.mjs";

function live(subs = 0) {
  const o = office({ many: 1, subs });
  Object.assign(o.V.get("officeOptions"), { fissures: 0, breakChance: 0 });
  const men = () => [...o.g.OFF.world.men.values()];
  const end = id => {
    o.say(id, "SessionEnd", { reason: "other" });
    o.g.sessions.get(id).ended = o.M.wall - 5;
  };
  return { ...o, men, end, run: seconds => o.draw(seconds * 10, 100) };
}

test("late arrivals unpack at their own desks after the live rebuild", () => {
  const { run, say, men } = live();
  run(60);
  for (let i = 0; i < 12; i++) {
    say("s0", "SubagentStart", { agent_id: "late" + i, agent_type: "Explore" });
    run(2);
  }
  run(156);
  assert.equal(men().filter(p => p.role === "sub" && p.there && p.at?.r?.id === "desk" && !p.carry).length, 12);
});

test("departures leave the tray free for the next prompt", () => {
  const { run, end, men, add } = live(12);
  run(200);
  end("s0");
  run(5);
  add("next", "/w/repo0", 0);
  run(60);
  assert.ok(men().some(p => p.sid === "next" && p.boss && p.there && p.at?.r?.id === "boss"));
  run(170);
  assert.equal(men().filter(p => p.sid === "s0").length, 0);
});

test("a full shift leaves through the hatch before closing", () => {
  const { run, end, men, g, V } = live(15);
  const onDeck = V.get("onDeck");
  run(90);
  const count = men().length, gone = new Set();
  assert.ok(count >= 25);
  end("s0");
  for (let i = 0; i < 2390 && men().length; i++) {
    run(.1);
    const trap = g.OFF.world.trap;
    if (trap?.open > .5) {
      gone.add(trap.key);
      assert.ok(!men().some(p => p.key !== trap.key && onDeck(g.OFF.plan, p)));
    }
  }
  assert.equal(gone.size, count, JSON.stringify(men().slice(0, 3).map(p => [p.key, p.at?.wait, p.slot, p.blocked, p.leg, p.there])));
  assert.equal(men().length, 0);
});

test("a reused wing moves with its rooms when the session name changes", () => {
  const { run, end, add, g, V } = live();
  run(55);
  const before = g.OFF.plan, old = before.by.get("s0");
  end("s0");
  add("replacement", "/w/repo0");
  run(35);
  for (let i = 1; i < 5; i++) add("other" + i, "/w/repo" + i);
  run(80);
  const after = g.OFF.plan, next = after.by.get("replacement");
  assert.equal(next.k, old.k);
  assert.equal(next.site.repo, old.site.repo);
  assert.ok(!after.by.has("s0"));
  const shift = V.get("officeShift")(before, after);
  for (const [a, b] of [[old.F, next.F], [old.boss.f, next.boss.f]]) {
    const [x,z] = a.at(0,1), [dx,dz] = shift(x,z), [u,v] = b.at(0,1);
    assert.ok(Math.hypot(x+dx-u,z+dz-v) < .01, "occupant follows the renamed wing");
  }
});

test("six minutes of arrivals and departures in five repositories", () => {
  const { run, end, add, g, V, men } = live(2);
  const { whereIs, riftIn } = V.get("({whereIs, riftIn})");
  const stopped = new Map();
  let stalled = 0, last;
  for (let tick = 0; tick < 3600; tick++) {
    if (tick % 300 === 0) {
      const i = tick / 300;
      if (i >= 3) end("s" + (i - 3));
      add("s" + (i + 1), "/w/repo" + ((i + 1) % 5), 2);
    }
    run(.1);
    const W = g.OFF.world, people = men();
    const front = people.filter(p => p.leaving).sort((a,b) => a.ticket-b.ticket)[0];
    stalled = front && (W.trap || people.some(p => p.at?.wait != null && p.there)) && front === last ? stalled + 1 : 0;
    last = front;
    assert.ok(stalled <= 200, "line stopped at " + front?.key + " tick " + tick + " leg " + front?.leg + " slot " + front?.slot);
    for (const p of people) {
      if (riftIn(W,p)) continue;
      assert.ok(whereIs(g.OFF.plan,p.x,p.z).house, "outside " + p.key + " tick " + tick);
      const q = stopped.get(p);
      if (p.at?.wait != null || p.there || !q || Math.hypot(p.x-q.x,p.z-q.z) > .03)
        stopped.set(p, { x:p.x, z:p.z, tick });
      else assert.ok(tick-q.tick <= 50, "stuck " + p.key + " tick " + tick);
    }
  }
});

test("a collapsed window keeps the last picture and Auto presents on the resize frame", () => {
  const { g, C, V } = live();
  const canvas = C.el;
  const events = [];
  C.n.present = () => events.push("present");
  let width = canvas.width;
  Object.defineProperty(canvas, "width", {
    get: () => width,
    set(value) { width = value; events.push("resize"); }
  });
  const pix = V.get("PIX");
  const initial = [canvas.width, canvas.height];
  g.drawOffice(0, 600, .04);
  g.drawOffice(900, 0, .04);
  assert.deepEqual([canvas.width, canvas.height], initial);
  assert.deepEqual(events, []);
  const programs = C.n.programs;
  for (const step of [1, 2, 0]) {
    pix.step = step;
    events.length = 0;
    g.drawOffice(920, 620, .04);
    assert.deepEqual(events, ["resize", "present"]);
    assert.ok(g.ROOM.COUNT.tris > 0);
  }
  assert.equal(C.n.programs, programs);
});

test("twelve prompts from four projects clear the single tray within a minute each", () => {
  const { run, say, add, g } = live();
  for (let i=1; i<4; i++) add("s"+i, "/w/repo"+i, 0);
  run(90);
  const sent = new Map(), taken = new Set();
  let box;
  for (let tick=0; tick<=1150; tick++) {
    if (tick<600 && tick%50===0) {
      const prompt="request "+tick;
      sent.set(prompt,tick);
      say("s"+(tick/50%4),"UserPromptSubmit",{prompt});
    }
    run(.1);
    const W=g.OFF.world;
    if (box && box.picked) {
      assert.ok(tick-sent.get(box.goal)<=600, box.goal+" took "+(tick-sent.get(box.goal))/10+"s");
      taken.add(box.goal);
      box=null;
    }
    if (box) assert.equal(W.tray,box);
    box=W.tray;
    const visible=[...W.staff.values()].flatMap(q=>q.mail.filter(m=>m.sounded && !m.picked));
    assert.equal(visible.length, box ? 1 : 0);
    if (box) assert.equal(visible[0],box);
  }
  assert.equal(taken.size,12);
});
