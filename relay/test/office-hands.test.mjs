// What hands do at the desks of the office: every stroke meets a key, a patch of figures of the screen changes with it, and paper is read, crumpled, thrown, laid down and taken up.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const D = load(), g = D.get("({ OROOM, OFF_TURN, OKEYS, CAP, CAPS, OFF_TALL, TYPE_LONG, FIELD, strokes, struckBy, capsDown, fieldAt, fieldLit, clusterOf, drawPerson, keyHit, furnish, stir, shaper, officePlan, officeWalls, PERSON_ACTS, PERSON_CUES, PERSON_SEATED })"), m = g.shaper(), KINDS = ["boss", "sub"], size = (kind) => g.OFF_TALL * (kind === "boss" ? 1.03 : .97);
const inCaps = (kind, p) => { const id = kind === "boss" ? "boss" : "desk", [a, y, b, yaw] = g.OKEYS[id], c = Math.cos(yaw), s = Math.sin(yaw), dx = p[0] - a, dz = p[2] - b, x = dx * c - dz * s, z = dx * s + dz * c; return [x, p[1] - y - (.08 - z) * .1, z]; };   // a place of the room seen from its keyboard, height over the slope
const sitting = (kind) => { const s = g.OROOM[kind === "boss" ? "boss" : "desk"].spots[0]; return { x: s.a, z: s.b, face: s.face, down: 1 }; }, base = { y: 0, walk: null, pace: 0, carry: null, fade: 1, calm: false, detail: 2, fail: 0 };
const film = (o, secs, see, fps = 60, from = 0) => { const fig = {}; for (let i = 0; i <= secs * fps; i++) { const since = from + i / fps; m.clear(); see(g.drawPerson(m, { ...base, now: 50 + since, dt: 1 / fps, fig, size: size(o.kind), since, ...o }), since, fig); } };

