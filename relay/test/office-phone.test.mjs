// The office at work: Claude's telephone and who it calls, how they react, what is written on an errand, breaks, and the typing of those who have nothing to do.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ CALL, OTEL, OROOM, OPI, OFF, OFFICE, SOUND, PERSON_ACTS, canCall, callLeft, phoneAct, telUp, stir, shaper, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeTalk })"), T0 = Date.now() / 1000 - 60;
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), call = (tool_name, tool_input, ts, secs = .5, more = {}) => { const tool_use_id = "s" + ++n; return [ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id, ...more }), ev("PostToolUse", ts + secs, { tool_name, tool_input, tool_use_id, tool_response: {}, ...more })]; };
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], sub = (id, ts, more) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore", ...more }), done = (id, ts) => ev("SubagentStop", ts, { agent_id: id, agent_type: "Explore" });
function play(evs, from, secs, see = () => {}, { step = .05, calm = false } = {}) {
  const W = g.officeWorld(); let P = null, sig = "", desks = null, most = { desks: 0, more: {} }, s = null, count = -1; evs = evs.slice().sort((a, b) => a.ts - b.ts);
  for (let i = 0; i * step < secs; i++) { const t = T0 + from + i * step, l = evs.filter((e) => e.ts <= t); if (l.length !== count) { count = l.length; s = D.api.newSession("a"); s.root = "/w/shop"; s.events = l; s.state = D.api.build(s); s.last = s.state.last; }
    const d = g.officeState(s, t); desks = g.officeDesks(d.crew); most.desks = Math.max(most.desks, desks.n); for (const [k, v] of Object.entries(g.officeMore(d.info, d.crew.length))) most.more[k] = Math.max(most.more[k] || 0, v); const q = JSON.stringify(most); if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: most.desks, more: most.more }]); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, [{ d, desks }], t, 100 + i * step, step, calm); see(W, P, t, d, 100 + i * step); }
  return { W, P, s };
}
// every call of a run: { t0, k, from, to, end }
const calls = (evs, secs, opt = {}, see = () => {}) => { const l = []; play(evs, 2, secs, (W, P, t, d, now) => { const C = W.men.get("a|main")?.call; if (C && l.at(-1)?.C !== C) l.push({ C, t, t0: now }); if (C) { l.at(-1).end = now; l.at(-1).to = C.to.slice(); } see(W, P, t, d, now, C); }, opt); return l; };

test("phone: Claude calls an assistant and the accountant, once for each errand, and nobody for its own work", () => {
  const l = calls([...start, ...call("Grep", { pattern: "x" }, T0 + 5), ...call("Read", { file_path: "/w/shop/a.js" }, T0 + 20), ...call("Edit", { file_path: "/w/shop/a.js", old_string: "a", new_string: "b" }, T0 + 50)], 80);
  assert.equal(l.map((x) => x.to.join()).join(" "), "a|t1 a|clerk"); for (const x of l) assert.ok(x.end - x.t0 <= 2 && x.end - x.t0 > 1, "two seconds at most: " + (x.end - x.t0)); assert.equal(calls(start, 40).length, 0, "no errand, no call");
});
test("phone: for a new subagent the call comes first, then it walks in, and it is there at once all the same", () => {
  let seen = null, out = null; const l = calls([...start, sub("g1", T0 + 8)], 20, {}, (W, P, t, d, now) => { const p = W.men.get("a|g1"); if (p && seen == null) seen = t; if (p && !p.ride && out == null) out = now; });
  assert.equal(l.length, 1); assert.equal(l[0].to.join(), "a|g1"); assert.ok(seen - T0 - 8 < .11, "in the picture at once"); assert.ok(l[0].t - seen < .11, "the call begins with it"); assert.ok(out >= l[0].end - .06, `it steps out when the call is over: ${out} ${l[0].end}`); assert.ok(out - l[0].t0 < 1.6, "and no later than ever");
});
test("phone: many at once are one group call, those another subagent started are not Claude's, and with reduced motion there is none", () => {
  const evs = [...start]; for (let i = 0; i < 12; i++) evs.push(sub("g" + i, T0 + 8)); const l = calls(evs, 25); assert.equal(l.length, 1); assert.equal(l[0].to.length, 12);
  assert.equal(calls(evs, 15, { calm: true }).length, 0);
  const nest = [...start, sub("g1", T0 + 8), ...call("Agent", { description: "x", prompt: "x", subagent_type: "Explore" }, T0 + 14, 30, { agent_id: "g1" })]; const id = nest.at(-2).event.tool_use_id; assert.equal(calls([...nest, sub("g2", T0 + 14.2, { parent_tool_use_id: id })], 25).length, 1);
});
test("phone: who gets something new is called again", () => {
  const l = calls([...start, sub("g1", T0 + 8), done("g1", T0 + 30), ...call("SendMessage", { to: "g1", message: "once more" }, T0 + 60), ...call("Grep", { pattern: "x" }, T0 + 62, 8, { agent_id: "g1" })], 75); assert.deepEqual(l.flatMap((x) => [...x.to]).filter((k) => k === "a|g1").length, 2);
});
test("phone: at its desk Claude has the telephone at hand, and the handset is off its fork just as long as it has it", () => {
  let up = 0, down = 0; calls([...start, ...call("Grep", { pattern: "x" }, T0 + 5)], 12, {}, (W, P, t, d, now, C) => { const p = W.men.get("a|main"); if (!C) { assert.equal(g.telUp(p, now), false); return; } assert.equal(C.from, "desk"); const u = g.callLeft(C, now); assert.equal(g.telUp(p, now), u >= g.CALL.up && u < g.CALL.down); g.telUp(p, now) ? up++ : down++; }); assert.ok(up > 10 && down > 3);
  const [a, , b] = g.OTEL.boss, s = g.OROOM.boss.spots[0]; assert.ok(Math.hypot(a - s.a, b - s.b) < .7, "within reach"); const tris = (tel) => { const m = g.shaper(); g.stir(m, "boss", (p) => p, { seed: 1, tests: [], tel }, 1, false); return m.n; }; assert.ok(tris(false) > tris(true));
  assert.ok(g.PERSON_ACTS.includes("dial"));
});
test("phone: hands that are full make no call", () => {
  const S = { boss: {} }, p = { there: true, act: "stand", books: [], plan: [] }; assert.equal(g.canCall(p, S), "hand"); for (const carry of ["parcel", "paper", "stack"]) assert.equal(g.canCall({ ...p, carry }, S), null); assert.equal(g.canCall({ ...p, stage: "bring" }, S), null); assert.equal(g.canCall({ ...p, sit: {}, at: { r: S.boss, i: 0 } }, S), "desk"); assert.equal(g.canCall({ ...p, sit: {}, at: { r: S.boss, i: 0 }, act: "toss" }, S), null);
});
