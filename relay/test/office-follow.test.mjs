// The lights that follow you on foot: which panels burn round the visitor, that they never flash, what the graphics card is told, and the buzz.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFF_LAMP, FOLLOW, lampFollows, officeFollowWant, officeFollow, officeFollowMap, officeBuzz, officeLights, officePlan, officeLamps, officeShell, shaper, OV, OFF, SOUND })");
// a long hall along z: a panel every 3.4 m, and one in a room beside it
const lamp = (z, o = {}) => ({ x: 0, z, w: .6, d: .2, y: 3, lit: 0, b: [-2, -60, 2, 60], k: 1, hall: true, way: true, ...o });
const hall = () => [...Array.from({ length: 30 }, (_, i) => lamp(-49.3 + i * 3.4)), lamp(0, { x: 4, hall: false, way: false, b: [2, -2, 6, 2] })];
const me = (z, vz = 0, yaw = 0) => ({ x: 0, z, vx: 0, vz, yaw });
const on = (F, lamps) => lamps.map((q, i) => [q, F.on[i]]).filter(([q, v]) => v && q.hall).map(([q]) => q.z);

test("follow: ahead on, behind off, and the room beside keeps its light", () => {
  const L = hall(), F = g.officeFollow({}, L, me(0, 0, 0), null, 0, 1 / 30, false);   // looking towards +z
  const lit = on(F, L); assert.ok(Math.max(...lit) > 7 && Math.min(...lit) > -3.5, "ahead " + lit); assert.equal(F.v[L.length - 1], 1); assert.ok(L.some((q, i) => q.z > 15 && !F.v[i]), "far ahead still off");
  let z = 0; for (let t = 1 / 30; t < 6; t += 1 / 30) { z += 2.9 / 30; g.officeFollow(F, L, me(z, 2.9), null, t, 1 / 30, false); }
  const now = on(F, L); assert.ok(Math.max(...now) > z + 7, "switched on ahead"); assert.ok(Math.min(...now) > z - 4, "switched off behind: " + now);
  // back again: now the other way is ahead
  for (let t = 6; t < 9; t += 1 / 30) { z -= 2.9 / 30; g.officeFollow(F, L, me(z, -2.9), null, t, 1 / 30, false); }
  assert.ok(Math.min(...on(F, L)) < z - 5 && Math.max(...on(F, L)) < z + 4);
});

test("follow: standing still changes nothing, and turning on the spot does not either", () => {
  const L = hall(), F = g.officeFollow({}, L, me(0), null, 0, 1 / 30, false); let z = 0; for (let t = 0; t < 4; t += 1 / 30) { z += 2.9 / 30; g.officeFollow(F, L, me(z, 2.9), null, t, 1 / 30, false); }
  for (let t = 4; t < 6; t += 1 / 30) g.officeFollow(F, L, me(z), null, t, 1 / 30, false);
  const was = Array.from(F.v).join();
  for (let t = 6; t < 20; t += 1 / 30) { g.officeFollow(F, L, me(z, 0, t * 3), null, t, 1 / 30, false); assert.equal(F.flipped.length, 0); assert.ok(!F.moved); }
  assert.equal(Array.from(F.v).join(), was);
});

test("follow: no panel goes on and off more than 3 times in a second, however one turns or paces", () => {
  const L = hall();
  for (const move of [(t) => me(0, Math.sin(t * 40) > 0 ? 3 : -3), (t) => me(9 + Math.sin(t * 9) * 1.5, Math.cos(t * 9) * 13), (t, i) => me(0, i % 2 ? 3 : -3)]) {
    const F = g.officeFollow({}, L, me(0), null, 0, 1 / 60, false), flips = L.map(() => []);
    for (let i = 1; i < 60 * 8; i++) { const t = i / 60; g.officeFollow(F, L, move(t, i), null, t, 1 / 60, false); for (const k of F.flipped) flips[k].push(t); }
    assert.ok(flips.some((f) => f.length > 2), "the test does reach the edges");
    for (const f of flips) for (let i = 1; i < f.length; i++) assert.ok(f[i] - f[i - 1] >= g.OFF_LAMP.hold - 1e-9);   // so at most two changes in a second: one flash
  }
});

test("follow: soft on and off; with reduced motion slower still; somebody at work keeps a panel", () => {
  const L = hall(), run = (calm) => { const F = g.officeFollow({}, L, me(0), null, 0, 1 / 30, calm); let top = 0, z = 0; for (let t = 1 / 30; t < 4; t += 1 / 30) { const was = Array.from(F.v); z += 2.9 / 30; g.officeFollow(F, L, me(z, 2.9), null, t, 1 / 30, calm); F.v.forEach((v, i) => { top = Math.max(top, Math.abs(v - was[i])); assert.ok(v >= 0 && v <= 1); }); } return top; };
  assert.ok(run(false) < .25, "no hard switch"); assert.ok(run(true) < .02, "slowly");
  const F = g.officeFollow({}, L, me(20), (i) => i === 0, 0, 1 / 30, false); assert.equal(F.v[0], 1);
});

