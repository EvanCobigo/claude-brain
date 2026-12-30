// The mood of the office: its lamps and the picture of light on the floor plan, the lamp that stutters now and then, the lobby, and the sounds as plain samples.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, OROOM, OFF, officePlan, officeShell, officeLamps, officeGlow, officeFlicker, officeFilm, officeSpace, officeHits, officeWorld, wayTo, shaper, SOUND })");
const plan = (n, desks = 2) => g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + i % 3, k: Math.floor(i / 3), n: i, desks: i ? i % 4 : desks, more: i % 2 ? { library: .8 } : {} })));
const at = (G, x, z, up = 0) => G.d[(Math.floor((z - G.z0) / G.S) * G.w + Math.floor((x - G.x0) / G.S)) * 4 + up] / 255;

test("mood: the same building has the same lamps and the same light, and every space has some", () => {
  for (const [n, desks] of [[1, 0], [1, 12], [12, 3]]) {
    const P = plan(n, desks), Q = plan(n, desks), a = g.officeLamps(P), G = g.officeGlow(P), H = g.officeGlow(Q); assert.equal(JSON.stringify(g.officeLamps(Q)), JSON.stringify(a)); assert.equal(Buffer.compare(Buffer.from(G.d), Buffer.from(H.d)), 0);
    for (const q of a) assert.ok(q.k > .1 && q.k <= 1 && q.w > 0 && q.d > 0, "a lamp burns, weakly at least"); assert.ok(a.filter((q) => q.hall && q.k < .5).length < a.filter((q) => q.hall).length / 2, "most of the lamps in the halls are well");
    for (const r of P.rooms.values()) { const up = r.id === "you" ? 1 : 0; let least = 1, sum = 0, m = 0; for (let x = r.box[0] + .3; x < r.box[2] - .2; x += .4) for (let z = r.box[1] + .3; z < r.box[3] - .2; z += .4) { const v = at(G, x, z, up); least = Math.min(least, v); sum += v; m++; } const open = r.left == null && !up; assert.ok(least > (open ? .29 : .38) && sum / m > .5, `${r.key}: ${least.toFixed(2)} at least, ${(sum / m).toFixed(2)} on average`); }
    const lobby = P.houses.map((h) => { const v = []; for (let x = h.b[0] + .3; x < h.b[2] - .3; x += .2) v.push(at(G, x, h.z)); return v; }).flat(); assert.ok(Math.min(...lobby) > .13 && Math.max(...lobby) > .85 && Math.max(...lobby) - Math.min(...lobby) > .4, "a lobby is uneven, and never quite dark");
  }
});
test("mood: no light comes through a wall", () => {
  const P = plan(6, 3), G = g.officeGlow(P); let seen = 0;   // along the long walls of an open floor, a hand's breadth from the wall, it is never brighter than further in: the bright rooms behind it do not shine through
  for (const S of P.suites) for (let v = .5; v < S.end - .5; v += .25) for (const e of [1, -1]) { const edge = at(G, ...S.F.at(e * (g.OFFICE.half - .02), v)), out = at(G, ...S.F.at(e * (g.OFFICE.half - .5), v)); assert.ok(edge <= out + .03, `${S.id} at ${v}: ${edge.toFixed(2)} beside ${out.toFixed(2)}`); seen++; } assert.ok(seen > 100);
});
test("mood: now and then one lamp near you stutters for a moment, and with reduced motion none does", () => {
  const P = plan(9); P.lamps = g.officeLamps(P); const c = P.suites[0].F.at(0, 5), W = { next: 0, l: null, t: 0 }, when = [], dt = 1 / 30; let was = false, on = 0;
  for (let t = 0; t < 1800; t += dt) { const f = g.officeFlicker(P, ...c, t, W); if (f) { on += dt; assert.ok(f[2] >= 0 && f[2] <= .86, "it never goes out altogether"); assert.ok(P.lamps.includes(f[3]) && f[3].hall && f[3].x === f[0]); const d = Math.hypot(f[0] - c[0], f[1] - c[1]); assert.ok(d > 3 && d < 16, "near you, not above you"); if (!was) when.push(t); } was = !!f; }
  assert.ok(when.length >= 12 && when.length <= 54, when.length + " times in half an hour"); assert.ok(on / 1800 < .03, "it is rare"); when.forEach((t, i) => i && assert.ok(t - when[i - 1] > 30, "never twice in a row"));
  assert.ok(g.officeFilm({}, false, 0)); assert.ok(!g.officeFilm({}, true, 0), "reduced motion: no grain, no stutter"); assert.ok(!g.officeFilm(null, false, 0), "nor from above"); assert.ok(!g.officeFilm({}, false, 91000), "nor when nobody is about");
});
test("mood: the lobby's furniture is solid to a visitor and stands in nobody's way", () => {
  for (const n of [1, 9]) { const P = plan(n); g.officeShell(g.shaper(), P); g.OFF.world ||= g.officeWorld(); for (const h of P.houses) { assert.ok(h.blocks.length >= 3); const hits = (x, z) => h.blocks.some((b) => x > b[0] - .25 && x < b[2] + .25 && z > b[1] - .25 && z < b[3] + .25);
    for (const b of h.blocks) assert.ok(g.officeHits(P, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, false), "nobody walks through it");
    for (const S of h.suites) for (const to of [{ lift: 0 }, { lift: 1 }, { lift: 4 }, { lift: 12 }, { out: 1 }]) { const way = g.wayTo(P, S, { r: S.boss, i: 0 }, to); for (let i = 1; i < way.length; i++) for (let k = 0; k <= 60; k++) { const [a, b] = [way[i - 1], way[i]], x = a[0] + (b[0] - a[0]) * k / 60, z = a[1] + (b[1] - a[1]) * k / 60; assert.ok(!hits(x, z), `a way through the furniture at ${x.toFixed(1)}, ${z.toFixed(1)}`); } }
    for (const x of [-3, -1.5, 0, 1.5, 3]) for (const z of [-.6, 0, .6]) assert.ok(!hits(h.x + x, h.z + z), "the middle is free"); } }
});
test("mood: a lobby echoes, an open floor less, rooms hardly at all", () => {
  const P = plan(3), S = P.suites[0], c = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], sp = (x, z, y = 1) => g.officeSpace(P, x, y, z), hall = sp(S.house.x, S.house.z), way = sp(...S.F.at(0, 1)), room = sp(...c(S.common.rooms.find((r) => r.id === "library").box));
  assert.ok(hall.hall > .7 && way.hall >= .3 && way.hall < hall.hall && room.hall < .1); assert.equal(new Set([hall.key, way.key, room.key]).size, 3, "three spaces"); assert.ok(hall.hard && !room.hard, "tiles and carpet");
});
test("mood: every sound is clean, soft at its end, not sharp, and never the same twice", () => {
  const sr = 24000, many = { down: 8, up: 6, step: 8, tap: 8, print: 4, doors: 3, page: 4, ring: 3 }; assert.equal(g.SOUND.sample("no such thing", 0, sr).length, 0);
  // how much of its power lies above 5 kHz: a steep high pass (four poles)
  const share = (d) => { const w = 2 * Math.PI * 5000 / sr, one = (x, q) => { const a = Math.sin(w) / (2 * q), c = Math.cos(w), b = (1 + c) / 2, y = new Float64Array(x.length); for (let i = 0; i < x.length; i++) y[i] = (b * (x[i] - 2 * (x[i - 1] || 0) + (x[i - 2] || 0)) + 2 * c * (y[i - 1] || 0) - (1 - a) * (y[i - 2] || 0)) / (1 + a); return y; }, h = one(one(d, .54), 1.31), p = (l) => l.reduce((s, v) => s + v * v, 0); return p(h) / p(d); };
  const tune = (d) => { const o = []; for (let hz = 60; hz < 6000; hz *= 1.25) { let a = 0, b = 0; const w = 2 * Math.PI * hz / sr; for (let i = 0; i < d.length; i++) { a += d[i] * Math.cos(w * i); b += d[i] * Math.sin(w * i); } o.push(Math.log10(1e-3 + Math.hypot(a, b))); } return o; };   // its colour: how loud it is at each pitch
  for (const n of g.SOUND.names) { const l = []; for (let v = 0; v < (many[n] || 2); v++) { const d = g.SOUND.sample(n, v, sr); let top = 0; for (const x of d) { assert.ok(Number.isFinite(x), n); top = Math.max(top, Math.abs(x)); } assert.ok(top > .9 && top < 1.001, `${n} ${v}: as loud as every other`); assert.ok(d.length < sr * 3.1); assert.ok(d.slice(-60).every((x) => Math.abs(x) < .02), n + " ends quietly"); assert.ok(Math.abs(d.reduce((a, x) => a + x, 0) / d.length) < .02, n); l.push(d); }
    const s = share(l[0]); assert.ok(s < .34, `${n}: ${(s * 100).toFixed(0)} % above 5 kHz`); if (many[n]) { const f = l.map(tune); for (let i = 0; i < f.length; i++) for (let j = 0; j < i; j++) { const e = 20 * f[i].reduce((q, x, k) => q + Math.abs(x - f[j][k]), 0) / f[i].length; assert.ok(e > 2, `${n} ${i} sounds like ${j}: ${e.toFixed(1)} dB apart`); } } }
});
test("mood: silent, and in no trouble, where there is no sound", () => { assert.equal(g.SOUND.wake(), false); g.SOUND.ear(0, 1, 0, 0, 1, (x, y, z) => ({ key: "a", hall: 1, hard: true })); for (const k of ["till", "shut", "reel", "tear", "flap", "open", "close", "buzz", "hand", "step", "ding"]) g.SOUND[k](0, 0, 0, true); g.SOUND.hum(.8, 1, 1); g.SOUND.rest(); });
test("mood: the others type more quietly than Claude, the register is faint, the air a bit louder", () => {
  // a sound card that only notes what is joined to what, and how loud
  const E = load(), S = E.get("SOUND"), html = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), made = [], param = (v = 0) => ({ value: v, setTargetAtTime(x) { this.value = x; }, cancelScheduledValues() {}, setValueAtTime(x) { this.value = x; }, linearRampToValueAtTime(x) { this.value = x; } });
  const node = (kind) => { const n = { kind, to: [], connect(o) { n.to.push(o); return o; }, disconnect() {}, start() {}, stop() {} }; for (const k of ["gain", "frequency", "Q", "pan", "playbackRate", "threshold", "knee", "ratio", "attack", "release"]) n[k] = param(1); made.push(n); return n; };
  const card = { currentTime: 0, sampleRate: 8000, state: "running", destination: node("end"), createBuffer: (c, n, sr) => { const d = Array.from({ length: c }, () => new Float32Array(n)); return { length: n, duration: n / sr, getChannelData: (i) => d[i] }; } };
  for (const k of ["Gain", "DynamicsCompressor", "Convolver", "BiquadFilter", "BufferSource", "Oscillator", "StereoPanner"]) card["create" + k] = () => node(k);
  assert.ok(S.wake(card)); S.ear(0, 1, 0, 0, 1);
  const loud = (f) => { card.currentTime += 5; const n = made.length; f(); const s = made.slice(n).find((x) => x.kind === "BufferSource"); assert.ok(s, "it is heard"); for (const x of made.slice(n)) x.onended?.(); return s.to[0].gain.value; }, mean = (f) => { let a = 0; for (let i = 0; i < 300; i++) a += loud(f); return a / 300; };
  const k = mean(() => S.key(0, 1, 0, 3, false)) / mean(() => S.key(0, 1, 0, 3, true)); assert.ok(k > .36 && k < .44, "the others' keys: " + k.toFixed(2)); assert.ok(Math.abs(mean(() => S.key(0, 1, 0, 3, true)) - .49) < .03, "Claude's as before"); assert.match(html, /SOUND\.key\(p\.x, \.8, p\.z, p\.seed, p\.boss\)/);
  for (const [n, was] of [["till", .34], ["tear", .2], ["flap", .1], ["reel", .15], ["shut", .3]]) assert.ok(Math.abs(loud(() => S[n](0, 1, 0)) / was - .2) < .01, n + ": a fifth"); assert.ok(Math.abs(loud(() => S.shut(0, 1, 0, 1)) - .3) < .01, "a filing drawer shuts as before");
  const n = made.length; S.hum(1, 1, 0); const noise = made.slice(n).filter((x) => x.kind === "BufferSource"), way = (x) => x.kind === "Gain" && x.to.length ? x.gain.value * way(x.to[0]) : 1, out = S && made.find((x) => x.kind === "Gain" && x.to[0] === card.destination).gain.value;
  assert.equal(noise.length, 2); for (const [s, was] of [[noise[0], .8 * .03], [noise[1], .6 * .03]]) { const now = way(s.to[0]) / out / was; assert.ok(now > 1.4 && now < 1.6, "the air: " + now.toFixed(2)); }
  const motor = made.slice(n).find((x) => x.kind === "BiquadFilter").to[0].gain.value; assert.ok(Math.abs(motor - g.SOUND.motor) < 1e-9 && motor < .012, "the lift's motor clearly quieter than it was (.03)");
});
test("volume: a page turns at 15%, and those who are no agents make their other sounds at 70%", () => {
  const E = load(), S = E.get("SOUND"), html = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), made = [], param = (v = 0) => ({ value: v, setTargetAtTime() {}, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = (kind) => { const n = { kind, to: [], connect(o) { n.to.push(o); return o; }, disconnect() {}, start() {}, stop() {} }; for (const k of ["gain", "frequency", "Q", "pan", "playbackRate", "threshold", "knee", "ratio", "attack", "release"]) n[k] = param(1); made.push(n); return n; };
  const card = { currentTime: 0, sampleRate: 8000, state: "running", destination: node("end"), createBuffer: (c, n, sr) => { const d = Array.from({ length: c }, () => new Float32Array(n)); return { length: n, duration: n / sr, getChannelData: (i) => d[i] }; } };
  for (const k of ["Gain", "DynamicsCompressor", "Convolver", "BiquadFilter", "BufferSource", "Oscillator", "StereoPanner"]) card["create" + k] = () => node(k);
  assert.ok(S.wake(card)); S.ear(0, 1, 0, 0, 1);
  const loud = (who, f) => { card.currentTime += 5; const n = made.length; S.as(who, f); const s = made.slice(n).find((x) => x.kind === "BufferSource"); assert.ok(s, "it is heard"); for (const x of made.slice(n)) x.onended?.(); return s.to[0].gain.value; }, near = (a, b, what) => assert.ok(Math.abs(a - b) < .002, what + ": " + a);
  const boss = { boss: true }, sub = {};
  for (const who of [null, boss, sub, { role: "temp" }, { role: "clerk" }, { role: "post" }]) near(loud(who, () => S.page(0, 1, 0)), .26 * .15, "a page " + who?.role);
  for (const [k, was] of [["drawer", S.loud("drawer")], ["print", S.loud("print")], ["step", null]]) { const mean = (who) => { let a = 0; for (let i = 0; i < 300; i++) a += loud(who, () => S[k](0, 1, 0)); return a / 300; }, full = was == null ? mean(sub) : loud(sub, () => S[k](0, 1, 0)); if (was != null) near(loud(boss, () => S[k](0, 1, 0)), was, k); for (const role of ["temp", "clerk", "post"]) { const q = (was == null ? mean({ role }) : loud({ role }, () => S[k](0, 1, 0))) / full; assert.ok(was == null ? q > .64 && q < .76 : Math.abs(q - .7) < .01, k + " " + role + ": " + q); } if (was != null) near(loud(null, () => S[k](0, 1, 0)), was, "back to full"); }
  for (const way of ["SOUND.as(p, () => SOUND.key(", "SOUND.as(p, f)", "SOUND.as(p, () => SOUND.murmur(", "SOUND.as(by, "]) assert.ok(html.includes(way), way);
});
