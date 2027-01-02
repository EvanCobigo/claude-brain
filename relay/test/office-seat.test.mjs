// How people in the office sit down, sit and get up: with their swivel chair, round the desk, without a jump, and with their arms outside their body.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, OROOM, OFF_TALL, SEAT, seatAt, emptyChair, spotOf, officePlan, officeWalls, officeWorld, officeStep, whereIs, drawPerson, chairSwing, shaper, PERSON_ACTS, PERSON_CUES, PERSON_SEATED, SOUND })"), m = g.shaper(), T0 = 1e6, wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const size = (boss) => g.OFF_TALL * (boss ? 1.03 : .97), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const call = (id, tool, start, end = null) => ({ id, tool, start, end, say: "" }), state = (o = {}) => ({ id: "a", live: true, mode: "think", start: T0 - 500, given: null, answered: null, call: null, subs: [], fail: 0, text: "", ...o }), sub = (o = {}) => ({ id: "g1", n: 1, state: "thinking", text: "", started: T0 - 400, ended: null, call: null, ...o });
// plays states and draws whoever is asked for. at(t): the state then; see(p, r, W, P, q, t) after every frame, q: what drawPerson gave
function play(at, secs, who, see, { fps = 60, calm = false } = {}) {
  const P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: 2, more: {} }]); P.walls = g.officeWalls(P); const W = g.officeWorld(), desks = new Map([["g1", 0], ["g2", 1]]);
  for (let i = 0; i < secs * fps; i++) { const t = i / fps, now = 100 + t; g.officeStep(W, P, [{ d: at(t), desks }], T0 + t, now, 1 / fps, calm); const p = W.men.get("a|" + who); if (!p) continue; m.clear();
    const act = p.sit && !p.there ? "seat" : p.way ? "stand" : p.act, q = g.drawPerson(m, { x: p.x, y: 0, z: p.z, face: p.face, act, since: now - p.since, now, dt: 1 / fps, walk: p.way && !p.sit ? p.walk : null, down: p.sit ? p.down : null, pace: p.pace, carry: p.carry, fig: p.fig, seed: p.seed, kind: p.boss ? "boss" : "sub", size: size(p.boss), detail: 2, fade: 1, calm }); see(p, p.boss ? P.suites[0].boss : P.rooms.get("a|desk0"), W, P, q, t); }
  return W;
}
const job = (id, t0, end, books, t) => t >= t0 ? [{ id, t0: T0 + t0, end: t >= end ? T0 + end : null, fail: false, room: "desk", act: "type", say: id, who: "self", kind: "edit", books, fresh: [] }] : [];   // Claude gets up for the book of a file it edits
const errand = { main: (t) => state({ tasks: [...job("c1", 3, 3.4, [0], t), ...job("c2", 38, 42, [1], t)], mode: t < 3 || (t > 14 && t < 38) ? "think" : "work", answered: t > 66 ? T0 + 66 : null }), g1: (t) => state({ subs: [sub({ call: t < 3 ? null : call("c1", "Grep", T0 + 3, T0 + 3.4), ...(t > 42 ? { state: "done", good: true, ended: T0 + 42 } : {}) })] }) };

