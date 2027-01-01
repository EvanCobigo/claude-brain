// After an errand: back to the own desk, now and then to the break room for a while. Run: node --test test/office-breaks.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import { load } from "./harness.mjs";
const D = load(), g = D.get("({ BREAK, breakLot, OFF_TEMPS, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeTalk })"), T0 = Date.now() / 1000 - 600;
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), call = (tool_name, tool_input, at, secs = 2) => { const q = { tool_name, tool_input, tool_use_id: "b" + ++n }; return [ev("PreToolUse", T0 + at, q), ev("PostToolUse", T0 + at + secs, { ...q, tool_response: {} })]; };
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], grep = (at, secs) => call("Grep", { pattern: "p" }, at, secs), sub = (id, at) => [ev("SubagentStart", T0 + at, { agent_id: id, agent_type: "Explore" }), ev("SubagentStop", T0 + at + 1, { agent_id: id, agent_type: "Explore" })];
function play(evs, from, till, see = () => {}, calm = false) {
  const W = g.officeWorld(), step = .1; let P = null, sig = "", s = null, count = -1; evs = evs.slice().sort((a, b) => a.ts - b.ts);
  for (let i = 0; from + i * step < till; i++) { const at = from + i * step, t = T0 + at, l = evs.filter((e) => e.ts <= t); if (l.length !== count) { count = l.length; s = D.api.newSession("a"); s.root = "/w/shop"; s.events = l; s.state = D.api.build(s); s.last = s.state.last; }
    const d = g.officeState(s, t), desks = g.officeDesks(d.crew), m = g.officeMore(d.info, d.crew.length), q = JSON.stringify([desks.n, m]); if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: Math.max(1, desks.n), more: m }]); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, [{ d, desks }], t, 100 + at, step, calm); see(W, at, d); }
  return W;
}
const men = (W, r) => [...W.men.values()].filter((p) => p.role === r), room = (p) => p.there ? p.at?.r?.id : null, set = (chance, secs = 900) => { g.BREAK.chance = chance; g.BREAK.secs = secs; };
test("break: one errand in five ends in one, fifteen minutes long", () => {
  assert.equal(g.BREAK.chance, .2); assert.equal(g.BREAK.secs, 900); let k = 0; const all = 4000; for (let i = 0; i < 40; i++) { const p = { key: `s${i % 7}|t${i}` }; for (let j = 0; j < all / 40; j++) if (g.breakLot(p)) k++; } assert.ok(k / all > .17 && k / all < .23, String(k / all));
});
test("break: without one everybody goes back to the own desk after every errand and stays there, the messenger waits by the chute", () => {
  set(0); const W = play([...start, ...grep(5), ...grep(5.2), ...call("Read", { file_path: "/w/shop/a.js" }, 8), ev("UserPromptSubmit", T0 + 20, { prompt: "more" })], 2, 160, (W, at) => { for (const p of W.men.values()) if (p.role !== "boss") assert.notEqual(p.at?.r?.id, "breakroom", p.key); });
  for (const p of W.men.values()) if(p.role==="post") assert.ok(p.there && p.at.tray>=0); else if (p.role !== "boss") { assert.equal(room(p), "pool", p.key); assert.equal(p.at.r.key, p.home); assert.ok(p.sit); } assert.equal(men(W, "post").length, 1); assert.equal(new Set([...W.men.values()].map((p) => p.at.r?.key || "tray")).size, W.men.size, "a desk each");
});
test("break: it is counted from when they are there, and then they go back to the desk", () => {
  set(1, 30); let from = null, till = null, back = null; const W = play([...start, ...grep(5)], 2, 140, (W, at, d) => { const p = men(W, "temp")[0]; if (!p) return; if (room(p) === "breakroom") { from ??= at; till = at; if (at > from + 5) assert.match(g.officeTalk(p, d, T0 + at).says[0], /having a break until I am needed again/); } else if (till && room(p) === "pool") back ??= at; });
  assert.ok(from != null && Math.abs(till - from - 30) < 1, `${till - from} s`); assert.ok(back && back - till < 40); assert.equal(room(men(W, "temp")[0]), "pool"); assert.ok(!men(W, "temp")[0].pause, "and no second one");
});
test("break: something new to do ends it early", (t) => {
  const options = D.get("officeOptions"), before = options.crew;
  t.after(() => { options.crew = before; });
  options.crew = 1;
  set(1); let rested = false, went = false; play([...start, ...grep(5), ...grep(70, 20)], 2, 100, (W, at) => { const p = men(W, "temp")[0]; if (!p) return; assert.equal(men(W, "temp").length, 1); if (at < 70 && room(p) === "breakroom") rested = true; if (at > 71 && p.plan.length) { went = true; assert.ok(!p.pause); } }); assert.ok(rested && went);
});
test("break: whoever is at a desk is called first", (t) => {
  const options = D.get("officeOptions"), before = options.crew;
  t.after(() => { options.crew = before; });
  options.crew = 2;
  set(0); let sent = null; play([...start, ...grep(5, 8), ...grep(5.1, 8), ...grep(90, 20)], 2, 110, (W, at) => { const l = men(W, "temp"); if (Math.abs(at - 60) < .06) { assert.equal(l.length, 2); l[0].spent = true; g.BREAK.chance = 1; } if (Math.abs(at - 62) < .06) { assert.ok(l[0].pause && !l[1].pause); g.BREAK.chance = 0; } if (at > 90.3 && !sent) sent = l.find((p) => p.plan.length)?.key; if (Math.abs(at - 89) < .06) sent = null; }); assert.match(sent, /t2$/);
});
test("break: when the break room is full they go to their desks, and stay there", () => {
  set(1); const evs = [...start]; for (let i = 0; i < 60; i++) evs.push(...sub("g" + i, 2 + i * .02)); const W = play([...evs, ...grep(8)], 6, 90, (W) => { for (const p of men(W, "temp")) assert.notEqual(p.at?.r?.id, "breakroom"); }); const p = men(W, "temp")[0]; assert.equal(room(p), "pool"); assert.ok(!p.pause);
});
test("break: a page opened later finds some at their desks and some on a break, all at once in place; also without movement", (t) => {
  const options = D.get("officeOptions"), before = options.crew;
  t.after(() => { options.crew = before; });
  options.crew = 2;
  for (const [chance, id] of [[0, "pool"], [1, "breakroom"]]) for (const calm of [false, true]) { set(chance); const W = play([...start, ...grep(5), ...grep(5.1)], 60, 61, () => {}, calm), l = men(W, "temp"); assert.equal(l.length, 2); for (const p of l) assert.equal(room(p), id); }
});
