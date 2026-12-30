// The halls that go too far: scenery that stays out of the way of every real room, holds whoever walks in, has no end and a short way out. And what hangs on the walls for the mood.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const D = load(), g = D.get("({ OFFICE, FAR, OFF, OROOM, SIGNS, officePlan, officeWalls, officeShell, officeFar, officeSigns, officeHits, officeEndless, officeShift, officeWalkStep, officePlace, officeWorld, officeLamps, spotOf, wayTo, whereIs, shaper, inBox, cuts, MOTTOES, officeMottoes })"), V = 12;
const plan = (n, repos = 3, desks = 2) => g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + i % repos, k: Math.floor(i / repos), n: i, desks: i ? i % 5 : desks, more: i % 2 ? { library: 1.6, breakroom: 7.8, archive: 1.6 } : {} })));
const gap = (a, b) => Math.max(Math.max(a[0], b[0]) - Math.min(a[2], b[2]), Math.max(a[1], b[1]) - Math.min(a[3], b[3]));
const corners = (m) => Array.from({ length: m.n }, (_, i) => [...m.d.slice(i * V, i * V + V)]);

test("halls: a few of them, clear of every office, of the tower and of each other", () => {
  for (const [n, repos, keys] of [[1, 1, 3], [2, 2, 4], [9, 3, 5], [12, 5, 5], [30, 6, 5]]) for (const desks of [0, 30]) {
    const P = plan(n, repos, desks); assert.equal(P.far.length, keys, "few, however large the building is"); assert.equal(new Set(P.far.map((q) => q.key)).size, keys);
    P.far.forEach((q, i) => { for (const S of P.suites) assert.ok(gap(q.b, S.box) >= g.OFFICE.wall - 1e-6, `${q.key} and ${S.id}: ${gap(q.b, S.box)}`); assert.ok(gap(q.b, P.core) > .2); for (const h of P.halls) assert.ok(gap(q.b, h.b) > .05, q.key + " begins behind a wall"); P.far.slice(i + 1).forEach((o) => assert.ok(gap(q.b, o.b) > .2, q.key + " " + o.key)); }); }
});
test("halls: nothing real leads into one: no room, no lamp of the building, no sign, and no way of the staff", () => {
  const P = plan(9), all = [...P.rooms.values()]; P.walls = g.officeWalls(P); for (const q of P.far) { assert.ok(!all.some((r) => r.id !== "you" && gap(q.b, r.box) < 0)); assert.ok(!P.halls.some((h) => h === q)); assert.ok(!g.officeLamps(P).some((l) => g.inBox(q.b, l.x, l.z))); }
  for (const S of P.suites) for (const r of S.rooms) g.OROOM[r.id].spots.forEach((_, i) => { for (const to of [{ lift: 0 }, { inn: 0 }]) { let way; try { way = g.wayTo(P, S, { r, i }, to); } catch { continue; } for (let j = 1; j < way.length; j++) for (const q of P.far) assert.ok(!g.cuts(q.b, way[j - 1], way[j]), `${r.key} walks through ${q.key}`); } });
  g.SIGNS.at.clear(); const m = g.officeSigns(g.shaper(), P, { by: new Map(P.suites.map((s, i) => [s.id, { no: i, project: "shop", start: 1.7e9, goal: "look" }])), desks: new Map() }), v = corners(m), inside = v.filter((c) => P.far.some((q) => g.inBox(q.b, c[0], c[2]))); assert.ok(inside.length > 0 && inside.every((c) => c[9] === 20 && Math.abs(c[1] - 1.57) < .06), "only the plates on their doors");
  assert.equal(new Set(inside.map((c) => [c[10], c[11]].join())).size, 4, "one picture for all of them: every door is the same"); assert.equal(g.officePlace(P, g.whereIs(P, ...P.far[0].f.at(0, 5)), new Map())[0], "NO OFFICES HERE");
});
test("halls: one can walk in and out, and the walls hold", () => {
  const P = plan(9); P.walls = g.officeWalls(P); g.officeShell(g.shaper(), P); g.officeFar(g.shaper(), P); const H = g.FAR.half;
  for (const q of P.far) { for (let b = -1.2; b < g.FAR.long - .3; b += .05) { const [x, z] = q.f.at(0, b); assert.ok(!g.officeHits(P, x, z, false), `${q.key}: stuck at ${b.toFixed(2)}`); }
    for (let b = .3; b < g.FAR.long; b += .5) for (const a of [H - .2, -H + .2, H + .05, -H - .05, H + .3, -H - .3]) assert.ok(g.officeHits(P, ...q.f.at(a, b), false), `${q.key}: through the wall at ${a}, ${b}`); assert.ok(g.officeHits(P, ...q.f.at(0, g.FAR.long - .1), false)); }
  for (const s of [1, -1]) assert.ok(!g.officeHits(P, s * 9, 3, false), "the lobby is as open as before");
});
test("halls: they have no end, and the way out never gets longer; who looks back is left alone", () => {
  const P = plan(9); P.walls = g.officeWalls(P); g.OFF.plan = P; g.OFF.world ||= g.officeWorld();
  for (const q of P.far) { const [x, z] = q.f.at(0, -1), k = g.OFF.walk = { x, z, y: 0, up: false, yaw: q.f.th, pitch: 0, vx: 0, vz: 0, turn: 0, gone: 0, bob: 0 }; g.OFF.keys.clear(); g.OFF.keys.add("w"); let most = 0, was = -1, back = 0; for (let i = 0; i < 1800; i++) { g.officeWalkStep(P, 1 / 30, i / 30); const b = q.f.back(k.x, k.z)[1]; most = Math.max(most, b); if (b < was - .5) { back++; assert.ok(Math.abs((was - b) - g.FAR.step) < .2, "by one door"); } was = b; } assert.ok(k.gone > 120, `${q.key}: ${k.gone.toFixed(0)} m`); assert.ok(most <= g.FAR.turn + .1 && back > 20);
    k.yaw += Math.PI; for (let i = 0; i < 300 && !g.whereIs(P, k.x, k.z).hall; i++) g.officeWalkStep(P, 1 / 30, 60 + i / 30); assert.ok(g.whereIs(P, k.x, k.z).hall, "out again in ten seconds"); }
  { const q = P.far[0], [x, z] = q.f.at(.2, 30.5), k = { x, z, yaw: q.f.th + Math.PI, up: false }; assert.equal(g.officeEndless(P, k), 0, "the lamps are in the picture: nothing jumps"); k.yaw = q.f.th; assert.equal(g.officeEndless(P, k), 9); const [a, b] = q.f.back(k.x, k.z); assert.ok(Math.abs(a - .2) < 1e-6 && Math.abs(b - 21.5) < 1e-6); } g.OFF.keys.clear(); g.OFF.walk = null;
});
test("halls: being set back does not show: every step is the same as the next, and no lamp burns there", () => {
  const P = plan(3), m = g.officeFar(g.shaper(), P), q = P.far[1], S = g.FAR.step, at = (n) => new Set(corners(m).filter((c) => c[9] === 19).map((c) => { const [a, b] = q.f.back(c[0], c[2]); return [a, b, c]; }).filter(([a, b]) => Math.abs(a) < g.FAR.half + .1 && b > n * S + .005 && b < (n + 1) * S - .005).map(([a, b, c]) => [a, b - n * S, c[1], c[6], c[7], c[8]].map((v) => (Math.round((v + .00037) * 300) + 0).toFixed()).join()));
  const a = at(6); assert.ok(a.size > 100); for (const n of [5, 7, 8, 9, 10]) assert.deepEqual([...at(n)].sort(), [...a].sort(), "step " + n); q.lamps.forEach((l, i) => assert.equal(l.k > 0, i < g.FAR.lamps.length)); assert.ok(g.FAR.lamps.length * S + S < g.FAR.turn - 2 * S);
  const lit = corners(m).filter((c) => c[9] === 19 && c[10] > 0); assert.ok(lit.length && lit.every((c) => c[11] < g.FAR.lamps.length * S)); for (const c of corners(m)) if (c[9] === 19) { const h = P.far.find((o) => Math.abs(o.f.back(c[0], c[2])[0]) < 1.05 && o.f.back(c[0], c[2])[1] > -.06); assert.ok(h && Math.abs(h.f.back(c[0], c[2])[1] - c[11]) < .001, "each corner knows how far in it is"); }
});
test("halls: nothing lies in one plane there, with the building and its signs; from above the wall is whole", () => {
  for (const n of [2, 9]) { const P = plan(n), m = g.shaper(); g.officeShell(m, P); const shut = corners(m).filter((c) => c[9] === 13), far = g.officeFar(g.shaper(), P); g.officeSigns(m, P, { by: new Map(), desks: new Map() }); const d = new Float32Array((m.n + far.n) * V); d.set(m.d.slice(0, m.n * V)); d.set(far.d.slice(0, far.n * V), m.n * V); const f = fights({ d, n: m.n + far.n }, { skip: (k) => k === 2 || k === 13 }); assert.equal(f.length, 0, `${f.length}, the first ${JSON.stringify(f[0])}`);
    for (const q of P.far) assert.ok(shut.some((c) => { const [a, b] = q.f.back(c[0], c[2]); return Math.abs(Math.abs(a) - g.FAR.door) < .01 && b < 0 && b > -.1; }), q.key + " is shut from above"); assert.ok(far.n / P.far.length < 12000, `${far.n} corners`); }
});
test("halls: when the building grows, a visitor in one of them goes with it", () => {
  const A = plan(2, 2), B = plan(9, 2), move = g.officeShift(A, B); for (const q of A.far) { const o = B.far.find((x) => x.key === q.key), [x, z] = q.f.at(.3, 12), [dx, dz] = move(x, z), [a, b] = o.f.back(x + dx, z + dz); assert.ok(Math.abs(a - .3) < 1e-6 && Math.abs(b - 12) < 1e-6, q.key); }
});
test("mottoes: a few frames hang free on their walls, each only once, gone from above, with nobody in the frame of the month and no figure anywhere", () => {
  for (const n of [1, 2, 30]) { const P = plan(n), a = g.shaper(); g.officeMottoes(a, P); const v = corners(a); assert.ok(v.every((c) => c[9] === 11 || c[9] === 20) && v.every((c) => c[1] > 1.1 && c[1] < 2.35)); assert.equal(v.filter((c) => c[9] === 20).length / 6, Math.min(2, P.sites.length) + 4); assert.ok(v.every((c) => P.halls.some((h) => g.inBox(h.b, c[0], c[2], .001))), "in the lobby and the hallway"); assert.equal(fights({ d: a.d, n: a.n }).length, 0);
    const doors = g.officeWalls(P).filter((w) => w.trim && w.lo > 1); assert.ok(v.every((c) => !doors.some((w) => g.inBox(w.b, c[0], c[2], .1))), "beside every doorway"); }
  const all = Object.values(g.MOTTOES).flat(2); assert.ok(all.every((l) => !/\d/.test(l)), "nothing that could be taken for a count"); assert.ok(g.MOTTOES.month.join(" ") === "EMPLOYEE OF THE MONTH");
});