test("seat: where one stands before the chair is where the way ends, clear of chair and desk", () => {
  for (const id of ["boss", "desk", "pool"]) { const o = g.OROOM[id], s = o.spots[0], r = { id, more: 0 }, q = g.seatAt(r, 0, 0), e = g.seatAt(r, 0, g.SEAT.long), D = o.desk; assert.ok(dist([q.a, q.b], s.via.at(-1)) < .002, `${id}: ${q.a.toFixed(3)}, ${q.b.toFixed(3)}`); assert.equal(q.down, 0); assert.equal(e.down, 1); assert.ok(Math.abs(e.a - s.a) + Math.abs(e.b - s.b) < 1e-9 && Math.abs(wrap(e.yaw - s.face)) < 1e-9, "at the desk he sits at his place"); assert.ok(q.a < D.a0 || q.a > D.a1 || Math.min(Math.abs(q.b - D.b0), Math.abs(q.b - D.b1)) > .3, "clear of the desk"); assert.ok(Math.abs(s.out[2]) > 1, "turned well away from it"); }
});
for (const who of ["main", "g1"]) test(`seat: ${who === "main" ? "the boss" : "a subagent"} gets up and sits down with the chair, round the desk, and nothing jumps`, () => {
  let was = null, up = null, down = null, trips = 0, sat = 0, acts = new Set(), turned = 0, far = 0; const took = { up: [], down: [] };
  play(errand[who], 130, who, (p, r, W, P, q, t) => {
    const D = g.OROOM[r.id].desk, [a, b] = r.f.back(q.hip[0], q.hip[2]), [pa, pb] = r.f.back(p.x, p.z), inn = (x, y, k) => x > D.a0 - k && x < D.a1 + k && y > D.b0 - k && y < D.b1 + k, say = `${t.toFixed(2)} s, ${p.act}, at ${a.toFixed(2)}, ${b.toFixed(2)}`; acts.add(p.act);
    assert.ok(!inn(a, b, 0), "hips in the desk: " + say); if (!p.sit && p.room === r) assert.ok(!inn(pa, pb, .15), "a way through the desk: " + say);
    if (was) { const v = Math.hypot(q.hip[0] - was.hip[0], q.hip[1] - was.hip[1], q.hip[2] - was.hip[2]) * 60; far = Math.max(far, v); assert.ok(v < g.OFFICE.fast + 1.3, `hips at ${v.toFixed(1)} m/s: ${say}`); assert.ok(Math.abs(wrap(q.yaw - was.yaw)) * 60 < 7.5, `turns at ${(wrap(q.yaw - was.yaw) * 60).toFixed(1)}: ${say}`); }
    const c = W.chairs.get(r.key); if (p.sit && p.down > .6) { assert.ok(Math.abs(wrap(q.yaw - c.yaw - r.f.th)) < (p.there ? .02 : .12), `the body turns as the chair does: ${wrap(q.yaw - c.yaw - r.f.th).toFixed(3)}, ${say}`); assert.ok(p.down < 1 || dist([a, b], [c.a, c.b]) < .09, "and stays on it"); }
    if (was?.chair && c) assert.ok(dist([c.a, c.b], [was.chair.a, was.chair.b]) * 60 < 1.2 && Math.abs(c.yaw - was.chair.yaw) * 60 < 5, "no chair jumps: " + say);
    if (p.sit && p.way && up == null) up = t; if (up != null && !p.sit) { took.up.push(t - up); up = null; trips++; } if (p.sit && !p.way && !p.there && down == null) down = t; if (p.there && p.sit) { sat++; if (down != null) took.down.push(t - down); down = null; if (p.act === "think") turned = Math.max(turned, Math.abs(p.sit.turn)); if (p.act === "type" && t - (100 + t - p.since - 100) > 0 && 100 + t - p.since > 3) assert.ok(Math.abs(p.sit.turn) < .02, "straight at the keys"); }
    was = { hip: q.hip.slice(), yaw: q.yaw, chair: c && { ...c } };
  });
  assert.ok(trips >= 2 && sat > 200, `${trips} times up, ${sat} frames in the chair`); for (const [k, l] of Object.entries(took)) { assert.ok(l.length, k); for (const v of l) assert.ok(v > .9 && v < 2.6, `${k} in ${v.toFixed(2)} s`); } assert.ok(acts.has("seat") && acts.has("pick"), [...acts].join()); assert.ok(turned > .1 && turned < .5, "he swings a little while he thinks: " + turned.toFixed(2));
});
test("seat: whoever changes his mind on the way goes round the desk too", () => {
  let n = 0; for (let k = 0; k < 24; k++) { const t1 = 3 + k * .27, tools = ["Read", "Grep", "Edit"]; play((t) => state({ subs: [sub({ call: t < 3 ? null : t < t1 ? call("c1", "Read", T0 + 3) : t < t1 + 2.1 ? call("c2", tools[k % 3 === 0 ? 2 : 1], T0 + t1) : call("c3", "Edit", T0 + t1 + 2.1) })] }), 30, "g1", (p, r) => { if (p.sit || p.room !== r) return; const D = g.OROOM.desk.desk, [a, b] = r.f.back(p.x, p.z); n++; assert.ok(!(a > D.a0 - .02 && a < D.a1 + .02 && b > D.b0 - .02 && b < D.b1 + .02), `turned round after ${(t1 - 3).toFixed(1)} s, through the desk at ${a.toFixed(2)}, ${b.toFixed(2)}`); }, { fps: 20 }); } assert.ok(n > 300, n);
});
test("seat: when the page is opened, and with reduced motion, everybody is at once where they belong", () => {
  play(errand.main, .2, "main", (p) => { assert.ok(p.there && p.sit && p.down === 1); }); let walked = false; play(errand.main, 30, "main", (p) => { if (p.way || (p.sit && !p.there) || (p.sit && p.sit.turn)) walked = true; }, { calm: true, fps: 20 }); assert.ok(!walked);
});
// how deep an arm lies in the trunk. Near the shoulder a sleeve touches the jacket by nature: that much is allowed there and fades to nothing further down
const armDepth = (worst) => (i, sh, el, h, H, within, act, film) => { const see = (part, q, r, free) => { const d = within(q, r) - free - (film < .5 ? .008 : 0);   // in the instant one act melts into the next the sleeve may press in a little more
   if (d > worst.d) Object.assign(worst, { d, say: `${act} at ${film.toFixed(1)} s, ${i ? "right" : "left"} ${part}` }); }, on = (a, b, k) => a.map((v, j) => v + (b[j] - v) * k); for (let j = 0; j <= 8; j++) { const k = j / 8; if (k >= .5) see("upper arm", on(sh, el, k), .05, Math.max(0, .75 - k) * .16); see("forearm", on(el, h, k), .045, 0); } for (const k of [.05, .1]) see("hand", h.map((v, j) => v + H.Z[j] * k), .015, 0); };
