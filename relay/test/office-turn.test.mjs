// When Claude has finished a turn: two seconds of steady red light, clocks that race, a ceiling that shakes and dust. Then nothing of it is left.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ TURN_END, turnAt, turnStart, turnFast, turnShake, turnDust, officeReds, officeDust, OFFICE, SOUND, shaper, OV, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore })"), T0 = Date.now() / 1000 - 200;
const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } });
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], stop = (ts) => ev("Stop", ts), ask = (ts) => ev("UserPromptSubmit", ts, { prompt: "and the footer" });

// the page's own steps over real events. Gives the moments at which one began, and how often it was heard
function play(evs, secs, { calm = false, from = 0, late = 0, see = () => {} } = {}) {
  const W = g.officeWorld(), began = []; let P = null, sig = "", heard = 0, last = null;
  for (let i = 0; i * .1 < secs; i++) {
    const t = T0 + from + i * .1, now = 100 + i * .1, s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.filter((e) => e.ts <= t); s.state = D.api.build(s); s.last = Math.max(s.state.last || 0, Date.now() / 1000 - 5);
    let d = g.officeState(s, t); if (i * .1 < late) d = { ...d, mode: "load", subs: [], crew: [], tasks: [], given: null, answered: null }; const desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length), q = desks.n + JSON.stringify(more);
    if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, [{ d, desks }], t, now, .1, calm); const r = W.reds.get("a"); if (r != null && r !== last) began.push(+(t - T0).toFixed(1)); last = r ?? null; heard += W.sounds.filter((x) => x[0] === "quake").length; see(W, P, now);
  }
  return { W, P, began, heard };
}

test("turn: it lasts two seconds, and then there is nothing at all", () => {
  assert.equal(g.TURN_END.secs, 2); assert.equal(g.TURN_END.fast, 230); assert.equal(g.turnAt(undefined, 5), null); assert.equal(g.turnAt(10, 9.9), null); assert.equal(g.turnAt(10, 12), null); assert.equal(g.turnAt(10, 500), null);
  // steady: once up, once down, and nothing between
  let ups = 0, downs = 0, was = 0; for (let i = 0; i <= 2100; i++) { const q = g.turnAt(10, 10 + i / 1000), k = q ? q.k : 0; if (k > was) ups += was < .5 && k >= .5; if (k < was) downs += was >= .5 && k < .5; if (i > 200 && i < 1850) assert.equal(k, 1); was = k; } assert.equal(ups, 1); assert.equal(downs, 1);
});
test("turn: the end of Claude's turn starts it once, with one sound; a subagent's end never does", () => {
  const evs = [...start, ev("SubagentStart", T0 + 3, { agent_id: "x", agent_type: "Explore" }), ev("SubagentStop", T0 + 9, { agent_id: "x" }), stop(T0 + 20)], q = play(evs, 40); assert.equal(q.began.length, 1); assert.ok(Math.abs(q.began[0] - 20) < .3, "" + q.began); assert.equal(q.heard, 1);
  assert.equal(play(evs.slice(0, -1), 40).began.length, 0);
});
test("turn: two that end close together are one, a later one is a new one", () => {
  assert.deepEqual(play([...start, stop(T0 + 10), ask(T0 + 11), stop(T0 + 13)], 30).began.length, 1);
  assert.deepEqual(play([...start, stop(T0 + 10), ask(T0 + 14), stop(T0 + 25)], 40).began.length, 2);
  const W = { reds: new Map() }; assert.ok(g.turnStart(W, "a", 100, 100, 5)); assert.ok(!g.turnStart(W, "a", 101, 101, 6)); assert.equal(W.reds.get("a"), 5, "it neither begins again nor lasts longer"); assert.ok(g.turnStart(W, "b", 101, 101, 6), "another office has its own"); assert.ok(!g.turnStart(W, "c", 100, 120, 25), "one that ended long ago is over");
});
test("turn: opening the page, or events that come later, start none", () => {
  const evs = [...start, stop(T0 + 10)]; assert.equal(play(evs, 10, { from: 11 }).began.length, 0); assert.equal(play(evs, 10, { from: 8, late: 4 }).began.length, 0);
});
test("turn: with reduced motion the light and the clocks stay, and nothing shakes, falls or is heard", () => {
  const { W, P, began, heard } = play([...start, stop(T0 + 10)], 11, { calm: true }); assert.equal(began.length, 1); assert.equal(heard, 0); const [q] = g.officeReds(W, P, W.reds.get("a") + 1, [0, 0, 0], true); assert.equal(q.k, 1); assert.ok(q.shake.every((v) => !v));
});
test("turn: the clocks run 230 times as fast, and are right again at once", () => {
  const W = { reds: new Map([["a", 10]]) }; for (const e of [.5, 1, 1.9]) assert.ok(Math.abs(g.turnFast(W, "a", 10 + e) + e - 230 * e) < 1e-6); assert.equal(g.turnFast(W, "a", 12), 0); assert.equal(g.turnFast(W, "b", 11), 0);
});
test("turn: the ceiling only gives way downwards, by less than four centimetres, and really moves", () => {
  const seen = []; for (let e = 0; e < 2; e += .005) { const [a, b, c] = g.turnShake({ e, k: 1 }); assert.ok(a - Math.abs(b) - Math.abs(c) >= -1e-9, "never up"); assert.ok(a + Math.abs(b) + Math.abs(c) < .04); seen.push(a); } assert.ok(Math.max(...seen) - Math.min(...seen) > .01); assert.ok(g.turnShake({ e: 1, k: 0 }).every((v) => !v));
});
test("turn: the dust falls, and only falls, inside its square and under the ceiling", () => {
  let n = 0; for (let i = 0; i < 40; i++) for (let j = 0; j < 10; j++) { let was = null; assert.equal(g.turnDust(i, j, 0, 0), null); for (let e = .01; e < 2; e += .05) { const p = g.turnDust(i, j, 0, e); if (!p) continue; n++; assert.ok(p[1] > 0 && p[1] < g.OFFICE.high - g.TURN_END.drop); if (was != null) assert.ok(p[1] < was); was = p[1]; assert.ok(p[0] > -.06 && p[0] < 1.06 && p[2] > -.06 && p[2] < 1.06); assert.ok(p[3] < .01, "small"); } } assert.ok(n > 3000);
});
test("turn: dust is drawn on foot and from above, never too much, and only in that office", () => {
  const { W, P } = play([...start, stop(T0 + 5)], 6), S = P.by.get("a"), now = W.reds.get("a") + 1.2, [x, z] = S.F.at(0, 6); for (const foot of [true, false]) { const M = g.shaper(), l = g.officeReds(W, P, now, [x, 1.6, z], false); g.officeDust(M, l, [x, 1.6, z], [1, 0, 0], [0, 1, 0], foot, false); assert.ok(M.n > 300 && M.n < 9000, "" + M.n); for (let i = 0; i < M.n; i++) { const a = M.d[i * g.OV], c = M.d[i * g.OV + 2]; assert.ok(a > S.box[0] - .1 && a < S.box[2] + .1 && c > S.box[1] - .1 && c < S.box[3] + .1); } }
  assert.equal(g.officeReds(W, P, now + 1, [x, 1.6, z], false).length, 0);
});
