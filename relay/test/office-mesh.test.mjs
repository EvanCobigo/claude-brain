// No two faces of the office may lie in one plane and look the same way: that is what flickers (z-fighting). The whole building is made here as the page makes it, and every triangle compared with its neighbours (mesh.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const D = load(), g = D.get("({ OFFICE, OROOM, officePlan, officeShell, officeSigns, officeLift, officeWorld, furnish, stir, shaper, OFF, SIGNS })"), V = 12, SOFT = 2;
const plan = (n, desks, deep) => g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, wing: "r" + i % 3, k: Math.floor(i / 3), n: i, desks: i ? i % 4 : desks, more: deep ? Object.fromEntries(Object.entries(g.OFFICE.grow).map(([k, q], j) => [k, Math.min(q[2], (i + j) % 6) * g.OFFICE.step])) : {} })));
const none = (m, what, skip) => { const f = fights({ d: m.d, n: m.n }, { skip }); assert.equal(f.length, 0, `${what}: ${f.length} overlaps, the first ${JSON.stringify(f[0])}`); };
const add = (a, b) => { const m = { n: a.n + b.n, d: new Float32Array((a.n + b.n) * V) }; m.d.set(a.d.slice(0, a.n * V)); m.d.set(b.d.slice(0, b.n * V), a.n * V); return m; };
// as it is seen from above: walls cut at 1 m, no ceilings, signs or headers, the room upstairs let down beside the hall (what the shader does)
const above = (m) => { const c = { n: m.n, d: Float32Array.from(m.d.slice(0, m.n * V)) }, up = g.OFFICE.up; for (let i = 0; i < c.n * V; i += V) { const k = c.d[i + 9], hi = c.d[i + 1] > up - .05; if (k === 4 || k === 5) c.d[i + 1] = c.d[i + 11] + Math.min(c.d[i + 1] - c.d[i + 11], 1); if (hi) c.d[i + 1] -= up; } return c; }, gone = (k) => k === SOFT || (k >= 7 && k <= 9) || k === 11;

test("mesh: the detector finds what overlaps, and only that", () => {
  const q = (m, x, y, z, s = 1) => m.quad([x, y, z + s], [x + s, y, z + s], [x + s, y, z], [x, y, z], [1, 1, 1], 0, [0, 1, 0]), of = (f) => { const m = g.shaper(); f(m); return fights({ d: m.d, n: m.n }).length; };
  assert.ok(of((m) => { q(m, 0, 0, 0); q(m, .5, 0, .5); }) > 0, "one in the other"); assert.ok(of((m) => { q(m, 0, 0, 0); q(m, 0, .0003, 0); }) > 0, "almost in one plane"); assert.equal(of((m) => { q(m, 0, 0, 0); q(m, 1, 0, 0); }), 0, "side by side"); assert.equal(of((m) => { q(m, 0, 0, 0); q(m, 0, .01, 0); }), 0, "one above the other"); assert.ok(of((m) => { m.box(0, 0, 0, 1, 1, 1, [1, 1, 1]); m.box(.5, 0, 0, 1.5, 1, 1, [1, 1, 1]); }) > 0, "two boxes run into each other");
});
for (const [n, desks, deep] of [[1, 0], [1, 12, true], [2, 3], [9, 5, true]]) test(`mesh: nothing lies in the same place in a building of ${n} with ${desks} subagents, with its signs and its lift, on foot and from above`, () => {
  const P = plan(n, desks, deep), m = g.shaper(); g.officeShell(m, P); assert.ok(m.n > 1000); const signs = g.shaper(), by = new Map(P.suites.map((s, i) => [s.id, { id: s.id, no: i, project: "shop", start: 1.7e9, goal: "look at the building", mode: "work" }])); g.officeSigns(signs, P, { by, desks: new Map() }); none(add(m, signs), "on foot", (k) => k === SOFT); none(above(add(m, signs)), "from above", gone);
  for (const foot of [1, 0]) for (const [y, d0, d1] of [[0, 0, 0], [0, 1, 0], [.4, 0, 0], [1, 0, 1], [1, 0, .5]]) { const W = g.officeWorld(), l = g.shaper(); Object.assign(W.lift, { y, d0, d1 }); g.OFF.cut = foot; g.officeLift(l, P, W, 0, 0, new Map(), 0); const all = add(m, l); none(foot ? all : above(all), `lift ${y} ${d0} ${d1}, ${foot ? "on foot" : "from above"}`, foot ? (k) => k === SOFT : gone); }
});
test("mesh: nothing lies in the same place in any room, at every size and while it is used", () => {
  for (const id of Object.keys(g.OROOM)) for (const steps of g.OFFICE.grow[id] ? Array.from({ length: g.OFFICE.grow[id][2] + 1 }, (_, i) => i) : [0]) for (const [files, busy, at] of [[0, 0, 0], [60, 1, 3.5]]) {
    const m = g.shaper(), f = (p) => p, info = { more: steps * g.OFFICE.step, files, edited: files / 6 | 0, searches: files, tests: Array.from({ length: files / 3 | 0 }, (_, i) => ({ ok: i % 3 > 0 })), commits: files / 5 | 0, calls: files / 4 | 0, busy, at, seed: 4, live: !!busy, n: files, own: { files: files / 8 | 0, edited: 2 }, sit: new Set(busy ? [0] : []) };
    g.furnish(m, id, f, info, { block() {}, sign: () => [0, 0, 1, 1] }); g.stir(m, id, f, info, 5, false); assert.ok(m.n > 100, id); none(m, `${id} +${info.more.toFixed(1)} m`, (k) => k === SOFT);
  }
});