test("seat: nobody's arms go through their body, whatever they do, however they are built", () => {
  for (const boss of [true, false]) for (let seed = 1; seed <= 14; seed++) { const worst = { d: -9 }, fig = { probe: armDepth(worst) }; let now = 50; const one = (act, secs, o = {}) => { for (let t = 0; t < secs; t += 1 / 12) { now += 1 / 12; m.clear(); g.drawPerson(m, { x: 0, z: 0, face: 0, act, since: t, now, dt: 1 / 12, walk: null, fig, seed, kind: boss ? "boss" : "sub", size: size(boss), detail: 2, fade: 1, ...(typeof o === "function" ? o(t) : o) }); } };
    for (const act of g.PERSON_ACTS) one(act, Math.min(18, g.PERSON_CUES[act].long * 1.1)); for (const act of ["type", "think", "read", "wait", "rest", "think", "take", "type"]) one(act, 2.4, { down: 1 });   // and while one act melts into the next
    for (const carry of [null, "parcel", "book", "paper"]) { one("seat", 1.2, (t) => ({ carry, down: 1 - t / 1.2 })); one("stand", 1.5, { carry }); one("stand", 2, (t) => ({ carry, walk: t * 1.4, pace: 1.4, x: 0, z: t * 1.4 })); one("seat", 1.2, (t) => ({ carry, down: t / 1.2, z: 2.8 })); }
    assert.ok(worst.d < .015, `${boss ? "boss" : "sub"} ${seed}: ${(worst.d * 100).toFixed(1)} cm deep, ${worst.say}`); }
});
test("seat: steps are quiet, soft and dark, and not all equally loud", () => {
  const sr = 24000, page = g.SOUND.sample("page", 0, sr), pitch = (d) => { let a = 0, b = 0; for (let i = 1; i < d.length; i++) { a += (d[i] - d[i - 1]) ** 2; b += d[i] ** 2; } return Math.sqrt(a / b) * sr / 6.2832; };
  for (const n of ["step", "tap"]) for (let v = 0; v < 10; v++) { const d = g.SOUND.sample(n, v, sr), i = d.findIndex((x) => Math.abs(x) > .3); assert.ok(i > sr * .0022, `${n} ${v} begins softly: ${(i / sr * 1000).toFixed(1)} ms`); assert.ok(pitch(d) < 420, `${n} ${v} is dark: ${pitch(d).toFixed(0)} Hz`); } assert.ok(pitch(page) > 1000);
});

test("the boss can swivel and leave to the left for the prompt socket", () => {
  const { officePlan, seatAt, wayTo, SEAT, SOCKET_AT } = load().get("({officePlan, seatAt, wayTo, SEAT, SOCKET_AT})");
  const P = officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: 1, more: {} }]), S = P.suites[0], r = S.boss;
  const left = seatAt(r, 0, 0, 0, 0, -1), right = seatAt(r, 0, 0, 0, 0, 1);
  assert.ok(left.a < -.35 && right.a > .35);
  const path = wayTo(P, S, { r, i: 0, side: -1 }, { r, i: SOCKET_AT }).map(([x, z]) => r.f.back(x, z));
  assert.ok(path[1][0] < -.35);
  assert.ok(path.slice(1).every(([a, b]) => a < 0 && b > 3.36));
});

test("the visitor walks through a crowd without slowing down", () => {
  const {OFF,officePlan,officeWalkStep,officeWorld} = load().get("({OFF,officePlan,officeWalkStep,officeWorld})");
  const P=officePlan([]), [x,z]=P.house.elevator.f.at(0,1);
  OFF.world=officeWorld();
  OFF.keys.add("w");
  function walk() {
    OFF.walk={x,z,yaw:0,vx:0,vz:0};
    officeWalkStep(P,.1,1);
    return [OFF.walk.x,OFF.walk.z];
  }
  const [u,v]=walk();
  assert.ok(Math.hypot(u-x,v-z)>0);
  OFF.world.men.set("worker",{x:u,z:v});
  assert.deepEqual(walk(),[u,v]);
});
