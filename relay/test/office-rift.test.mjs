// Fissures: extremely rarely a wall opens, somebody walks out of the dark, and it closes without a trace. Everybody else still comes by lift.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ RIFT, RIFT_KEY, RIFT_TALL, RIFT_N, riftLot, riftFree, riftPlaces, riftDim, riftEdges, riftDraw, riftOpen, officeRift, OFF, OFFICE, SOUND, shaper, OV, frameAt, whereIs, inBox, officePlan, officeWalls, officeShell, officeWorld, officeStep, officeMove, officeState, officeDesks, officeMore })"), T0 = Date.now() / 1000 - 200;
const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), sub = (id, ts) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore" });
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], plan = (n, desks = 2) => { const P = g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + (i >> 2), k: i & 3, n: i, desks, more: {} }))); P.walls = g.officeWalls(P); g.officeShell(g.shaper(), P); return P; };

function play(evs, secs, { calm = false, see = () => {}, me = null, before = () => {} } = {}) {
  const W = g.officeWorld(), was = new Map(); let P = null, sig = ""; before(W);
  for (let i = 0; i * .05 < secs; i++) {
    const t = T0 + 4 + i * .05, now = 100 + i * .05, s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.filter((e) => e.ts <= t); s.state = D.api.build(s); s.last = Math.max(s.state.last || 0, Date.now() / 1000 - 5);
    const d = g.officeState(s, t), desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length), q = desks.n + JSON.stringify(more); if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); g.officeShell(g.shaper(), P); }
    g.officeStep(W, P, [{ d, desks }], t, now, .05, calm, me); see(W, P, now, t - T0);
    if (!calm) for (const [k, p] of W.men) { const o = was.get(k); if (o) assert.ok(Math.hypot(p.x - o[0], p.z - o[1]) < .25, k + " jumps"); was.set(k, [p.x, p.z]); }
  }
  return { W, P };
}