test("hands: at every stroke the finger that strikes stands on its key, and no finger ever goes through the keyboard", () => {
  let all = 0, worst = 0, low = 9; const cols = new Set(), fingers = new Set();
  for (const kind of KINDS) for (let seed = 1; seed <= 16; seed++) film({ kind, seed, act: "type", ...sitting(kind) }, 26, (q, since) => {
    if (since < 1.6) return; const { list, t, i, n } = g.strokes(seed, since), tips = q.tips.map((p) => inCaps(kind, p)), last = list[i - 1];
    tips.forEach((p, k) => { if (Math.abs(p[0]) > .24 || Math.abs(p[2]) > .09) return; const down = g.capsDown(seed, since), over = g.CAPS.findIndex((c) => Math.abs(p[0] - c.x) < c.w / 2 && Math.abs(p[2] - c.z) < c.d / 2), top = over < 0 ? .03 : g.CAP.top - (down.get(over) || 0); low = Math.min(low, p[1] - top); assert.ok(p[1] > top - .0012, `${kind} ${seed} at ${since.toFixed(2)} s: finger ${k} is ${((top - p[1]) * 1000).toFixed(1)} mm in the keyboard`); });
    if (last && t - last.t < 1 / 60 - 1e-6) { const c = g.CAPS[last.k], p = tips[last.h * 5 + last.g], off = Math.max(Math.abs(p[0] - c.x) - c.w / 2, Math.abs(p[2] - c.z) - c.d / 2, 0), up = p[1] - (g.CAP.top - g.CAP.down); worst = Math.max(worst, off, Math.abs(up)); all++; cols.add(last.k); fingers.add(last.h * 5 + last.g); assert.ok(off < .001 && Math.abs(up) < .003, `${kind} ${seed}, stroke ${n}: ${(off * 1000).toFixed(1)} mm beside its key, ${(up * 1000).toFixed(1)} mm over it`); }
  }); assert.ok(all > 3000, `${all} strokes`); assert.ok(cols.size > 30, `${cols.size} different keys`); assert.ok(fingers.size > 8, `${fingers.size} fingers at work`);
});
test("hands: a struck key goes down a few millimetres under the finger and comes up again, and hands never jump", () => {
  for (let seed = 1; seed < 17; seed++) { const { list } = g.strokes(seed, 0); for (const q of list) { assert.ok(Math.abs(g.capsDown(seed, q.t).get(q.k) - g.CAP.down) < 1e-6); assert.ok(q.t < g.TYPE_LONG - 1); } for (const h of [0, 1]) { const l = list.filter((q) => q.h === h); for (let i = 1; i < l.length; i++) assert.ok(l[i].t - l[i - 1].t > .15, "time to get from key to key"); } assert.equal(g.capsDown(seed, .5).size, 0); const n = list.length / g.TYPE_LONG; assert.ok(n > 3 && n < 8, `${n.toFixed(1)} strokes a second`); }
  assert.ok(g.CAP.down >= .002 && g.CAP.down < .006);
  for (const kind of KINDS) { let was = null, fast = 0; film({ kind, seed: 5, act: "type", ...sitting(kind) }, 50, (q) => { if (was) fast = Math.max(fast, Math.hypot(...q.hand.map((v, i) => v - was[i])) * 60); was = q.hand.slice(); }); assert.ok(fast > .1 && fast < 2.4, `${kind}: ${fast.toFixed(2)} m/s`); }
});
test("hands: what is heard and what the screen shows is that same stroke, and a patch changes with each", () => {
  const fig = {}; let hits = 0; for (let i = 0; i < 60 * 30; i++) { const since = i / 60; if (g.keyHit({ act: "type", since, seed: 9, fig, walk: null, calm: false })) { hits++; const q = g.strokes(9, since); assert.equal(fig.key, q.list[(q.i || q.list.length) - 1].kind); } } assert.equal(hits, g.strokes(9, (60 * 30 - 1) / 60).n); assert.ok(!g.keyHit({ act: "type", since: 3, seed: 9, fig, calm: true }));
  for (const seed of [2, 77]) { let was = [...g.fieldAt(seed, 0).d]; const seen = new Set(); for (let n = 1; n < 400; n++) { const F = g.fieldAt(seed, n), ch = [...F.d].map((v, i) => v !== was[i] ? i : -1).filter((i) => i >= 0); assert.ok(ch.length >= 4 && ch.length <= 12); was = [...F.d]; ch.forEach(i => seen.add(i)); } assert.ok(seen.size > g.FIELD.cols * g.FIELD.rows * .8, "all over the field"); assert.deepEqual([...g.fieldAt(seed, 20).d], [...g.fieldAt(seed, 20).d]); g.fieldAt(seed, 300); const a = [...g.fieldAt(seed, 120).d]; g.fieldAt(seed, 7); assert.deepEqual([...g.fieldAt(seed, 120).d], a, "the same after the same strokes"); }
});
test("hands: clusters of figures light up, in shapes without straight edges, wander and give way to others", () => {
  const { cols, rows, slots } = g.FIELD; for (const seed of [1, 8, 4711]) { let was = null, few = 9, many = 0; const at = new Set(); for (let t = 0; t < 60; t += .25) { const l = g.fieldLit(seed, t), on = [...l].filter((v) => v > .05).length; few = Math.min(few, on); many = Math.max(many, on); l.forEach((v, i) => { assert.ok(v >= 0 && v <= 1); if (v > .4) at.add(i); if (was) assert.ok(Math.abs(v - was[i]) < .75, "softly"); }); was = l; } assert.ok(many > 10 && many < cols * rows * .5, `${few} to ${many} are lit`); assert.ok(at.size > cols * rows * .5, "they come everywhere"); assert.deepEqual([...g.fieldLit(seed, 12.5)], [...g.fieldLit(seed, 12.5)]);
    for (let j = 0; j < slots; j++) for (let r = 0; r < 12; r++) { const { way, size } = g.clusterOf(seed, j, r); for (let i = 0; i + size <= way.length; i++) { const c = way.slice(i, i + size), xs = c.map((v) => v % cols), ys = c.map((v) => Math.floor(v / cols)), box = (Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1); assert.equal(new Set(c).size, size); assert.ok(box > size, "not a block"); } for (let i = 1; i < way.length; i++) assert.ok(way.slice(0, i).some((v) => Math.abs(v % cols - way[i] % cols) + Math.abs(Math.floor(v / cols) - Math.floor(way[i] / cols)) === 1), "in one piece"); } }
});
test("hands: read, crumpled, and thrown into the bin that stands beside the desk", () => {
  const [ba, bb] = g.OROOM.boss.bin, K = g.OROOM.boss.desk; assert.ok(ba > 0 && ba < K.a1 + .1 && bb > K.b1 && bb < 3.66, "beside the chair, out of the way to it"); assert.ok(g.PERSON_SEATED.has("skim") && g.PERSON_SEATED.has("toss") && !g.PERSON_SEATED.has("drop"));
  for (const carry of ["paper", "stack"]) for (let seed = 1; seed < 9; seed++) { let was = null, end = null, held = 0; film({ kind: "boss", seed, act: "skim", carry, n: 4, ...sitting("boss") }, 12, (q) => { assert.ok(q.holds || !held); held = held || q.holds; assert.ok(q.thing[1] > K.top + .07, "over the desk: " + q.thing[1].toFixed(2)); }); film({ kind: "boss", seed, act: "toss", carry, n: 4, ...sitting("boss") }, 1.8, (q, t) => { if (t > .3 && t < 1.44) { if (was) assert.ok(Math.hypot(...q.thing.map((v, i) => v - was[i])) * 60 < 6, `at ${t.toFixed(2)} s it jumps`); was = q.thing.slice(); if (t > .95) end = was; } assert.equal(q.holds, t > .1 && t < .9 ? true : q.holds); if (t > .92) assert.ok(!q.holds); }); assert.ok(Math.hypot(end[0] - ba, end[2] - bb) < .09 && end[1] < .5, `it lands at ${end.map((v) => v.toFixed(2))}`); }
  const count = (binned) => { const q = g.shaper(); g.stir(q, "boss", (p) => p, { more: 0, busy: 1, live: true, binned }, 5, false); return q.n; }, per = (count(5) - count(0)) / 5; assert.ok(per > 10); assert.equal(count(9) - count(0), 9 * per); assert.equal(count(10) - count(0), per, "full: somebody has emptied it"); assert.equal(count(undefined), count(0));
});
test("hands: laid on the desk and taken up from there, where one is told to", () => {
  for (const kind of ["temp", "clerk", "boss", "post"]) for (const [carry, n] of [["paper"], ["stack", 3], ["book"], ["book", 5], ["folder"]]) for (const hand of [undefined, [-.15, .775, .6], [.12, .775, .58]]) for (const act of ["drop", "grab"]) { let at = null; film({ kind, seed: 3, act, carry, n, hand, x: 0, z: 0, face: 0 }, 1.5, (q, t) => { if (act === "drop" ? t < g.OFF_TURN.drop - .03 : t > g.OFF_TURN.grab + .03) { assert.ok(q.holds, `${act} ${carry} at ${t.toFixed(2)}`); at = at && act === "grab" ? at : q.thing.slice(); } else if (act === "drop" ? t > g.OFF_TURN.drop + .03 : t < g.OFF_TURN.grab - .03) assert.ok(!q.holds); }); const to = hand || [0, .78, .6]; assert.ok(Math.hypot(at[0] - to[0], at[1] - to[1], at[2] - to[2]) < .09, `${kind} ${act} ${carry} ${n}: ${at.map((v) => v.toFixed(2))}, asked for ${to}`); assert.ok(at[1] > .77); }
});
test("hands: who runs errands and who keeps the books are told apart from the boss and the subagents, near and from far above", () => {
  const seen = (kind, seed, detail) => { m.clear(); g.drawPerson(m, { ...base, kind, seed, act: "stand", since: 1, now: 1, dt: .016, x: 0, z: 0, face: 0, size: .9, detail }); const c = new Map(); let low = 0; for (let i = 0; i < m.n; i += 3) { const v = (j, k) => m.d[(i + j) * 12 + k]; if (v(0, 9) || v(0, 4) < .15) continue; const a = Math.abs((v(1, 0) - v(0, 0)) * (v(2, 2) - v(0, 2)) - (v(1, 2) - v(0, 2)) * (v(2, 0) - v(0, 0))), y = (v(0, 1) + v(1, 1) + v(2, 1)) / 3; if (y > .8) for (let k = 0; k < 3; k++) c.set(k, (c.get(k) || 0) + a * v(0, 6 + k)); if (y > .8) low += a; } return [0, 1, 2].map((k) => c.get(k) / low); };
  const avg = (kind, d) => { const s = [0, 0, 0]; for (let i = 1; i <= 24; i++) seen(kind, i, d).forEach((v, k) => { s[k] += v / 24; }); return s; }; for (const d of [0, 1, 2]) { const A = Object.fromEntries(["boss", "sub", "temp", "clerk"].map((k) => [k, avg(k, d)])); for (const a in A) for (const b in A) if (a < b) assert.ok(Math.hypot(...A[a].map((v, i) => v - A[b][i])) > .06, `${a} and ${b} look alike from above at detail ${d}: ${A[a].map((v) => v.toFixed(2))} ${A[b].map((v) => v.toFixed(2))}`); for (const k in A) assert.ok(A[k][1] >= A[k][0] - .01 && A[k][1] >= A[k][2] - .02, k + " stays in the greens"); }
  const fig = {}; for (const kind of ["sub", "temp", "clerk", "post"]) { g.drawPerson(m, { ...base, kind, seed: 4, act: "stand", since: 1, now: 1, dt: .016, x: 0, z: 0, face: 0, size: .9, fig }); assert.equal(fig.look.kind, kind); }
});
test("hands: nothing at the desks lies in one plane with something else while somebody types", () => {
  for (const [id, seed] of [["boss", 3], ["desk", 4]]) { const t = g.strokes(seed, 0).list[12].t, q = g.shaper(), info = { more: 0, files: 9, busy: 1, live: true, seed, typing: [seed, t], binned: 9, sit: new Set([0]) }; g.furnish(q, id, (p) => p, info, { block() {}, sign: () => [0, 0, 1, 1] }); g.stir(q, id, (p) => p, info, 5, false); const f = fights({ d: q.d, n: q.n }, { skip: (k) => k === 2 }); assert.equal(f.length, 0, `${id}: ${f.length}, the first ${JSON.stringify(f[0])}`); }
});