test("follow: the picture for the graphics card is dark behind and bright ahead, and rooms stay lit", () => {
  const L = hall(), F = g.officeFollow({}, L, me(0), null, 0, 1 / 30, false), { N, C } = g.FOLLOW, d = new Uint8Array(N * N * 4), x0 = -N * C / 2, z0 = -N * C / 2;
  g.officeFollowMap(L, F.v, x0, z0, d, new Float32Array(N * N), new Float32Array(N * N)); const at = (x, z) => d[(Math.floor((z - z0) / C) * N + Math.floor((x - x0) / C)) * 4] / 255;
  assert.ok(at(0, 5) > .9 && at(0, -12) < .1, `${at(0, 5)} ahead, ${at(0, -12)} behind`); assert.equal(at(4, 0), 1); assert.equal(d[0], 0, "beyond the picture it is as behind");
  L.forEach((q, i) => assert.equal(d[i * 4 + 1], Math.floor(255 * F.v[i]), "each panel's own switch"));
});

test("follow: from above nothing follows", () => { g.OFF.walk = null; g.OFF.follow = { old: true }; assert.equal(g.officeLights({ lamps: [] }, [], 0, .03, false), null); assert.equal(g.OFF.follow, null); });

test("follow: the panels and their trays carry their number, nothing else that shines does", () => {
  const P = g.officePlan([{ id: "a", repo: "r", k: 0, n: 0, desks: 2, more: {} }]), m = g.shaper(); g.officeShell(m, P); const n = new Set();
  for (let i = 0; i < m.n; i++) { const o = i * g.OV; if (m.d[o + 9] === 9 && m.d[o + 11] > 0) n.add(m.d[o + 11] - 1); }
  assert.equal(n.size, P.lamps.length); assert.ok(Math.max(...n) < P.lamps.length && P.lamps.length < g.FOLLOW.N * g.FOLLOW.N);
});

test("buzz: louder under a burning panel, quieter in the dark and where people work", () => {
  const L = hall(), v = L.map(() => 1), dark = L.map(() => 0), at = (z, vs, busy = 0) => g.officeBuzz(L, vs, 0, z, false, busy), under = at(-49.3 + 3.4 * 14, v), between = at(-49.3 + 3.4 * 14.5, v);
  assert.ok(under > between + .1 && under > at(-49.3 + 3.4 * 14, dark) + .4 && under <= 1); assert.ok(at(-49.3 + 3.4 * 14, v, 3) < under * .8); assert.ok(at(0, dark) > .1, "never quite gone");
});

test("buzz: silent before the first tap, not on foot and with sound off", () => {
  const E = load(), S = E.get("SOUND"), made = [], param = (v = 0) => ({ value: v, setTargetAtTime(x) { this.value = x; }, cancelScheduledValues() {}, setValueAtTime(x) { this.value = x; }, linearRampToValueAtTime(x) { this.value = x; } });
  const node = (kind) => { const n = { kind, to: [], connect(o) { n.to.push(o); return o; }, disconnect() {}, start() {}, stop() {}, setPeriodicWave() {} }; for (const k of ["gain", "frequency", "Q", "pan", "playbackRate", "threshold", "knee", "ratio", "attack", "release"]) n[k] = param(1); made.push(n); return n; };
  const card = { currentTime: 0, sampleRate: 8000, state: "running", destination: node("end"), createPeriodicWave: () => ({}), createBuffer: (c, n) => { const d = Array.from({ length: c }, () => new Float32Array(n)); return { length: n, getChannelData: (i) => d[i] }; } };
  for (const k of ["Gain", "DynamicsCompressor", "Convolver", "BiquadFilter", "BufferSource", "Oscillator", "StereoPanner"]) card["create" + k] = () => node(k);
  S.mains(1); assert.equal(made.length, 1, "nothing before the first tap");
  assert.ok(S.wake(card)); let n = made.length; S.mains(0); assert.equal(made.length, n, "nothing to build for silence");
  S.mains(1); const osc = made.slice(n).filter((x) => x.kind === "Oscillator"), amp = made.slice(n).filter((x) => x.kind === "Gain")[1]; assert.ok(osc.length >= 4 && osc[0].frequency.value === 100);
  assert.ok(amp.gain.value > .005 && amp.gain.value < .03, "quiet: " + amp.gain.value); const loud = amp.gain.value; S.mains(.3); assert.ok(amp.gain.value < loud); S.mains(0); assert.equal(amp.gain.value, 0, "off when not on foot");
  S.on = false; n = made.length; S.mains(1); assert.equal(made.length, n); assert.equal(amp.gain.value, 0, "sound off");
  const t = S.sample("tick", 0, 24000), u = S.sample("tick", 1, 24000); assert.ok(t.length < 24000 * .1 && S.loud("tick") < .06); assert.notEqual(t.join(), u.join());
});

test("follow: in a built office only the hallways' panels ever go off, never a room's or the lobby's", () => {
  const P = g.officePlan([{ id: "s", repo: "shop", k: 0, n: 0, desks: 2, more: {} }]), L = g.officeLamps(P), ways = P.halls.filter((q) => q.way);
  assert.ok(L.some(g.lampFollows), "the hallways' panels follow"); for (const q of L.filter(g.lampFollows)) assert.ok(ways.some((h) => h.floor.join() === q.b.join()), "a panel that follows hangs in a hallway");
  const F = g.officeFollow({}, L, me(500), null, 0, 1 / 30, false); L.forEach((q, i) => { if (!g.lampFollows(q)) assert.equal(F.on[i], 1); });
});
