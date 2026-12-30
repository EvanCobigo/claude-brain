// The rooms beside the open floor and the context room: what stands in them has real depth, stays out of everybody's way, and what can be counted is what the events say.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";
import { NAMES, build, room } from "./library.mjs";

const D = load(), g = D.get(`({ ${NAMES} })`), V = 12, ROOMS = [...g.OFFICE.tasks, "context"], STEPS = [0, 1, 2, 3, 4], same = (p) => p;
const info = (n, more = 0, x = {}) => ({ more, files: n, edited: n / 3 | 0, searches: n, tests: Array.from({ length: n / 3 | 0 }, (_, i) => ({ ok: i % 4 > 0 })), commits: n / 5 | 0, calls: n / 4 | 0, busy: 0, at: 0, seed: 4, live: true, n, ...x });
const make = (id, inf) => { if (id === "library") { const n = inf.files, r = room(g, null, Math.min(3, Math.max(Math.round((inf.more || 0) / g.OFFICE.step), 0)), n); return build(g, r, n, inf); } const m = g.shaper(), uses = [], blocks = []; g.furnish(m, id, same, inf, { use: (kind, f, b, i) => uses.push({ kind, i, p: f([(b[0] + b[3]) / 2, b[1], (b[2] + b[5]) / 2]) }), block: (...b) => blocks.push(b), sign: () => [0, 0, 1, 1] }); return { m, uses, blocks }; };
const each = (m, see) => { for (let i = 0; i < m.n * V; i += V) see(m.d[i], m.d[i + 1], m.d[i + 2], m.d[i + 9]); }, SOFT = 2, gone = (k) => k === SOFT || (k >= 7 && k <= 9) || k === 11;

const moreOf = (id, k) => id === "breakroom" ? Math.min(k, 3) * g.REST.step : k * g.OFFICE.step;   // the break room grows in stages
test("rooms: nothing blocks the windows and the door beside them, and nothing sticks out of the room", () => {
  for (const id of ROOMS) for (const k of STEPS) { const more = moreOf(id, k), { m, blocks } = make(id, info(60, more)), R = g.OROOM[id], L = id === "library" ? room(g, null, Math.min(k, 3)) : { B: R.B + more, high: g.OFFICE.high }; each(m, (a, y, b, kind) => { if (kind === SOFT) return; assert.ok(b >= -1e-6 && b <= L.B + 1e-6 && y >= -.02 && y <= L.high + 1e-6, `${id} +${more}: ${[a, y, b]}`); assert.ok(b > .39 || y <= .951 || Math.abs(a) > 1.7, `${id}: ${y.toFixed(2)} m high before a window, at ${a.toFixed(2)}, ${b.toFixed(2)}`); }); assert.ok(!blocks.some(([a0, b0, a1]) => b0 < .8 && a0 < .6 && a1 > -.6), id + ": the doorway is free"); }
});
test("rooms: every place and the way to it is clear of the furniture, at every size", () => {
  for (const id of ROOMS) for (const k of STEPS) { const more = moreOf(id, k), { blocks } = make(id, info(60, more)), R = g.OROOM[id], deep = (b) => b > R.mid ? b + more : b;
    for (const [n, s] of R.spots.slice(0, g.placesOf({ id, more })).entries()) { const way = [[0, .3], [0, .6], ...(s.via || []), [s.a, s.b]].map(([a, b]) => [a, deep(b)]), last = way.length - 1; for (let i = 1; i <= last; i++) for (let j = 0; j <= 30; j++) { const [p, q] = [way[i - 1], way[i]], a = p[0] + (q[0] - p[0]) * j / 30, b = p[1] + (q[1] - p[1]) * j / 30; if (s.sit && i === last) continue; const hit = blocks.find(([a0, b0, a1, b1]) => Math.hypot(Math.max(a0 - a, 0, a - a1), Math.max(b0 - b, 0, b - b1)) < .1); assert.ok(!hit, `${id} +${more.toFixed(1)}, place ${n}: ${a.toFixed(2)}, ${b.toFixed(2)} in ${hit}`); } } }
});
test("rooms: from above and on foot no two faces lie in one plane, at every size, empty, filled and with a drawer open", () => {
  for (const id of ROOMS) for (const k of STEPS) for (const n of [0, 15, 60]) { const { m } = make(id, info(n, moreOf(id, k))); g.stir(m, id, same, info(n, moreOf(id, k), { busy: n ? 1 : 0, at: 3.5, sit: new Set(n ? [0, 1, 2, 3] : []) }), 5 + k, false); for (const [what, skip] of [["on foot", (q) => q === SOFT], ["from above", gone]]) { const f = fights({ d: m.d, n: m.n }, { skip }); assert.equal(f.length, 0, `${id} +${k} steps, ${n}, ${what}: ${JSON.stringify(f[0])}`); } }
});
test("rooms: a book for every file, a folder for every commit in the drawer that is open, and whoever comes later moves nobody", () => {
  const of = (id, kind, n) => make(id, info(n, 0, { commits: n, more: 0, open: Array.from({ length: 36 }, (_, i) => i) })).uses.filter((u) => u.kind === kind).sort((a, b) => a.i - b.i); for (const [id, kind] of [["library", "book"], ["archive", "folder"]]) { for (const n of [0, 1, 15, 130, 700]) { const l = of(id, kind, n); assert.equal(l.length, n); assert.deepEqual(l.map((u) => u.i), Array.from({ length: n }, (_, i) => i), "in the order of the events"); }
    const all = of(id, kind, 150); for (let n = 1; n < 150; n += 7) of(id, kind, n).slice(0, -1).forEach((u, i) => assert.ok(Math.hypot(u.p[0] - all[i].p[0], u.p[1] - all[i].p[1]) < .001 && Math.abs(u.p[2] - all[i].p[2]) < .03, `${kind} ${i} moved when there were ${n}`)); }
});
test("rooms: a drawer that is pulled out is an open box with a floor, walls and rails", () => {
  const at = (sit) => { const m = g.shaper(); for (let i = 0; i < 40; i++) { m.clear(); g.stir(m, "archive", same, info(10, 0, { busy: sit.length, at: 1.6, sit: new Set(sit), pulls: new Map(sit.map((i) => [i, { at: 1.6 }])) }), 200 + sit.length * 50 + i * .1, false); } return m; }, shut = at([]), open = at([2]), up = []; for (let i = 0; i < open.n * V; i += V * 3) if (open.d[i + 4] > .99) up.push(open.d[i + 1]); assert.ok(open.n > shut.n + 100, "more to see than its front"); const y = .055 + 2 * .319; assert.ok(up.some((v) => Math.abs(v - y - .026) < .002), "its floor"); assert.ok(up.some((v) => Math.abs(v - y - .235) < .002), "its rails"); let far = 0, was = 0; each(open, (a) => { far = Math.max(far, a + 1.77); }); each(shut, (a) => { was = Math.max(was, a + 1.77 > 2 ? 0 : a + 1.77); }); assert.ok(far > was + .2, "it stands out");
});
test("rooms: they stay light enough for a phone", () => { for (const id of ROOMS) { if (id === "library") continue; const n = make(id, info(15, 0)).m.n / 3, full = make(id, info(15, 4 * g.OFFICE.step)).m.n / 3; assert.ok(n < 3800 && full < 4400, `${id}: ${n}, ${full}`); } });