test("seated desk reaches move the shoulders and head with fixed hips and arm lengths", () => {
  for (const kind of ["boss", "sub", "temp"]) for (const act of ["drop", "grab"]) {
    let firstHip, firstHead, lean = 0, end;
    const fig = { probe(i, shoulder, elbow, wrist) {
      const length = (a, b) => Math.hypot(...a.map((x, j) => x - b[j]));
      assert.ok(Math.abs(length(shoulder, elbow) - .285) < .001);
      assert.ok(Math.abs(length(elbow, wrist) - .255) < .001);
    } };
    film({ kind, seed: 3, act, carry: "paper", hand: [-.37, .775, .58],
      x: 0, z: 0, face: 0, down: 1, fig }, 1.8, (body) => {
      firstHip ??= [...body.hip];
      firstHead ??= body.head[2];
      assert.ok(Math.hypot(...body.hip.map((x, j) => x - firstHip[j])) < .012);
      lean = Math.max(lean, body.head[2] - firstHead);
      end = body.head[2];
    });
    assert.ok(lean > .06, kind + " " + act);
    assert.ok(Math.abs(end - firstHead) < .06, kind + " sits upright again");
  }
});

test("thinking hands meet the chin and the desk while the rolling fingers clear the keyboard", () => {
  const { contemplationTable, frameAt } = D.get("({contemplationTable, frameAt})");
  const room = { id: "boss", f: frameAt(0, 0, 0, 0) };
  const seated = sitting("boss"), o = { ...seated, at: { i: 0 } };
  const thinkDesk = contemplationTable(o, room), y = g.OROOM.boss.desk.top;
  let rolling = 0, chin = 0;
  film({ ...o, thinkDesk, kind: "boss", seed: 3, act: "think" }, 17, (q, time) => {
    const left = q.tips[0];
    if (time > .5 && Math.abs(left[1] - y) < .022) rolling++;
    if (time > 1 && time < 8 && Math.hypot(...q.tips[5].map((v, i) => v - q.head[i])) < .12) chin++;
    for (const tip of q.tips) {
      const [x, h, z] = inCaps("boss", tip);
      if (Math.abs(x) < .24 && Math.abs(z) < .09) assert.ok(h > .025);
    }
  });
  assert.ok(rolling > 500 && chin > 300);
});
