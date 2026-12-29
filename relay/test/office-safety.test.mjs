// The office never flashes: everything that changes how bright the picture is, provoked at once and watched at 60 frames a second. And with reduced motion nothing shakes, blinks, falls or crawls.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ TURN_END, turnAt, turnStart, turnShake, officeReds, riftDim, riftStep, riftOpen, RIFT_TIME, officeFlicker, officeFilm, officeFollow, officeBeat, lensPace, hazePace, officeLamps, officeWalls, officePlan, officeWorld, officeStep, officeState, officeDesks, officeMore })"), page = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8");
const FPS = 60, DT = 1 / FPS;
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// ---- what is seen ---- relative brightness: 1 is the picture as it always is. A change counts when it is a tenth of that, and a flash is a pair of opposite changes
function changes(samples) { const out = []; let hi = samples[0], lo = samples[0], dir = 0; samples.forEach((v, i) => { hi = Math.max(hi, v); lo = Math.min(lo, v); if (dir >= 0 && hi - v >= .1) { out.push(i); dir = -1; hi = lo = v; } else if (dir <= 0 && v - lo >= .1) { out.push(i); dir = 1; hi = lo = v; } }); return out; }
function flashes(samples) { const c = changes(samples); let most = 0; for (let a = 0, b = 0; b < c.length; b++) { while (c[b] - c[a] >= FPS) a++; most = Math.max(most, Math.floor((b - a + 1) / 2)); } return most; }
// the red of the shader on a pale wall, by how much light is left of it
const lin = (v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = ([r, gr, b]) => .2126 * lin(r) + .7152 * lin(gr) + .0722 * lin(b), WALL = [.7, .72, .7], grey = .3 * WALL[0] + .5 * WALL[1] + .2 * WALL[2], RED = lum([grey * 1.24 + .03, grey * .27, grey * .21].map((v) => Math.min(1, v))) / lum(WALL);

test("safety: the counter sees a strobe, and one dip as one flash", () => {
  const l = (f) => Array.from({ length: 240 }, (_, i) => f(i / FPS)); assert.equal(flashes(l((t) => Math.floor(t * 8) % 2 ? .5 : 1)), 4); assert.equal(flashes(l((t) => t > 1 && t < 1.4 ? .3 : 1)), 1); assert.equal(flashes(l((t) => 1 - .05 * Math.sin(t * 40))), 0);
});

test("safety: who finishes together is one red, and the reds of all offices lie apart", () => {
  const W = { reds: new Map() }, T = g.TURN_END; g.turnStart(W, "a", 0, 0, 100); g.turnStart(W, "b", 0, 0, 100.3); g.turnStart(W, "c", 0, 0, 101); g.turnStart(W, "d", 0, 0, 102); g.turnStart(W, "e", 0, 0, 103.2);
  assert.deepEqual([...W.reds.values()], [100, 100, 103, 103, 103]); assert.equal(g.turnAt(W.reds.get("c"), 102.9), null, "it waits"); assert.ok(g.turnAt(W.reds.get("c"), 103.5)); assert.ok(T.apart >= T.secs + 1); assert.ok(!g.turnStart(W, "c", 0, 0, 102), "one that waits is not put off again");
});

// the worst there can be, for minutes: walls open one after the other, many offices end their turns, the visitor runs to and fro under the panels, and a lamp stutters as often as it ever may
for (const offices of [1, 2, 4, 12]) test(`safety: everything at once with ${offices} office${offices > 1 ? "s" : ""}, never three flashes in a second`, () => {
  const P = g.officePlan(Array.from({ length: offices }, (_, k) => ({ id: "s" + k, repo: "shop", k, n: k, desks: 2, more: {} }))); P.walls = g.officeWalls(P); const lamps = P.lamps = g.officeLamps(P), hall = lamps.filter((q) => q.hall && q.y < 4), mid = hall[Math.floor(hall.length / 2)];
  const W = { reds: new Map() }, F = {}, flick = { next: 0, l: null, t: 0 }, red = [], all = [], me = { x: mid.x, z: mid.z, vx: 0, vz: 0, yaw: Math.PI / 2 }; let rift = null, next = 2, turn = 1, stutters = 0, rifts = 0, way = 1, until = 0;
  for (let i = 0; i < 240 * FPS; i++) {
    const now = 100 + i * DT, s = i * DT;
    if (s >= turn) { turn = s + (rnd() < .5 ? .05 + rnd() * .6 : 1 + rnd() * 2.5); for (let n = 1 + Math.floor(rnd() * 3); n--;) g.turnStart(W, "s" + Math.floor(rnd() * offices), 0, 0, now); }
    if (rift && now - rift.t0 >= g.RIFT_TIME.least + g.RIFT_TIME.shut) rift = null; if (!rift && s >= next) { rift = { t0: now }; rifts++; next = s + (Math.floor(s / 60) % 2 ? 4.8 : 20); }
    if (s >= until) { way = -way; until = s + (rnd() < .5 ? .15 + rnd() * .5 : 1 + rnd() * 3); } me.vx = 5.2 * way; me.x = Math.max(mid.x - 9, Math.min(mid.x + 9, me.x + me.vx * DT)); me.yaw = way * Math.PI / 2;
    g.officeFollow(F, lamps, me, () => false, now, DT, false);
    const dim = g.riftDim(rift, now, false); if (rift) { flick.t = -9; flick.next = Math.max(flick.next, now + 4); }   // as the page does
    const st = g.officeFlicker(P, me.x, me.z, now, flick); if (st && !flick.said) { flick.said = true; stutters++; }
    let near = 0, lit = 0; lamps.forEach((q, k) => { if (q.y < 4 && Math.hypot(q.x - me.x, q.z - me.z) < 12) { near++; lit += F.v[k]; } });
    let inRed = 0, most = 0; for (const t0 of W.reds.values()) { const q = g.turnAt(t0, now); if (q && inRed < g.TURN_END.most) { inRed++; most += q.k; } }
    const share = most / offices, seen = 1 - share * (1 - RED);
    red.push(seen); all.push((.35 + .65 * lit / near) * (1 - dim) * (1 - (st ? st[2] : 0)) * seen);
  }
  assert.ok(rifts > 20 && stutters > 1, `${rifts} walls, ${stutters} stutters`); assert.ok(changes(red).length > 40, "the reds were there");
  assert.ok(flashes(red) <= 1, `seen from above: ${flashes(red)}`); assert.ok(flashes(all) < 3, `all at once: ${flashes(all)}`);
});

test("safety: without the common distance the same turns would flash, so the test above means something", () => {
  const starts = Array.from({ length: 12 }, (_, k) => 1 + k * .17 + (k % 2) * 2.1), l = Array.from({ length: 8 * FPS }, (_, i) => { let n = 0; for (const t0 of starts) n += g.turnAt(t0, i * DT)?.k || 0; return 1 - n / 4 * (1 - RED); }), W = { reds: new Map() }, kept = l.map(() => 0);
  for (let i = 0, k = 0, q = [...starts].sort((a, b) => a - b); i < l.length; i++) { while (k < q.length && i * DT >= q[k]) g.turnStart(W, "s" + k++, 0, 0, i * DT); let n = 0; for (const t0 of W.reds.values()) n += g.turnAt(t0, i * DT)?.k || 0; kept[i] = 1 - Math.min(4, n) / 12 * (1 - RED); }
  assert.ok(changes(l).length >= changes(kept).length); assert.ok(flashes(kept) <= 1, "" + flashes(kept));
});

test("safety: the small lights flash slowly, and the lens of a slow machine does not pump", () => {
  assert.ok(flashes(Array.from({ length: 600 }, (_, i) => g.officeBeat("a", i * DT, false))) <= 1);
  const Z = { step: 0, mean: 33, how: -1, t: 0, back: 0, last: 0, hold: false, off: false }, L = { much: .08, small: .055, k: 0, off: false }; let t = 0, was = false, turned = 0, last = null, jump = 0;
  while (t < 1800e3) { const gap = Z.step < 3 ? 60 : 30; t += gap; g.hazePace(Z, gap); const k = g.lensPace(L, Z, false, 1, gap / 1000); if (L.off !== was) { turned++; was = L.off; } if (last != null) jump = Math.max(jump, Math.abs(k - last) / .08 / (gap / 1000)); last = k; }
  assert.ok(turned <= 16, `${turned} times on or off in half an hour`); assert.ok(jump <= 1.51, "and always softly: " + jump);
});

test("safety: reduced motion: no stutter, no grain, no dips, no shaking, steady signs, and what runs ends at once", () => {
  assert.equal(g.officeFilm({}, true, 0), false); for (let e = 0; e < 6; e += DT) assert.equal(g.riftDim({ t0: 0 }, e, true), 0); for (let i = 0; i < 200; i++) assert.equal(g.officeBeat("a", i * .05, true), 1);
  const P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: 2, more: {} }]); P.walls = g.officeWalls(P);
  const W = g.officeWorld(); g.turnStart(W, "a", 0, 0, 100); const [q] = g.officeReds(W, P, 101, [0, 0, 0], true); assert.equal(q.k, 1, "the red stays, steady"); assert.ok(q.shake.every((v) => !v));
  assert.match(page, /if \(reds\.length && !calm\) officeDust/, "no dust");
  // a wall with nobody in it, opened for a test, is open when reduced motion is switched on
  const run = (calm, i) => g.officeStep(W, P, [], Date.now() / 1000 + i * DT, 100 + i * DT, DT, calm); run(false, 0); W.riftNow = true; for (let i = 1; i < 90; i++) run(false, i); assert.ok(W.rift); run(true, 90); assert.equal(W.rift, null); W.riftNow = true; run(true, 91); assert.equal(W.rift, null);
  assert.match(page, /@media \(prefers-reduced-motion:reduce\) \{ \* \{ animation:none !important; transition:none !important; \} \}/, "the terminal's caret and every other animation of the page");
});

test("safety: nothing in the office is left to chance or to a timer of its own", () => {
  const office = page.slice(page.indexOf("// ==== OFFICE:")).split("\n// ==== ")[0]; assert.ok(office.length > 2e5); assert.doesNotMatch(office, /Math\.random|setInterval/);
});
