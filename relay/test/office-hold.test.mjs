// What people in the office hold, and how they walk, in numbers: every picture is worked out with the page's own `officeShown` and `drawPerson`, and measured in metres.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFF_TALL, officeWorld, officeStep, officeState, officeDesks, officeMore, officePlan, officeWalls, officeShown, drawPerson, shaper})"), m = g.shaper(), V = 12, T0 = Date.now() / 1000 - 30, SIZE = g.OFF_TALL * .97;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
let nr = 0; const ev = (hook_event_name, at, more = {}) => ({ ts: T0 + at, event: { hook_event_name, ...more } }), ask = (at, prompt) => ev("UserPromptSubmit", at, { prompt }), file = (n) => ({ file_path: `/w/shop/${n}.js` });
const call = (tool_name, tool_input, at, secs, more = {}) => { const o = { tool_name, tool_input, tool_use_id: "h" + ++nr, ...more }; return [ev("PreToolUse", at, o), ev("PostToolUse", at + secs, { ...o, tool_response: {} })]; };
const session = (evs) => { const s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: "/w/shop", ...event, session_id: "a" } })); s.state = D.api.build(s); s.last = s.state.last; return s; };
// how far a point is from a triangle
function near(p, a, b, c) {
  const s = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]], d = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2], ab = s(b, a), ac = s(c, a), ap = s(p, a), at = (v, w) => Math.hypot(...ap.map((q, i) => q - ab[i] * v - ac[i] * w)), d1 = d(ab, ap), d2 = d(ac, ap); if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const bp = s(p, b), d3 = d(ab, bp), d4 = d(ac, bp); if (d3 >= 0 && d4 <= d3) return at(1, 0); const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3 || 1), 0); const cp = s(p, c), d5 = d(ab, cp), d6 = d(ac, cp); if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6 || 1)); const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const u = (d4 - d3) / (d4 - d3 + d5 - d6 || 1); return at(1 - u, u); } const k = 1 / (va + vb + vc); return at(vb * k, vc * k);
}
// one picture of one person: what is in the hands as it is drawn, how far the nearest palm is from it, and how deep it is in the body
function shoot(p, W, now, dt) {
  const o = g.officeShown(W, p, now), palms = []; let from = 0, within = null; m.clear(); p.fig.probe = (i, sh, el, h, H, inn) => { from = m.n; within = inn; palms[i] = [0, 1, 2].map((k) => h[k] + H.Z[k] * .07 - H.Y[k] * .02); };
  const q = g.drawPerson(m, { ...o, now, dt, fade: 1, calm: false, detail: 1 }), F = p.fig, S = o.size * F.look.tall, x0 = p.x + F.rx + F.sx * S, z0 = p.z + F.rz + F.sz * S, c = Math.cos(q.yaw), n = Math.sin(q.yaw), r = { act: o.act, kind: F.thing || null, at: q.thing.slice(), hip: q.hip[1], solid: 0, hand: 9, deep: 0 }; if (!r.kind) return r;
  const v = []; for (let i = from; i < m.n; i++) if (m.d[i * V + 9] !== 2) v.push([m.d[i * V], m.d[i * V + 1], m.d[i * V + 2]]); r.solid = v.length / 3;
  for (const h of palms) { const X = h[0] * S, Z = h[2] * S, w = [x0 + X * c + Z * n, h[1] * S, z0 - X * n + Z * c]; for (let i = 0; i + 2 < v.length; i += 3) r.hand = Math.min(r.hand, near(w, v[i], v[i + 1], v[i + 2])); }
  for (const a of v) { const dx = (a[0] - x0) / S, dz = (a[2] - z0) / S; r.deep = Math.max(r.deep, within([dx * c - dz * n, a[1] / S, dx * n + dz * c], 0)); } return r;
}
function play(evs, secs, see, fps = 20) {
  const W = g.officeWorld(), dt = 1 / fps; let P = null, sig = "", s = null, had = -1;
  for (let i = 0; i < secs * fps; i++) { const t = T0 + i * dt, now = evs.filter((e) => e.ts <= t); if (now.length !== had) { had = now.length; s = session(now); } if (!s.events.length) continue; const d = g.officeState(s, t), desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length), key = desks.n + JSON.stringify(more); if (sig !== key) { sig = key; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); } g.officeStep(W, P, [{ d, desks }], t, 100 + i * dt, dt, false, null); see(W, i * dt, 100 + i * dt, dt); }
}
const sub = { agent_id: "s1", agent_type: "Explore" };
const DAY = [ev("SessionStart", 0), ask(1, "fix the cart"), ...call("Bash", { command: "npm test" }, 3, 2), ...call("Bash", { command: "cargo build" }, 5, 2), ...call("Read", file("a"), 12, .5), ...call("Grep", { pattern: "x" }, 16, 1), ev("SubagentStart", 20, sub), ...call("Read", file("b"), 45, .5, sub), ...call("Edit", { ...file("a"), old_string: "x", new_string: "y" }, 60, 1), ...call("Bash", { command: "git commit -m 'x y'" }, 70, 1)];
// where a thing may begin or end to be in somebody's hands: at the place it stands or lies, or from hand to hand
const PICK = new Set(["grab", "reach", "copy", "pick", "pull", "dial", "answer", "phone", "sip", "sitsip"]), LAY = new Set(["drop", "put", "shelve", "file", "toss", "dial", "answer", "phone", "hang", "sip", "sitsip"]);