test("rift: one named chance, about one arrival in two hundred, and always the same for the same person", () => {
  assert.equal(g.RIFT, 1 / 200); let n = 0; const N = 60000; for (let i = 0; i < N; i++) n += g.riftLot("session|agent" + i); assert.ok(n > N / 200 * .8 && n < N / 200 * 1.2, `${n} of ${N}`); assert.equal(g.riftLot("x|y"), g.riftLot("x|y"));
});
test("rift: every building has whole walls that can open, with free floor before them and nothing behind", () => {
  for (const n of [1, 2, 3, 4, 7, 12]) for (const desks of [0, 9]) {
    const P = plan(n, desks), l = g.riftPlaces(P); assert.ok(l.length >= 4, `${n}: ${l.length}`); for (const S of P.suites) assert.ok(l.some((q) => q.sid === S.id), "one in every office");
    for (const { f } of l) { const at = (a, b) => f.at(a, b); for (const a of [-.7, 0, .7]) { assert.ok(P.walls.some((w) => g.inBox(w.b, ...at(a, .05)) && w.lo === 0 && w.hi === g.OFFICE.high)); for (const b of [.3, .8, 1.25]) assert.equal(Object.keys(g.whereIs(P, ...at(a, b))).length, 0, "nothing behind it"); } for (const b of [.6, 1]) { const w = g.whereIs(P, ...at(0, -b)); assert.ok(w.hall || w.suite && !w.room); assert.ok(!P.house.blocks.some((q) => g.inBox(q, ...at(0, -b), .2))); } }
  }
});
test("rift: whoever comes through it steps out of the open gap onto the floor, goes to his own place, and the wall is whole again", () => {
  let open = 0, came = null, seen = 0, sounds = [], out = false; const { W, P } = play([...start, sub("g1", T0 + 8)], 60, { before: (W) => { W.riftNext = true; }, see: (W, P, now) => {
    sounds.push(...W.sounds.map((s) => s[0]).filter((s) => /rift|heal|ding/.test(s))); const p = W.men.get("a|g1"), R = W.rift; if (!R) { if (p) { assert.ok(seen, "it came through the gap"); out = true; } return; } seen++; const d = W.lifts.get(g.RIFT_KEY).d0; open = Math.max(open, d); if (!p) return; came ??= p.inn; const [a, b] = R.f.back(p.x, p.z);
    if (b > -.2 && b < .3) assert.ok(d > .8, "in the hole while it is shut"); if (d < .25 && p.ride) assert.ok(p.hid, "nobody sees him before it opens"); if (b > .3) assert.ok(Math.abs(a) < .3); assert.ok(W.stir); } });
  assert.equal(came, g.RIFT_KEY); assert.equal(open, 1); assert.ok(out); assert.deepEqual(sounds, ["rift", "heal"], "and no lift rang"); assert.equal(W.rift, null); assert.ok(!W.lifts.has(g.RIFT_KEY)); assert.equal(W.riftNext, false); const p = W.men.get("a|g1"); assert.equal(g.whereIs(P, p.x, p.z).room.key, "a|desk0"); assert.ok(p.there && !p.hid); assert.match(p.inn, /^elevator$/);
});
test("rift: only one at a time; the others come by lift", () => {
  const inns = new Map(); let two = 0; play([...start, sub("g1", T0 + 8), sub("g2", T0 + 8), sub("g3", T0 + 8.1)], 40, { before: (W) => { W.riftNext = true; }, see: (W) => { for (const p of W.men.values()) if (p.role === "sub" && !inns.has(p.id)) inns.set(p.id, p.inn); const l = [...W.men.values()].filter((p) => p.inn === g.RIFT_KEY); two = Math.max(two, l.length); } });
  assert.equal(two, 1); assert.equal([...inns.values()].filter((v) => v === g.RIFT_KEY).length, 1); assert.equal(inns.size, 3);
});
test("rift: with the visitor near a wall that can open, it is that one, and never the one he stands at", () => {
  let f = null; const P0 = plan(1, 2), l = g.riftPlaces(P0).filter((q) => !q.sid && !q.site), [x, z] = l[0].f.at(0, -2.4), me = { x, z, up: false, vx: 0, vz: 0, yaw: 0 }; play([...start, sub("g1", T0 + 8)], 8, { me, before: (W) => { W.riftNext = true; }, see: (W) => { if (W.rift) f = W.rift.f; } }); assert.ok(f); const d = Math.hypot(f.at(0, -.7)[0] - x, f.at(0, -.7)[1] - z); assert.ok(d < 4 && d >= 1.3, "" + d);
});
test("rift: with reduced motion there is none, and the lights never flicker", () => {
  play([...start, sub("g1", T0 + 8)], 15, { calm: true, before: (W) => { W.riftNext = true; }, see: (W) => { assert.equal(W.rift, null); } }); for (let e = 0; e < 6; e += .01) assert.equal(g.riftDim({ t0: 0 }, e, true), 0);
});
test("rift: the lights flicker well under three times a second, and are as before when it is over", () => {
  const at = []; let was = 0; for (let e = 0; e < 8; e += .002) { const v = g.riftDim({ t0: 0 }, e, false); assert.ok(v >= 0 && v < .9); if (v > .1 && was <= .1) at.push(e); was = v; } assert.equal(at.length, 3); at.forEach((e, i) => { if (i) assert.ok(e - at[i - 1] >= 1, "two within a second"); }); assert.ok(at[0] >= .6); assert.equal(g.riftDim({ t0: 0 }, 3.6, false), 0); assert.equal(g.riftDim(null, 1, false), 0);
});
test("rift: the gap is a crack first, wide enough for a person when it is open, and nothing at all when it is shut", () => {
  for (const seed of [1, 50, 700]) { let was = 0; for (let d = 0; d <= 1.0001; d += .02) { const l = g.riftEdges(Math.min(1, d), seed); assert.equal(l.length, g.RIFT_N); const w = Math.max(...l.map(([a, b]) => b - a)); if (!d) assert.equal(w, 0); assert.ok(w >= was - 1e-9 && w < 1.4); was = w; assert.ok(l.every(([a, b]) => a > -.85 && b < .85)); } g.riftEdges(1, seed).forEach(([a, b], i) => { if (i * g.RIFT_TALL / (g.RIFT_N - 1) < 1.7) assert.ok(a < -.33 && b > .33, "too narrow"); }); }
});
test("rift: the dark behind it is drawn only while it is open, and lies in and behind the wall", () => {
  const P = plan(2), { f } = g.riftPlaces(P)[0], M = g.shaper(), R = { f, seed: 7 }; g.riftDraw(M, R, g.riftEdges(0, 7)); assert.equal(M.n, 0); g.riftDraw(M, R, g.riftEdges(1, 7)); assert.ok(M.n > 100 && M.n < 600); for (let i = 0; i < M.n; i++) { const o = i * g.OV, [, b] = f.back(M.d[o], M.d[o + 2]); assert.ok(b > -.001 && b < 1.5); }
});
test("rift: a stretch of the hallway that moves takes the gap and who is in it along; where the wall is gone, it ends", () => {
  const W = g.officeWorld(), P = plan(1), f = g.riftPlaces(P)[0].f; W.men.set("a|x", { key: "a|x", inn: g.RIFT_KEY, x: f.at(0, .7)[0], z: f.at(0, .7)[1], fig: {} }); g.riftOpen(W, P, f, "a|x", 5); g.officeMove(W, () => [2, 0, 0]); assert.ok(Math.abs(W.rift.f.x - f.x - 2) < 1e-9); assert.ok(Math.abs(W.men.get("a|x").x - f.at(0, .7)[0] - 2) < 1e-9);
  assert.ok(!g.riftFree(P, g.frameAt(P.house.b[2] / 2, 0, P.core[3], 0)), "in the middle of the lobby is no wall");
});
test("rift: it can be asked for, for testing; and its sounds are quiet", () => {
  g.officeRift(); assert.equal(g.OFF.world.riftNext, true); g.officeRift(true); assert.equal(g.OFF.world.riftNow, true); for (const k of ["rift", "heal"]) { assert.ok(g.SOUND.loud(k) <= .25); const s = g.SOUND.sample(k, 0, 8000); assert.ok(s.every(Number.isFinite) && Math.max(...s) > .1); }
  const W = g.officeWorld(); W.riftNow = true; g.OFF.walk = null; const { W: V } = play(start, 7, { before: (W) => { W.riftNow = true; } }); assert.equal(V.rift, null, "opened, and closed again"); assert.equal(V.men.size >= 1, true);
});
