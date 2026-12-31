// The office's picture: soft shadows in the corners, the colours of an old camera, and the bulge of its lens.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, NOOK, officePlan, officeWalls, officeShell, officeGlow, officeThings, inBox, shaper, LENS, OFF, officeBent, officeStraight, lensPace, lensRoom, lens, officeCam, officeHit, officeWhere, officeWorld, officeTap })");
const plan = (n, desks = 2) => { const P = g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + (i % 2), k: Math.floor(i / 2), n: i, desks, more: {} })), ["r0", "r1"]); g.officeShell(g.shaper(), P); return P; };
const cell = (G, x, z, y, c) => { const i = Math.floor((x - G.x0) / G.S), j = Math.floor((z - G.z0) / G.S) + G.of(y); return G.d[(j * G.w + i) * 4 + c] / 255; };

test("corners: the floor and the ceiling are darker along the walls, most where two meet, and clear in the middle", () => {
  const P = plan(4), G = g.officeGlow(P), Q = g.officeGlow(plan(4)); assert.equal(Buffer.compare(Buffer.from(G.d), Buffer.from(Q.d)), 0, "the same building, the same picture"); assert.equal(G.d.length, G.w * G.h * 4); assert.ok(G.h <= 2048 && G.w <= 2048);
  for (const [r, y] of [...P.suites.map((S) => [S.boss, 0]), [P.you, g.OFFICE.up]]) for (const c of [2, 3]) {
    // On a turned wing, the west wall can be the entrance. Sample the solid side in room coordinates.
    const side = -r.A/2+.12, corner = cell(G, ...r.f.at(side, r.B-.12), y, c),
      wall = cell(G, ...r.f.at(side, r.B/2), y, c), mid = cell(G, ...r.f.at(0, r.B/2), y, c);
    assert.ok(mid < .02, `${r.id}: the middle is clear, ${mid}`); assert.ok(wall > .15 && wall < .6, `${r.id}: along the wall ${wall}`); assert.ok(corner > wall + .08 && corner < .8, `${r.id}: in the corner ${corner} against ${wall}`);
  }
});

test("corners: where one piece of a wall goes on into the next there is no mark", () => {
  const P = plan(6), G = g.officeGlow(P), S = P.suites[0]; let n = 0;
  for (const r of S.rooms) if (r.left != null) for (const s of [-1, 1]) { const side = []; for (let b = 1; b < r.B - 1; b += .1) side.push(cell(G, ...r.f.at(s * (r.A / 2 - .15), b), 0, 2)); const jump = Math.max(...side.slice(1).map((v, i) => Math.abs(v - side[i]))); assert.ok(jump < .2, `${r.id}: ${jump}`); assert.ok(Math.max(...side) < .6); n++; }
  assert.ok(n > 8);
});

