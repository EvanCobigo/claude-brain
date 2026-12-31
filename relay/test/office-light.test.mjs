// The office's camera from above (one upright line to turn round), the halos of its lights and the small light on the signs of a Claude at work.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, OFF, OC, ROOM, officePlan, officeCam, lens, shaper, officeBeacons, officeActive, officePhase, officeBeat, hazeOf, hazePace })"), V = 12;
const plan = (n, wide) => g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + i % 3, k: Math.floor(i / 3), n: i, desks: i % 5, more: i % 2 ? { library: .8 } : {} })), null, wide), corners = (b, y) => [[b[0], y, b[1]], [b[2], y, b[1]], [b[0], y, b[3]], [b[2], y, b[3]]];
const turned = (a, t, f) => { D.get(`(dragA = ${a}, dragT = ${t}, 0)`); try { return f(); } finally { D.get("(dragA = dragT = 0)"); } }, screens = [["desktop", 1080, 732, 1.3], ["wide", 1900, 940, 1.3], ["phone", 390, 420, .62]];

for (const [name, W, H, wide] of screens) test(`camera: on a ${name} the picture turns round one upright line and stays whole, with 1 to 12 offices`, () => {
  const box = { w: W * .95, h: H * .97 }; for (let n = 1; n <= 12; n++) {
    const P = plan(n, wide); for (const S of [null, P.suites[0], P.suites[n - 1]]) {
      const pts = [0, 1.1].flatMap((y) => (S ? [S.box] : [P.core, ...P.suites.map(s=>s.box), ...P.hubs.flatMap(h=>h.rooms.map(r=>r.box)), ...P.halls.map(h=>h.b)]).flatMap((b) => corners(b, y))).concat(S ? [] : corners(P.you.box, g.OFFICE.up + 1)), xs = pts.map((p) => p[0]), zs = pts.map((p) => p[2]), mid = [(Math.min(...xs) + Math.max(...xs)) / 2, .4, (Math.min(...zs) + Math.max(...zs)) / 2], one = turned(0, 0, () => g.officeCam(P, W, H, box, S, null)), at = g.lens(one).to(mid); let most = 0;
      for (let i = 0; i < 36; i++) {
        const c = turned(i * Math.PI / 18 / .8, 0, () => g.officeCam(P, W, H, box, S, null)), v = g.lens(c), q = v.to(mid); assert.ok(Math.hypot(q[0] - at[0], q[1] - at[1]) < .01, `the middle moves by ${Math.hypot(q[0] - at[0], q[1] - at[1])} at ${i * 10} degrees`); assert.ok(Math.abs(Math.sin((c.yaw - one.yaw) / 2 - i * Math.PI / 36)) < 1e-6);
        for (const k of ["x", "y", "z", "D", "K", "pitch", "ox", "oy"]) assert.equal(c[k], one[k], k + " changes while it turns");
        for (const p of pts) { const [x, y] = v.to(p); assert.ok(Math.abs(x) <= W / 2 && Math.abs(y) <= H / 2, `${n} offices, ${i * 10} degrees: ${x.toFixed()}, ${y.toFixed()} is off a picture of ${W} x ${H}`); most = Math.max(most, Math.abs(x - c.ox) * 2 / box.w, Math.abs(y - c.oy) / box.h); } }
      assert.ok(most > .45, `and it is as large as it can be: ${most}`); const far = turned(.3, 0, () => g.officeCam(P, W, H, box, S, null)); assert.deepEqual(turned(.3, .9, () => g.officeCam(P, W, H, box, S, null)), far, "a drag up or down does nothing"); } }
});
test("camera: a person who is followed stands at one place of the screen too, and what is near goes with the hand", () => {
  const P = plan(3, 1.3), S = P.suites[1], man = { x: S.boss.f.x, z: S.boss.f.z, up: 0 }, box = { w: 1000, h: 700 }, all = [0, .5, 1, 2, 4].map((a) => turned(a, a / 3, () => g.officeCam(P, 1080, 732, box, S, man))); for (const c of all) { const q = g.lens(c).to([man.x, 1, man.z]), o = g.lens(all[0]).to([man.x, 1, man.z]); assert.ok(Math.hypot(q[0] - o[0], q[1] - o[1]) < .01); assert.equal(c.pitch, all[0].pitch); }
  for (const who of [null, man]) { const at = (dx) => turned(-dx * .008, 0, () => g.officeCam(P, 1080, 732, box, S, who)), a = at(0), near = [a.x + 2 * Math.sin(a.yaw), .5, a.z + 2 * Math.cos(a.yaw)], back = [a.x - 2 * Math.sin(a.yaw), .5, a.z - 2 * Math.cos(a.yaw)], x = (c, p) => g.lens(c).to(p)[0]; assert.ok(x(at(20), near) > x(a, near) + 1, "dragged to the right, what is near goes to the right"); assert.ok(x(at(20), back) < x(a, back) - 1, "and what is far to the left"); }
});
test("beacons: a small light hangs on the signs of a Claude at work, on nobody else's, and nothing of it is rebuilt to make it flash", () => {
  const P = plan(6, 1.3), modes = ["work", "think", "wait", "rest", "load", "work"], by = new Map(P.suites.map((s) => [s.id, { mode: modes[+s.id.slice(1)] }])), m = g.officeBeacons(g.shaper(), P, by), on = P.suites.filter((s) => g.officeActive(by.get(s.id))); assert.equal(on.map((s) => s.id).sort().join(), "s0,s1,s5");
  const v = []; for (let i = 0; i < m.n; i++) v.push([...m.d.slice(i * V, i * V + V)]); assert.ok(v.every((q) => q[9] === 7 || q[9] === 12), "it is gone from above, like the signs"); const lit = v.filter((q) => q[9] === 12); assert.ok(lit.length > 0 && m.n / on.length < 600);
  for (const S of P.suites) { const near = (q, p) => Math.hypot(q[0] - p[0], q[2] - p[1]) < 1, own = [S.F.at(-2.6, -g.OFFICE.wall), S.boss.f.at(-1, -g.OFFICE.wall)].map((p) => lit.filter((q) => near(q, p))); for (const l of own) { assert.equal(l.length > 0, on.includes(S), S.id); for (const q of l) assert.ok(Math.abs(q[10] - g.officePhase(S.id)) < 1e-6, "with its own phase"); } }
  for (let i = 0; i < v.length; i += 3) { const [a, b, c] = v.slice(i, i + 3), u = [0, 1, 2].map((j) => b[j] - a[j]), w = [0, 1, 2].map((j) => c[j] - a[j]), N = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], S = on.map((s) => [s.F.at(-2.6 , -g.OFFICE.wall), s.boss.f.at(-1, -g.OFFICE.wall), s]).find((q) => q.slice(0, 2).some((p) => Math.hypot(a[0] - p[0], a[2] - p[1]) < 1))[2], out = [-Math.sin(S.th), 0, -Math.cos(S.th)]; assert.ok(N[0] * out[0] + N[2] * out[2] > -1e-9, "every face looks out from the wall"); }
  const src = D.get("drawOffice").toString(); assert.match(src, /b !== OFF\.beaconSig\) \{ OFF\.beaconSig = b; ROOM\.send\("beacons"/, "sent only when somebody starts or stops");
});
test("beacons: the light flashes softly every two seconds, each in its own time, and burns steadily with reduced motion", () => {
  for (const id of ["a", "b", "s0"]) { const l = Array.from({ length: 401 }, (_, i) => g.officeBeat(id, 100 + i / 100, false)); assert.ok(Math.max(...l) > .99 && Math.min(...l) < .13); for (let i = 1; i < l.length; i++) assert.ok(Math.abs(l[i] - l[i - 1]) < .03, "softly"); for (let i = 0; i + 200 < l.length; i++) assert.ok(Math.abs(l[i] - l[i + 200]) < 1e-9, "every two seconds"); let up = 0; for (let i = 1; i + 1 < l.length; i++) if (l[i] > l[i - 1] && l[i] >= l[i + 1]) up++; assert.ok(up <= 3); for (const t of [0, .5, 1.3]) assert.equal(g.officeBeat(id, t, true), 1); }
  assert.equal(new Set(["s0", "s1", "s2", "s3", "s4"].map(g.officePhase)).size, 5);
  assert.match(fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), /\.5\+\.5\*cos\(3\.14159265\*now-6\.2831853\*K\.x\); return still>0\.\?1\.:\.12\+\.88\*q\*q\*q/, "the shader does the same");
});
test("halos: a phone gets a cheaper kind; slow frames cost points first and the halos last, and they come back when there is time", () => {
  for (const small of [false, true]) { const l = [0, 1, 2].map((s) => g.hazeOf(small, s)); assert.ok(l[0].div < l[1].div && l[1].div < l[2].div, "fewer points first"); assert.equal(g.hazeOf(small, 3), null); } const a = g.hazeOf(false, 0), b = g.hazeOf(true, 0); assert.ok(b.div > a.div && b.taps < a.taps && b.samples < a.samples && !b.far);
  const Z = { step: 0, mean: 33, how: -1, t: 0, back: 0, last: 0 }, run = (gap, secs) => { for (let t = 0; t < secs * 1000; t += gap) g.hazePace(Z, gap); return Z.step; }; assert.equal(run(33, 60), 0); assert.equal(run(90, 2), 0, "a hiccup changes nothing"); assert.equal(run(33, 5), 0); assert.equal(run(90, 4.5), 1); assert.equal(run(90, 12), 3, "at last there are none"); assert.equal(run(33, 15), 3); assert.equal(run(33, 10), 2, "back by one"); run(250, 60); assert.equal(Z.step, 2, "the slow beat of a page at rest is no slowness"); assert.equal(run(33, 36), 2, "each time later"); assert.ok(run(33, 60) < 2);
  assert.ok(!g.ROOM.ok, "and without a graphics card there is nothing to do");
});
