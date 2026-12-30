// The hollow rewards: a certificate or one balloon for a subagent that ended by itself. Small, short, never piling up.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ officeHonourStep, officeHonour, honourKind, honourAct, drawHonour, OFF_HONOUR, PERSON_ACTS, SOUND, shaper, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore })"), T0 = Date.now() / 1000 - 30;
const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } });
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })];

// the page's own steps over real events
function play(evs, secs, see, calm = false) {
  const W = g.officeWorld(); let P = null, sig = "";
  for (let i = 0; i * .1 < secs; i++) {
    const t = T0 + i * .1, s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.filter((e) => e.ts <= t); s.state = D.api.build(s); s.last = s.state.last;
    const d = g.officeState(s, t), desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length), q = desks.n + JSON.stringify(more);
    if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, [{ d, desks }], t, 100 + i * .1, .1, calm); see(W, t, 100 + i * .1);
  }
}
// the step alone: made-up states, and people who have nothing left to do
const person = (id) => ({ key: "a|" + id, sid: "a", x: 0, z: 0, brought: true, there: true, plan: [], at: { r: {} } });
const sub = (id, more = {}) => ({ id, ended: null, good: false, task: "look round", ...more });
function steps(ids) { const W = g.officeWorld(); for (const id of ids) W.men.set("a|" + id, person(id)); return W; }
const at = (W, subs, t, { jump = false, calm = false } = {}) => g.officeHonourStep(W, [{ d: { id: "a", subs } }], t, t, jump, calm);
const running = (W) => W.honours.get("a")?.on, waiting = (W) => W.honours.get("a")?.due.length || 0;

test("rewards: a subagent that ended by itself gets one, a few seconds long, with one quiet sound, and nothing stays behind", () => {
  const evs = [...start, ev("SubagentStart", T0 + 3, { agent_id: "x", agent_type: "Explore" }), ev("SubagentStop", T0 + 9, { agent_id: "x" })];
  const seen = []; let sounds = 0, last = null, W0;
  play(evs, 90, (W, t, now) => { W0 = W; const q = W.honours.get("a")?.on; if (q) { if (!seen.length || seen.at(-1).t0 !== q.t0) seen.push({ ...q, until: now }); seen.at(-1).until = now; const p = W.men.get(q.key); assert.ok(p && !p.way, "the one it is for stands or sits still"); } last = q; sounds += W.sounds.filter((s) => s[0] === "honour").length; });
  assert.equal(seen.length, 1); assert.equal(seen[0].id, "x"); assert.ok(seen[0].until - seen[0].t0 >= 3 && seen[0].until - seen[0].t0 <= 5); assert.equal(sounds, 1);
  assert.equal(last, null); assert.equal(waiting(W0), 0);
  assert.ok(g.SOUND.loud("honour") < .1, "very quiet");
});
test("rewards: who failed or was stopped gets none", () => {
  const W = steps(["x", "y"]); at(W, [sub("x"), sub("y")], 1000);
  for (let i = 1; i < 200; i++) at(W, [sub("x", { ended: 1000.5, good: false }), sub("y", { ended: 1000.5, good: false })], 1000 + i * .5);
  assert.equal(running(W), null); assert.equal(waiting(W), 0);
});
test("rewards: never two at once, and ten at once do not pile up", () => {
  const ids = Array.from({ length: 10 }, (_, i) => "s" + i), W = steps(ids); at(W, ids.map((id) => sub(id)), 1000);
  const done = ids.map((id) => sub(id, { ended: 1000.5, good: true })), got = new Set();
  for (let i = 1; i < 1200; i++) { const t = 1000 + i * .1; at(W, done, t); assert.ok(waiting(W) + (running(W) ? 1 : 0) <= 1 + g.OFF_HONOUR.wait); if (running(W)) got.add(running(W).id); }
  assert.ok(got.size >= 1 && got.size <= 2, `${got.size} ceremonies`); assert.equal(running(W), null); assert.equal(waiting(W), 0);
});
test("rewards: old events and a jump in time give none", () => {
  const over = [sub("x", { ended: 999, good: true })], W = steps(["x"]);
  for (let i = 0; i < 100; i++) at(W, over, 1000 + i, { jump: !i }); assert.equal(running(W), null);
  at(W, [sub("x")], 2000); at(W, over.map((a) => ({ ...a, ended: 2500 })), 2501, { jump: true }); assert.equal(running(W), null); assert.equal(waiting(W), 0);
  const evs = [...start, ev("SubagentStart", T0 - 20, { agent_id: "x", agent_type: "Explore" }), ev("SubagentStop", T0 - 5, { agent_id: "x" })];
  play(evs, 30, (W2) => assert.ok(!W2.honours.get("a")?.on));
});
test("rewards: a subagent that is called again loses it", () => {
  const W = steps(["x"]); at(W, [sub("x")], 1000); at(W, [sub("x", { ended: 1001, good: true })], 1001); assert.ok(running(W));
  at(W, [sub("x")], 1002); assert.equal(running(W), null);
});
test("rewards: the same task always gets the same, and both kinds are there", () => {
  const kinds = new Set(Array.from({ length: 40 }, (_, i) => g.honourKind("agent" + i))); assert.equal(kinds.size, 2); assert.equal(g.honourKind("agent3"), g.honourKind("agent3"));
  for (const kind of ["certificate", "balloon"]) for (const sit of [false, true]) assert.ok(g.PERSON_ACTS.includes(g.honourAct({ kind }, sit)));
});
test("rewards: in the pocket there is nothing to see, in between there is, and with calm it stands still", () => {
  const draw = (q) => { const m = g.shaper(); g.drawHonour(m, q, [0, 1, 0], .4, null); return Array.from(m.d.slice(0, m.n * 12)); };
  for (const kind of ["certificate", "balloon"]) { const q = { kind, task: "look round" }; assert.equal(draw({ ...q, u: .2 }).length, 0); assert.ok(draw({ ...q, u: 2 }).length > 0); assert.equal(draw({ ...q, u: 4.2 }).length, 0); }
  for (const id of ["agent1", "agent2", "agent3", "agent4"]) {
    const W = steps([id]); at(W, [sub(id)], 1000, { calm: true }); at(W, [sub(id, { ended: 1001, good: true })], 1001, { calm: true });
    const p = W.men.get("a|" + id), a = g.officeHonour(W, p, 1001.2, true), b = g.officeHonour(W, p, 1004, true);
    assert.deepEqual(draw(a), draw(b)); assert.equal(at(W, [sub(id, { ended: 1001, good: true })], 1002, { calm: true }), false, "nothing moves");
  }
});