test("corners: furniture darkens its own room, never through a wall, and what is gone leaves nothing", () => {
  const P = plan(4), G = g.officeGlow(P), r = P.suites[0].common.rooms.find((q) => q.left != null && q.id === "library"), [x0, z0, x1, z1] = r.box, was = Buffer.from(G.d), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  assert.equal(G.fresh, null); assert.equal(g.officeThings(G, r.key, r.box, [[mx - .4, mz - .4, mx + .4, mz + .4], [x0, z0, x0 + .5, z1]], 0), true); assert.ok(cell(G, mx, mz, 0, 2) > .4); assert.ok(cell(G, mx, mz, 0, 3) < .02, "the ceiling knows nothing of it");
  const [a, b, c, e] = G.fresh; for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) { const k = (j * G.w + i) * 4, x = G.x0 + (i + .5) * G.S, z = G.z0 + (j + .5) * G.S; if (G.d[k + 2] !== was[k + 2]) { assert.ok(g.inBox(r.box, x, z), `changed outside the room at ${x}, ${z}`); assert.ok(i >= a && i <= c && j >= b && j <= e, "told to the graphics card"); } assert.ok(G.d[k] === was[k] && G.d[k + 1] === was[k + 1], "the light stays"); }
  G.fresh = null; assert.equal(g.officeThings(G, r.key, r.box, [[mx - .4, mz - .4, mx + .4, mz + .4], [x0, z0, x0 + .5, z1]], 0), false, "nothing new, nothing to send"); assert.equal(G.fresh, null); g.officeThings(G, r.key, r.box, [], 0); assert.equal(Buffer.compare(Buffer.from(G.d), was), 0);
  g.officeThings(G, P.you.key, P.you.box, [[P.you.box[0] + 3, P.you.box[1] + 3, P.you.box[0] + 4, P.you.box[1] + 4]], g.OFFICE.up); assert.ok(cell(G, P.you.box[0] + 3.5, P.you.box[1] + 3.5, g.OFFICE.up, 2) > .4); for (let k = 0; k < G.w * (G.h - 1); k++) if (Math.floor(k / G.w) < G.up[1]) assert.equal(G.d[k * 4 + 2], was[k * 4 + 2], "the room above leaves the lobby alone");
});

const SIZES = [[920, 666], [1920, 1000], [390, 674], [844, 390]];
test("lens: the way there and back meet in the same point, the middle stays, and only the edges move", () => {
  for (const [W, H] of SIZES) for (const k of [g.LENS.much, g.LENS.small, .001]) { const B = { k, W, H }; let last = -1;
    for (let x = -W; x <= 2 * W; x += W / 23) for (let y = -H; y <= 2 * H; y += H / 19) { const a = g.officeStraight(x, y, B), b = g.officeBent(a[0], a[1], B); assert.ok(Math.hypot(b[0] - x, b[1] - y) < 1e-4, `there and back at ${x}, ${y}`); const c = g.officeBent(x, y, B), d = g.officeStraight(c[0], c[1], B); assert.ok(Math.hypot(d[0] - x, d[1] - y) < 1e-4); }
    const mid = g.officeStraight(W / 2, H / 2, B), R = Math.hypot(W, H) / 2; assert.equal(mid[0], W / 2); assert.equal(mid[1], H / 2);
    for (let r = 0; r <= 1.5; r += .02) { const q = g.officeStraight(W / 2 + r * W / 2, H / 2 + r * H / 2, B), far = Math.hypot(q[0] - W / 2, q[1] - H / 2) / R; assert.ok(far > last, "what is further out stays further out"); last = far; if (r < .3) assert.ok((far - r) * R < 1, `the middle does not move: ${(far - r) * R} px at ${r}`); }
    const [mx, my] = g.lensRoom(W * 2, H * 2, k === g.LENS.small); if (k > .01) for (let i = 0; i <= 40; i++) for (const [x, y] of [[W * i / 40, 0], [0, H * i / 40], [W * i / 40, H], [W, H * i / 40]]) { const q = g.officeStraight(x, y, B); assert.ok(q[0] * 2 >= -mx && q[0] * 2 <= W * 2 + mx && q[1] * 2 >= -my && q[1] * 2 <= H * 2 + my, "the larger picture reaches to every corner of the page"); } }
  for (const B of [null, { k: 0, W: 900, H: 600 }]) { assert.deepEqual([...g.officeBent(12, 34, B)].slice(0, 2), [12, 34]); assert.deepEqual([...g.officeStraight(12, 34, B)].slice(0, 2), [12, 34]); }
});

