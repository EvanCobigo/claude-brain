// The office's picture: soft shadows in the corners, the colours of an old camera, and the bulge of its lens.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, NOOK, officePlan, officeWalls, officeShell, officeGlow, officeThings, inBox, shaper })");
const plan = (n, desks = 2) => { const P = g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + (i % 2), k: Math.floor(i / 2), n: i, desks, more: {} })), ["r0", "r1"]); g.officeShell(g.shaper(), P); return P; };
const cell = (G, x, z, y, c) => { const i = Math.floor((x - G.x0) / G.S), j = Math.floor((z - G.z0) / G.S) + G.of(y); return G.d[(j * G.w + i) * 4 + c] / 255; };

test("corners: the floor and the ceiling are darker along the walls, most where two meet, and clear in the middle", () => {
  const P = plan(4), G = g.officeGlow(P), Q = g.officeGlow(plan(4)); assert.equal(Buffer.compare(Buffer.from(G.d), Buffer.from(Q.d)), 0, "the same building, the same picture"); assert.equal(G.d.length, G.w * G.h * 4); assert.ok(G.h <= 2048 && G.w <= 2048);
  for (const [r, y] of [...P.suites.map((S) => [S.boss, 0]), [P.you, g.OFFICE.up]]) for (const c of [2, 3]) {
    const [x0, z0, x1, z1] = r.box, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, corner = cell(G, x0 + .12, z0 + .12, y, c), wall = cell(G, x0 + .12, mz, y, c), mid = cell(G, mx, mz, y, c);
    assert.ok(mid < .02, `${r.id}: the middle is clear, ${mid}`); assert.ok(wall > .15 && wall < .6, `${r.id}: along the wall ${wall}`); assert.ok(corner > wall + .08 && corner < .8, `${r.id}: in the corner ${corner} against ${wall}`);
  }
});

test("corners: where one piece of a wall goes on into the next there is no mark", () => {
  const P = plan(6), G = g.officeGlow(P), S = P.suites[0]; let n = 0;
  for (const r of S.rooms) if (r.left != null) for (const s of [-1, 1]) { const side = []; for (let b = 1; b < r.B - 1; b += .1) side.push(cell(G, ...r.f.at(s * (r.A / 2 - .15), b), 0, 2)); const jump = Math.max(...side.slice(1).map((v, i) => Math.abs(v - side[i]))); assert.ok(jump < .2, `${r.id}: ${jump}`); assert.ok(Math.max(...side) < .6); n++; }
  assert.ok(n > 8);
});

test("corners: furniture darkens its own room, never through a wall, and what is gone leaves nothing", () => {
  const P = plan(4), G = g.officeGlow(P), r = P.suites[0].rooms.find((q) => q.left != null && q.id === "library"), [x0, z0, x1, z1] = r.box, was = Buffer.from(G.d), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  assert.equal(G.fresh, null); assert.equal(g.officeThings(G, r.key, r.box, [[mx - .4, mz - .4, mx + .4, mz + .4], [x0, z0, x0 + .5, z1]], 0), true); assert.ok(cell(G, mx, mz, 0, 2) > .4); assert.ok(cell(G, mx, mz, 0, 3) < .02, "the ceiling knows nothing of it");
  const [a, b, c, e] = G.fresh; for (let j = 0; j < G.h; j++) for (let i = 0; i < G.w; i++) { const k = (j * G.w + i) * 4, x = G.x0 + (i + .5) * G.S, z = G.z0 + (j + .5) * G.S; if (G.d[k + 2] !== was[k + 2]) { assert.ok(g.inBox(r.box, x, z), `changed outside the room at ${x}, ${z}`); assert.ok(i >= a && i <= c && j >= b && j <= e, "told to the graphics card"); } assert.ok(G.d[k] === was[k] && G.d[k + 1] === was[k + 1], "the light stays"); }
  G.fresh = null; assert.equal(g.officeThings(G, r.key, r.box, [[mx - .4, mz - .4, mx + .4, mz + .4], [x0, z0, x0 + .5, z1]], 0), false, "nothing new, nothing to send"); assert.equal(G.fresh, null); g.officeThings(G, r.key, r.box, [], 0); assert.equal(Buffer.compare(Buffer.from(G.d), was), 0);
  g.officeThings(G, P.you.key, P.you.box, [[P.you.box[0] + 3, P.you.box[1] + 3, P.you.box[0] + 4, P.you.box[1] + 4]], g.OFFICE.up); assert.ok(cell(G, P.you.box[0] + 3.5, P.you.box[1] + 3.5, g.OFFICE.up, 2) > .4); for (let k = 0; k < G.w * (G.h - 1); k++) if (Math.floor(k / G.w) < G.up[1]) assert.equal(G.d[k * 4 + 2], was[k * 4 + 2], "the room above leaves the lobby alone");
});