test("hold: whatever is carried is there in every picture, once, at the hand, outside the body, and only a hand or a surface gives and takes it", () => {
  const was = new Map(), kinds = new Set(); const laid = [], taken = []; let frames = 0;
  play(DAY, 150, (W, t, now, dt) => {
    const all = []; for (const p of W.men.values()) all.push([p, shoot(p, W, now, dt)]);
    const staff = W.staff.get("a");
    for (const paper of staff.papers) if (!laid.includes(paper)) laid.push(paper);
    for (const paper of staff.sheaf) if (!taken.includes(paper)) taken.push(paper);
    for (const [p, r] of all) {
      assert.ok(r.act !== "give" && r.act !== "accept", "deliveries use the desk");
      if (p.boss && p.plan[0]?.deskTake) assert.ok(p.sit && !p.way && r.hip < .56, "the boss picks up seated");
      const b = was.get(p.key), say = `${t.toFixed(2)} s, ${p.key}, ${r.act}, ${r.kind}`; was.set(p.key, { ...r, hid: p.hid }); if (p.hid) continue;   // in the shut cabin
      if (r.kind) { frames++; kinds.add(r.kind); assert.ok(r.solid >= 2, say + ": nothing is drawn"); assert.ok(r.hand < .075, `${say}: ${r.hand.toFixed(3)} m from the hand`); assert.ok(r.deep < .02, `${say}: ${r.deep.toFixed(3)} m in the body`); }
      if (!b || b.hid) continue; if (b.kind && b.kind === r.kind && r.kind !== "phone") assert.ok(dist(b.at, r.at) / dt < 4.6, `${say}: ${(dist(b.at, r.at) / dt).toFixed(1)} m/s`);
      if (r.kind && !b.kind && r.act !== "accept") assert.ok(PICK.has(r.act), say + ": from nowhere"); if (!r.kind && b.kind && !LAY.has(b.act) && b.act !== "give") assert.ok(b.act === "stand" && r.act === "accept", `${say}: gone, after ${b.act}`);
    }
  });
  assert.ok(laid.length >= 2, laid.length + " papers left on the desk"); assert.deepEqual(taken, laid); assert.ok(frames > 1500, frames + " pictures"); for (const k of ["paper", "stack", "book", "folder", "parcel"]) assert.ok(kinds.has(k), k + " was never carried: " + [...kinds]);
});
const person = (o, path, secs, see, fps = 60) => { const fig = {}, hands = [], dt = 1 / fps; let x = 0, z = 0, face = 0, walk = 0; fig.probe = (i, sh, el, h) => { hands[i] = [...h]; }; for (let i = 0; i < secs * fps; i++) { const t = i * dt, [v, w] = path(t); face += w * dt; x += Math.sin(face) * v * dt; z += Math.cos(face) * v * dt; walk += v * dt; m.clear(); const q = g.drawPerson(m, { x, y: 0, z, face, act: "stand", since: t, now: 9 + t, dt, walk: v > 0 ? walk : null, down: null, pace: v || 1.2, carry: null, fig, seed: 3, kind: "sub", size: SIZE, fade: 1, calm: false, detail: 2, fail: 0, ...o }); see({ t, v, x, z, q, hands, dt, feet: fig.feet.map((f) => ({ x: f.x, z: f.z, down: !f.up && !f.skip && f.y < 1e-3 && f.lift < .01, along: (f.x - x) * Math.sin(q.yaw) + (f.z - z) * Math.cos(q.yaw), aside: (f.x - x) * Math.cos(q.yaw) - (f.z - z) * Math.sin(q.yaw) })) }); } };
test("walk: a standing foot does not slide, legs stay under the body, arms swing against the legs, a carrying arm does not swing, and nobody changes size", () => {
  const go = (a, b, t) => t > a && t < b; for (const v of [.9, 1.4, 2.2]) for (const [name, turn, secs] of [["straight", 0, .4], ["corner", Math.PI / 2, .4], ["about", Math.PI, .2]]) {
    let was = null; const pairs = [], heads = []; person({}, (t) => go(1, 5, t) ? [v, go(3, 3 + secs, t) ? turn / secs : 0] : [0, 0], 7, (f) => {
      const say = `${name} at ${v} m/s, ${f.t.toFixed(2)} s`; if (was && f.t > .2) for (const k of [0, 1]) if (f.feet[k].down && was.feet[k].down) { const s = Math.hypot(f.feet[k].x - was.feet[k].x, f.feet[k].z - was.feet[k].z) / f.dt; assert.ok(s < .02, `${say}: a foot slides ${s.toFixed(2)} m/s`); }
      assert.ok(Math.abs(f.feet[0].along + f.feet[1].along) / 2 < .24 && Math.abs(f.feet[0].aside + f.feet[1].aside) / 2 < .24, say + ": the legs are not under the body"); if (go(2, 2.95, f.t)) pairs.push([f.feet[0].along - f.feet[1].along, f.hands[0][2] - f.hands[1][2]]); heads.push(f.q.head[1]); was = { feet: f.feet }; });
    const mean = (i) => pairs.reduce((a, p) => a + p[i], 0) / pairs.length, A = mean(0), B = mean(1), c = pairs.reduce((a, p) => a + (p[0] - A) * (p[1] - B), 0) / Math.sqrt(pairs.reduce((a, p) => a + (p[0] - A) ** 2, 0) * pairs.reduce((a, p) => a + (p[1] - B) ** 2, 0)); assert.ok(c < -.9, `${name}: arms with the legs (${c.toFixed(2)})`); assert.ok(Math.max(...heads) - Math.min(...heads) < .09, "size");
  }
  for (const [carry, n] of [["stack", 5], ["folder", 1], ["book", 1], ["parcel", 1], ["paper", 1]]) { const lo = [9, 9], hi = [-9, -9]; person({ carry, n }, (t) => t > 1 ? [1.4, 0] : [0, 0], 5, (f) => { if (f.t > 2) for (const i of [0, 1]) { lo[i] = Math.min(lo[i], f.hands[i][2]); hi[i] = Math.max(hi[i], f.hands[i][2]); } }); const least = Math.min(hi[0] - lo[0], hi[1] - lo[1]); assert.ok(least < .05, `${carry}: ${least.toFixed(3)} m`); }
});