test("lens: the shader bends by the very same formula", () => {
  const src = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"); assert.ok(src.includes("float q=4.*dot(v,v)/dot(size.xy,size.xy); vec2 p=v*(1.+k*q*q)+.5*size.zw"));
  const [W, H] = [920, 666], k = g.LENS.much, room = g.lensRoom(W, H, false), Z = [W + 2 * room[0], H + 2 * room[1]];
  for (const [x, y] of [[5, 7], [900, 20], [460, 333], [700, 650]]) { const v = [x - W / 2, y - H / 2], q = 4 * (v[0] ** 2 + v[1] ** 2) / (W * W + H * H), p = v.map((c, i) => c * (1 + k * q * q) + .5 * Z[i] - room[i]), s = g.officeStraight(x, y, { k, W, H }); assert.ok(Math.hypot(p[0] - s[0], p[1] - s[1]) < 1e-9); }
});

test("lens: on foot a tap hits the thing where it is painted, also in the corners", () => {
  const P = plan(1), S = P.suites[0], O = g.OFF; O.world = g.officeWorld(); O.plan = P; O.hits = [];
  for (const [W, H] of SIZES) { D.get(`(webBox = { cx: ${W / 2}, cy: ${H / 2}, hw: 1, hh: 1 }, 0)`); O.walk = { x: S.F.x, z: S.F.z, y: 0, yaw: .7, pitch: -.1, bob: 0, up: false }; O.bend = { k: W < 560 ? g.LENS.small : g.LENS.much, W, H }; const C = O.cam = g.officeCam(P, W, H, null, S, null), v = g.lens(C); let n = 0, moved = 0;
    for (const fx of [.04, .3, .5, .7, .96]) for (const fy of [.05, .5, .95]) { const x = fx * W, y = fy * H, [sx, sy] = g.officeStraight(x, y), a = (sx - W / 2) / C.K, b = -(sy - H / 2) / C.K, at = [0, 1, 2].map((i) => v.eye[i] + 1.5 * (v.R[i] * a + v.U[i] * b - v.B[i])); O.uses = [{ kind: "chair", at, is: [.004, .004, .004], yaw: 0, i: 0 }];
      const w = g.officeWhere(O.uses[0]); assert.ok(Math.hypot(w[0] - x, w[1] - y) < .01, `painted at ${x}, ${y}, named at ${w[0]}, ${w[1]}`); assert.equal(g.officeHit(x, y, 0), O.uses[0], `a tap at ${fx}, ${fy} of ${W}`); moved = Math.max(moved, Math.hypot(sx - x, sy - y)); if (Math.hypot(sx - x, sy - y) > 12) { assert.equal(g.officeHit(sx, sy, 0), null, "and not where it would be without the lens"); n++; } }
    assert.ok(moved > 8, "it bulges a little"); assert.ok(moved < Math.hypot(W, H) / 2 * .1, "only a little"); assert.ok(n || W < 560); }
  O.walk = null; O.uses = []; O.bend = null;
});

test("lens: only on foot, weaker on a phone, gone where frames stay slow without halos, back later, never at once", () => {
  const L = () => ({ much: .08, small: .05, k: 0, off: false }), quick = { step: 0, how: -1, t: 0 }, slow = { step: 3, how: 1, t: 6000 }; let l = L(); assert.equal(g.lensPace(l, quick, false, 0, .03), 0, "from above there is none"); assert.equal(g.lensPace(l, quick, false, 1, .03), .08); assert.equal(g.lensPace(l, quick, true, 1, .03), .05); assert.ok(g.lensPace(l, quick, false, .5, .03) < .08);
  assert.equal(g.lensPace(l, { step: 3, how: 1, t: 1000 }, false, 1, .03), .08, "first the halos go"); let was = .08, n = 0; while (was > 0 && n++ < 200) { const k = g.lensPace(l, slow, false, 1, .03); assert.ok(k <= was && was - k < .005, "it fades"); was = k; } assert.equal(was, 0); assert.ok(n > 10);
  assert.equal(g.lensPace(l, { step: 2, how: -1, t: 0 }, false, 1, .03), 0, "it does not come and go"); for (let i = 0; i < 60; i++) was = g.lensPace(l, { step: 1, how: -1, t: 0 }, false, 1, .03); assert.equal(was, .08);
});
