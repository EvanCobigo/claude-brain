// The user's own room upstairs (the OFFICE block of viewer.html): it invites to walk about, every parcel has a place on its shelves, and nothing in it lies in the same plane.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const D = load(), g = D.get("({ OFFICE, OROOM, OFF, OTERM, YOU_UNITS, YOU_LEVELS, youLevel, youShelf, officePlan, officeHits, officeWalkStep, whereIs, furnish, stir, shaper })"), V = 12, SOFT = 2, STEP = .1, SIGN = () => [0, 0, 1, 1];
const PLACES = {   // where one stands to look at a thing: a, b, and what it is
  desk: [3.3, 6.45], "the desk's chair side": [2.5, 8.75], window: [.6, 10.1], "window, far side": [-3.2, 10.1], sofa: [-3.1, 3.4], table: [2.6, 3.5], "shelf on the left": [6.7, 7.2], "shelf on the right": [-6.7, 7.2], telescope: [-1.75, 8.85], coffee: [6.5, 2.15], bookcase: [-6.7, 2.4], model: [-3.5, 7.15], "the model's other side": [-3.5, 8.75], "the coats": [1.75, 1.05] };
// the room as the page builds it for so many parcels, with what a visitor can't pass
const room = (n = 12) => { const P = g.officePlan([{ id: "s", repo: "shop", k: 0, n: 0, desks: 0, more: {} }]), r = P.you, blocks = []; g.OFF.rooms.clear(); g.furnish(g.shaper(), "you", r.f, { n, live: true }, { sign: SIGN, block: (a, b, c, d) => { const p = r.f.at(a, b), s = r.f.at(c, d); blocks.push([Math.min(p[0], s[0]), Math.min(p[1], s[1]), Math.max(p[0], s[0]), Math.max(p[1], s[1])]); } }); g.OFF.rooms.set(r.key, { blocks }); return { P, r, free: (a, b, w) => { const [x, z] = r.f.at(a, b); return !g.officeHits(P, x, z, true, w); } }; };
// everywhere somebody as wide as 2w gets to from the lift's door, on a grid of 10 cm
const flood = ({ r, free }, w) => { const na = Math.round(r.A / STEP), nb = Math.round(r.B / STEP), at = (i, j) => [(i + .5) * STEP - r.A / 2, (j + .5) * STEP], seen = new Uint8Array(na * nb), q = [[na >> 1, 9]]; assert.ok(free(...at(...q[0]), w), "one can step out of the lift"); seen[9 * na + (na >> 1)] = 1; let n = 0;
  while (q.length) { const [i, j] = q.pop(); n++; for (const [u, v] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) if (u >= 0 && v >= 0 && u < na && v < nb && !seen[v * na + u] && free(...at(u, v), w)) { seen[v * na + u] = 1; q.push([u, v]); } } return { share: n / (na * nb), has: (a, b, e = .06) => { for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) if (seen[j * na + i] && Math.hypot(at(i, j)[0] - a, at(i, j)[1] - b) <= e) return true; return false; } }; };