test("ten simultaneous desk deliveries wait through a call and are taken once in FIFO order", () => {
  const papers = Array.from({ length: 10 }, (_, i) => ({ n: 1, says: [{ what: "test", say: String(i) }] }));
  const taken = [];
  let sent = false, heldForCall = 0;
  let last;
  play([ev("SessionStart", 0), ask(1, "check the cart"), ...call("Grep", { pattern: "cart" }, 12, 1)], 130, (W) => {
    const boss = W.men.get("a|main"), q = W.staff.get("a");
    last = q;
    if (!sent && boss.call?.from === "desk") {
      q.papers.push(...papers);
      q.inbox.push(...papers.map(paper => ({ kind: "paper", paper })));
      sent = true;
    }
    if (!sent) return;
    if (boss.call?.from === "desk" && taken.length === 0) {
      assert.deepEqual(Array.from(q.papers), papers);
      heldForCall++;
    }
    const paper = q.sheaf[0];
    if (paper && papers.includes(paper) && taken.at(-1) !== paper) {
      assert.ok(boss.sit && boss.down === 1);
      assert.ok(!q.papers.includes(paper));
      taken.push(paper);
    }
  });
  assert.ok(heldForCall > 15);
  assert.deepEqual(taken, papers);
  assert.equal(last.inbox.length, 0);
});
