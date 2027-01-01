// Nobody who may be called again leaves: finished subagents wait in the break room, employees at their desks or on a break.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OROOM, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeHired, officeTalk, BREAK })"), T0 = Date.now() / 1000 - 60;
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), call = (tool_name, tool_input, ts, secs = .5, more = {}) => { const tool_use_id = "s" + ++n; return [ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id, ...more }), ev("PostToolUse", ts + secs, { tool_name, tool_input, tool_use_id, tool_response: {}, ...more })]; };
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], sub = (id, ts) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore" }), done = (id, ts) => ev("SubagentStop", ts, { agent_id: id, agent_type: "Explore" });
function play(evs, from, secs, see = () => {}, step = .1) {
  const W = g.officeWorld(); let P = null, sig = "", desks = null, most = { desks: 0, more: {} }; evs = evs.slice().sort((a, b) => a.ts - b.ts);
  let s = null, count = -1; for (let i = 0; i * step < secs; i++) { const t = T0 + from + i * step, l = evs.filter((e) => e.ts <= t); if (l.length !== count) { count = l.length; s = D.api.newSession("a"); s.root = "/w/shop"; s.events = l; s.state = D.api.build(s); s.last = s.state.last; }
    const d = g.officeState(s, t); desks = g.officeDesks(d.crew); most.desks = Math.max(most.desks, desks.n); for (const [k, v] of Object.entries(g.officeMore(d.info, d.crew.length))) most.more[k] = Math.max(most.more[k] || 0, v); const q = JSON.stringify(most); if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: most.desks, more: most.more }]); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, [{ d, desks }], t, 100 + i * step, step, false); see(W, P, t, d); }
  return { W, P, s };
}
const roles = (W, r) => [...W.men.values()].filter((p) => p.role === r), room = (p) => p.at?.r?.id;
function apart(W) { const l = [...W.men.values()]; for (const [j, p] of l.entries()) for (const q of l.slice(j + 1)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > .4, p.key + " stands in " + q.key); }
for (const many of [5, 30, 120]) test(`stay: ${many} finished subagents are all still there when the page is opened, in places of their own`, () => {
  const evs = [...start]; for (let i = 0; i < many; i++) evs.push(sub("g" + i, T0 + 3 + i * 3), done("g" + i, T0 + 5 + i * 3));
  const { W, P } = play(evs, 3 * many + 20, 1), l = roles(W, "sub"); assert.equal(l.length, many, "none has left"); assert.ok(l.every((p) => p.there && !p.ride && !p.leaving), "simply in place"); apart(W);
  const idle = l.filter((p) => room(p) === "breakroom"), desk = l.filter((p) => room(p) === "desk"); assert.equal(idle.length, many < 9 ? many : 27, "the break room fills first"); assert.equal(desk.length, many - idle.length, "the others sit in their own offices"); assert.ok(idle.every((p) => p.at.i > 0 && p.at.i < P.hubs[0].rooms[1].more / 2.6 * 6 + 10)); assert.ok(desk.every((p) => p.at.i === 0 && p.sit && p.act === "rest"));
  assert.equal(new Set(desk.map((p) => p.at.r.key)).size, desk.length, "one to an office"); assert.equal(P.suites[0].rooms.filter((r) => r.id === "desk").length >= many, true, "everybody keeps a room");
});
test("stay: who is sent something new walks back to work, without a second ride, and brings the answer up again", () => {
  const evs = [...start, sub("g1", T0 + 10), done("g1", T0 + 30), ...call("SendMessage", { to: "g1", message: "once more" }, T0 + 120), ...call("Grep", { pattern: "x" }, T0 + 122, 8, { agent_id: "g1" }), done("g1", T0 + 150)];
  let back = 0, was = null, rides = 0, worked = false, sent = 0; const { W } = play(evs, 2, 260, (W, P, t) => { const p = W.men.get("a|g1"); if (!p) return; if (was === null && p.ride) rides++; if (t > T0 + 100) { assert.ok(!p.ride && !p.leaving, "no lift for it"); if (room(p) === "printroom") worked = true; } if (p.stage === "put" && sent !== 1 && t > T0 + 140) sent = 1; });
  assert.ok(worked, "it went to the copier"); assert.ok(sent, "and carried the second result to the lift"); assert.equal(room(W.men.get("a|g1")), "breakroom");
});
test("stay: assistants are used again instead of new ones coming, and what one says stays true", (t) => {
  const options = D.get("officeOptions"), before = options.crew;
  t.after(() => { options.crew = before; });
  options.crew = 1; g.BREAK.chance = 0;
  const evs = [...start]; for (const at of [5, 90, 180]) evs.push(...call("Grep", { pattern: "p" }, T0 + at, 2)); const ids = new Set(); const { W, s } = play(evs, 2, 300, (W) => { for (const p of roles(W, "temp")) ids.add(p.key); });
  assert.equal(ids.size, 1, "the same one every time"); const p = roles(W, "temp")[0]; assert.equal(room(p), "pool"); const q = g.officeTalk(p, g.officeState(s, T0 + 262), T0 + 262); assert.match(q.says[0], /(sitting|waiting) here until I am needed again/); assert.equal(q.kind, "rest");
});
test("stay: whoever was stopped goes home", () => {
  const evs = [...start, sub("g1", T0 + 10), ...call("TaskStop", { task_id: "g1" }, T0 + 30)]; const { W } = play(evs, 2, 120); assert.ok(!W.men.has("a|g1"));
});
test("stay: how many assistants there were is read from the calls", () => {
  const c = (tool, start, end, say = "x") => ({ ag: "main", tool, start, end, say, tgt: "" }); assert.equal(g.officeHired([]), 0); assert.equal(g.officeHired([c("Grep", 0, 1), c("Grep", 100, 101)]), 1); assert.equal(g.officeHired(Array.from({ length: 15 }, (_, i) => c("Grep", i, i + 1))), 12); assert.equal(g.officeHired([c("Edit", 0, 1), c("Agent", 0, 1)]), 0);
});