test("you: a wide room in which one gets nearly everywhere, whether few or many parcels lie there", () => {
  assert.ok(g.OROOM.you.A >= 14 && g.OROOM.you.B >= 10); for (const [n, most] of [[0, .65], [1200, .63]]) { const R = room(n), F = flood(R, .23), W = flood(R, .45); assert.ok(F.share > most, `${(F.share * 100).toFixed(0)} % of the floor`); assert.ok(W.share > .5, `${(W.share * 100).toFixed(0)} % on ways 90 cm wide`);
    for (const [what, [a, b]] of Object.entries(PLACES)) { assert.ok(F.has(a, b, .1), "one gets to: " + what); assert.ok(W.has(a, b, .4), "a way 90 cm wide leads to: " + what); } }
});
test("you: right round the desk and the model, on ways 1.6 m wide", () => {
  const R = room(), S = g.OROOM.you.desk, W = flood(R, .8); for (const [a, b] of [[(S.a0 + S.a1) / 2, S.b0 - .95], [S.a0 - .95, S.b0], [S.a1 + 1.1, S.b0], [(S.a0 + S.a1) / 2, 9.5], [-3.5, 9.4], [-5.2, 7.9], [-2, 7.9]]) assert.ok(W.has(a, b, .3), `${a} ${b}`);
});
test("you: no wall stands where none is seen: beside the lift's door one steps to either side at once", () => {
  const { free } = room(); for (let b = .6; b < 9.9; b += .1) for (let a = -.9; a <= .9; a += .1) assert.ok(free(a, b, .23), `${a.toFixed(1)} ${b.toFixed(1)}`); for (const s of [-1, 1]) assert.ok(!free(s * .5, .02, .23), "but nobody walks through the doorposts");
});
test("you: the lift does not lead along one line to the desk: several ways part at once", () => {
  const { free } = room(); for (const [a, b] of [[0, 9.8], [2.4, 5.6], [-2.4, 4.4], [2.6, 1.3], [-2.6, 1.3]]) for (let t = 0; t <= 1; t += .02) assert.ok(free(a * t, 1 + (b - 1) * t, .3), `straight from the lift to ${a} ${b}`);
});
test("you: on foot, by the keys, from the lift to the window, to the desk and back to the lift", () => {
  const { P, r } = room(), k = g.OFF.walk = { x: 0, z: 0, up: true, y: g.OFFICE.up, yaw: 0, pitch: 0, vx: 0, vz: 0, turn: 0, gone: 0, bob: 0 }; [k.x, k.z] = r.f.at(0, 1); g.OFF.keys.clear(); g.OFF.keys.add("w"); let t = 100;
  for (const [a, b] of [[0, 9.8], [1, 9.2], [2.5, 8.9], [6, 9.2], [5.9, 5.6], [6.4, 2.6], [2.3, 2], [0, 5.8], [-2, 6.4], [-5.8, 6.7], [-5.4, 9.2], [-2.5, 8.7], [-1.4, 3], [0, 1]]) { const [x, z] = r.f.at(a, b); let i = 0; for (; i < 600 && Math.hypot(k.x - x, k.z - z) > .25; i++) { k.yaw = Math.atan2(x - k.x, z - k.z); g.officeWalkStep(P, 1 / 30, t += 1 / 30); assert.ok(!g.officeHits(P, k.x, k.z, true, .2)); } assert.ok(i < 600, `gets to ${a} ${b}`); }
  g.OFF.keys.clear(); g.OFF.walk = null; g.OFF.rooms.clear();
});
test("you: the places of the room are free and lie in it, the seat is on its chair, screen and parcel on the desk", () => {
  const { free } = room(1200), o = g.OROOM.you, d = o.desk; for (const s of o.spots) { assert.ok(Math.abs(s.a) < o.A / 2 - .3 && s.b > .3 && s.b < o.B - .3); if (s.sit) assert.equal([s.a, s.b, s.face].join(), o.chair.join()); else assert.ok(free(s.a, s.b, .2), `${s.a} ${s.b}`); let p = [0, .6]; for (const q of [...(s.via || []), ...(s.sit ? [] : [[s.a, s.b]])]) { for (let t = 0; t <= 1; t += .02) assert.ok(free(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, .15), `the way to ${s.a} ${s.b}`); p = q; } }
  for (const [a, b] of [[g.OTERM.you[0], g.OTERM.you[2]], [o.drop[0], o.drop[2]]]) assert.ok(a > d.a0 && a < d.a1 && b > d.b0 && b < d.b1);
});
test("you: every parcel has a place of its own on a board, however many there are", () => {
  const most = g.YOU_LEVELS[g.YOU_LEVELS.length - 1].cap; assert.ok(most > 3000); for (const n of [1, 5, 60, ...g.YOU_LEVELS.map((l) => l.cap)]) {
    const L = g.youLevel(n), seen = new Set(), all = Array.from({ length: n }, (_, i) => g.youShelf(i, n)); all.forEach(([a, y, b, s, yaw], i) => { const key = [a, y, b].map((v) => v.toFixed(3)).join(); assert.ok(!seen.has(key), `${i} of ${n}`); seen.add(key); assert.equal(s, L.s); assert.ok(Math.abs((y - .1) / L.dy - Math.round((y - .1) / L.dy)) < 1e-6 && y < 2.1, "on a board");
      const u = g.YOU_UNITS.findIndex((U) => U[2] === yaw && Math.abs((a - U[0]) * Math.cos(yaw) - (b - U[1]) * Math.sin(yaw)) < U[3] / 2 - .15 * s && Math.abs((a - U[0]) * Math.sin(yaw) + (b - U[1]) * Math.cos(yaw) - .19) < 1e-6); assert.ok(u >= 0 && u < L.u, "in one of the shelves that stand there"); });
    // no two of one board run into each other
    const by = new Map(); for (const [a, y, b, s, yaw] of all) { const k = y.toFixed(3) + "|" + yaw; if (!by.has(k)) by.set(k, []); by.get(k).push([Math.abs(yaw) > 1 ? b : a, s]); } for (const l of by.values()) { l.sort((p, q) => p[0] - q[0]); for (let i = 1; i < l.length; i++) assert.ok(l[i][0] - l[i - 1][0] > .34 * l[i][1], "side by side"); } }
  const y0 = g.youShelf(0, 40)[1]; assert.ok(Math.abs(y0 - .95) < .2, "the boards at the height of the hands first");
});
test("you: the shelves stand clear of the wall, so that a skirting has room behind them, and inside the room", () => {
  const { A, B } = g.OROOM.you; for (const [a, b, yaw, w] of g.YOU_UNITS) { const side = Math.abs(yaw) > 1; assert.ok((side ? A / 2 - Math.abs(a) : b) >= .035 - 1e-9); assert.ok(side ? b - w / 2 > .3 && b + w / 2 < B - .3 : Math.abs(a) - w / 2 > 1.5 && Math.abs(a) + w / 2 < A / 2); }
  const m = g.shaper(); g.furnish(m, "you", (p) => p, { n: 1200, live: true }, { block() {}, sign: SIGN }); for (let i = 0; i < m.n * V; i += V) { const [a, y, b, k] = [m.d[i], m.d[i + 1], m.d[i + 2], m.d[i + 9]]; if (k === SOFT || y > .2) continue; assert.ok(Math.abs(a) < A / 2 - .024 && b > .02 && b < B - .024, `${a} ${y} ${b}`); }
});
test("you: nothing lies in the same plane, with few parcels and many, on foot and from above, and it stays light enough for a phone", () => {
  for (const n of [0, 60, 170, 1200]) { const m = g.shaper(), f = (p) => p, info = { n, live: true }; g.furnish(m, "you", f, info, { block() {}, sign: SIGN }); g.stir(m, "you", f, info, 5, false); assert.ok(m.n / 3 < 13000, `${m.n / 3} triangles`);
    const on = fights({ d: m.d, n: m.n }, { skip: (k) => k === SOFT }); assert.equal(on.length, 0, "on foot: " + JSON.stringify(on[0])); const up = fights({ d: m.d, n: m.n }, { skip: (k) => k === SOFT || (k >= 7 && k <= 9) || k === 11 }); assert.equal(up.length, 0, "from above: " + JSON.stringify(up[0]));
    // what is higher than a wall seen from above and hangs on it must be gone with it: nothing of kind 5, which knows only the ground floor
    for (let i = 0; i < m.n * V; i += V) assert.notEqual(m.d[i + 9], 5); }
});
