// People who answer when they are clicked on, and chairs the visitor sits down in.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFF, OROOM, OPI, SEAT, MANNERS, officeTalk, officeState, officeDesks, officeMore, officePlan, officeWalls, officeWorld, officeStep, officeShell, officeSit, officeRise, officeWalkStep, officeHits, seatOf, seatTaken, spotOf, inRoom, inBox, cuts, furnish, shaper, boxOf, useSay, whereIs, sessions, drawPerson })"), T0 = Date.now() / 1000 - 60;
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), call = (tool_name, tool_input, ts, secs = .5, more = {}) => { const tool_use_id = "k" + ++n; return [ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id, ...more }), ...(secs == null ? [] : [ev("PostToolUse", ts + secs, { tool_name, tool_input, tool_use_id, tool_response: {}, ...more })])]; };
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart total" })], state = (evs, t) => { const s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.filter((e) => e.ts <= t); s.state = D.api.build(s); s.last = s.state.last; return g.officeState(s, t); };
const planOf = (d, desks = g.officeDesks(d.crew)) => { const P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: Math.max(1, desks.n), more: g.officeMore(d.info, d.crew.length) }]); P.walls = g.officeWalls(P); return P; };
const boss = (d) => ({ key: "a|main", id: "main", sid: "a", boss: true, role: "boss", plan: [], seed: 5 });

test("talk: Claude says what it does now and the goal, in the words of the events", () => {
  const t = T0 + 9, evs = [...start, ...call("Read", { file_path: "/w/shop/cart.js" }, T0 + 8, null)], q = g.officeTalk(boss(), state(evs, t), t), all = q.says.join(" ");
  assert.match(all, /I am Claude\. I am reading .*cart\.js/); assert.match(all, /Our goal is: "fix the cart total"\./); assert.equal(q.kind, "read"); assert.ok(g.MANNERS.read.includes(q.says.at(-1))); assert.equal(q.facts.map((x) => x[0]).join(), "doing,goal");
  const none = g.officeTalk(boss(), state([ev("SessionStart", T0)], T0 + 2), T0 + 2).says.join(" "); assert.match(none, /Nobody has given us a goal yet/); assert.ok(!/undefined|null|NaN/.test(none));
  const over = g.officeTalk(boss(), state([...start, ev("Stop", T0 + 5)], T0 + 9), T0 + 9); assert.match(over.says[0], /finished with my turn/); assert.equal(over.kind, "rest");
});
test("talk: a subagent says its own task, who is done, stopped or without a task says so", () => {
  const sub = (more) => ev("SubagentStart", T0 + 3, { agent_id: "s1", agent_type: "Explore", ...more }), p = { key: "a|s1", id: "s1", sid: "a", role: "sub", plan: [], n: 1, seed: 3 }, ask = call("Agent", { description: "find the rounding bug", prompt: "SECRET words of the prompt", subagent_type: "Explore" }, T0 + 2.5, null);
  const evs = [...start, ...ask, sub(), ...call("Grep", { pattern: "round" }, T0 + 8, null, { agent_id: "s1" })], a = g.officeTalk(p, state(evs, T0 + 9), T0 + 9), all = a.says.join(" "); assert.match(all, /I am agent 1\. I am searching/); assert.match(all, /My task is: "find the rounding bug"\./); assert.equal(a.kind, "search"); assert.ok(!/SECRET/.test(JSON.stringify(a)), "never a prompt's words");
  const done = g.officeTalk(p, state([...evs.slice(0, 5), ev("SubagentStop", T0 + 10, { agent_id: "s1", agent_type: "Explore" })], T0 + 12), T0 + 12); assert.match(done.says.join(" "), /I am finished\. My task was/); assert.equal(done.kind, "rest");
});
test("talk: assistants, the accountant and the messenger say what they were sent for; nothing is made up", () => {
  const d = state(start, T0 + 5), role = (r, more) => g.officeTalk({ key: "a|x", id: "x", sid: "a", role: r, plan: [], seed: 4, ...more }, d, T0 + 5);
  const busy = role("temp", { busy: true, plan: [{}, {}], errand: [{ what: "test run", say: "npm test" }] }); assert.match(busy.says.join(" "), /one task for Claude\. It is this test run: npm test\./); assert.equal(busy.kind, "test");
  const idle = role("temp", { plan: [], errand: [{ what: "search", say: "rg total" }] }); assert.match(idle.says.join(" "), /until I am needed again\. My last task was this search: rg total\./); assert.ok(!role("temp", {}).says.join(" ").includes("task was"), "no task: none is told");
  assert.match(role("clerk", { tell: "", books: [] }).says[0], /accountant.*waiting until Claude needs a file/); assert.match(role("clerk", { plan: [{}], tell: "reading cart.js", books: [1] }).says[0], /reading cart\.js/); assert.match(role("post", { plan: [{}] }).says[0], /bringing Claude a prompt of yours/);
  assert.match(role("clerk", { there: true, at: { beside: true } }).says[0], /my chair/); for (const l of Object.values(g.MANNERS)) for (const x of l) assert.ok(!/\d/.test(x) && x.length < 80, "manners claim nothing: " + x);
  const a = busy.sig, b = role("temp", { busy: true, plan: [{}, {}], errand: [{ what: "test run", say: "npm test" }] }).sig; assert.equal(a, b, "the same work: the same words");
});
// every chair of the building, as the rooms and the hall say them
function chairs(P) { const out = []; g.officeShell(g.shaper(), P, false); for (const u of P.house.uses) out.push(u); for (const r of [P.you, ...P.suites.flatMap((q) => [q.open, ...q.rooms])]) { let c = 0; g.furnish(g.shaper(), r.id, r.f, { more: r.more || 0, tests: [], files: 0, commits: 0, searches: 0, calls: 0 }, { use: (k, f, b, i) => out.push(g.boxOf(k, f, b, i ?? 100 + c++, { room: r.key, sid: "a" })), block() {}, sign: () => [0, 0, 1, 1] }); } return out.filter((u) => u.kind === "chair"); }
test("chairs: every place where people sit can be sat in, and many more", () => {
  const P = planOf(state(start, T0 + 5)), l = chairs(P); for (const r of [P.you, ...P.suites[0].rooms]) (g.OROOM[r.id].spots || []).forEach((s, i) => { if (s.sit) assert.ok(l.some((u) => u.room === r.key && u.i === i), `${r.key} ${i}`); });
  assert.ok(P.house.uses.length >= 10, "in the lobby and the hallway too"); assert.ok(l.length > 45, `${l.length} chairs`); assert.equal(new Set(l.map((u) => (u.room || "hall") + u.i)).size, l.length, "each has its own number"); for (const u of l) { const q = g.seatOf(P, u); assert.ok(Math.hypot(q.x - u.at[0], q.z - u.at[2]) < .5, `${u.room} ${u.i}`); }
});
test("chairs: one sits down, looks round, and stands up where one came from; never in somebody's lap", () => {
  const d = state(start, T0 + 5), P = planOf(d), W = g.OFF.world = g.officeWorld(); g.OFF.plan = P; g.OFF.keys.clear(); g.OFF.rooms.clear(); const u = chairs(P).find((x) => x.room === "a|boss" && x.i === 4), f = P.suites[0].boss.f, [x, z] = f.at(1.7, 1.0); g.OFF.walk = { x, z, y: 0, up: false, yaw: 0, pitch: 0, vx: 0, vz: 0, turn: 0, gone: 0, bob: 0 }; const k = g.OFF.walk;
  assert.ok(g.officeSit(u)); let was = [k.x, k.z], low = 0; for (let i = 0; i < 60; i++) { g.officeWalkStep(P, 1 / 60, i / 60); assert.ok(Math.hypot(k.x - was[0], k.z - was[1]) < .08, "glides"); was = [k.x, k.z]; low = k.low; } const q = g.seatOf(P, u); assert.ok(Math.hypot(k.x - q.x, k.z - q.z) < .01 && low > .3); assert.ok(Math.abs(Math.atan2(Math.sin(k.yaw - q.yaw), Math.cos(k.yaw - q.yaw))) < .01);
  g.OFF.keys.add("e"); for (let i = 0; i < 30; i++) g.officeWalkStep(P, 1 / 60, 1 + i / 60); assert.ok(k.sit && Math.abs(k.yaw - q.yaw) > .3, "turning does not get you up"); g.OFF.keys.clear(); g.OFF.keys.add("w"); for (let i = 0; i < 6; i++) g.officeWalkStep(P, 1 / 60, 2); g.OFF.keys.clear(); for (let i = 0; i < 60; i++) g.officeWalkStep(P, 1 / 60, 2 + i / 60); assert.equal(k.sit, null); assert.equal(k.low, 0); assert.ok(Math.hypot(k.x - x, k.z - z) < .3); assert.ok(!g.officeHits(P, k.x, k.z, false));
  W.men.set("a|q", { key: "a|q", x: q.x, z: q.z, sit: null }); assert.equal(g.officeSit(u), false, "taken"); W.men.clear(); g.OFF.walk = null; assert.equal(g.useSay(u), null, "only on foot");
});
test("chairs: who wants to sit where the visitor sits taps them once, waits beside, works on, and sits down when it is free", () => {
  const evs = [...start]; for (let i = 0; i < 12; i++) evs.push(...call(i % 3 ? "Edit" : "Grep", i % 3 ? { file_path: "/w/shop/cart.js", old_string: "a", new_string: "b" } : { pattern: "x" + i }, T0 + 6 + i * 5, 3)); evs.sort((a, b) => a.ts - b.ts);
  const W = g.officeWorld(), me = { x: 0, z: 0, up: false }; let P = null, sig = "", pats = 0, waited = 0, papers = 0, worst = 9, sat = false; for (let i = 0; i < 1300; i++) { const t = T0 + i * .05, d = state(evs, t), desks = g.officeDesks(d.crew), s = JSON.stringify([desks.n, g.officeMore(d.info, d.crew.length)]); if (s !== sig) { sig = s; P = planOf(d, desks); }
    const r = P.suites[0].boss, c = g.seatOf(P, { room: r.key, i: 0 }); if (i === 0) { me.x = c.x; me.z = c.z; me.sit = { key: r.key, i: 0 }; } if (i === 900) { me.sit = null; me.x += 3; } g.officeStep(W, P, [{ d, desks }], t, 100 + i * .05, .05, false, me); const p = W.men.get("a|main"); if (!p) continue; pats += W.sounds.filter((q) => q[0] === "pat").length;
    if (i > 40 && i < 900) { assert.ok(!p.sit || i < 5, "never on your lap"); if (p.at && p.at.beside && p.there) { waited++; worst = Math.min(worst, Math.hypot(p.x - c.x, p.z - c.z)); const w = P.suites[0].boss.f.back(p.x, p.z); assert.ok(w[1] < 4.7 && w[1] > 3.36 || w[0] > 1.3, "not in the desk"); } papers = Math.max(papers, W.staff.get("a").binned + W.staff.get("a").books.length); } if (i > 1000 && p.sit) sat = true; }
  assert.ok(waited > 200, `waits beside it (${waited})`); assert.ok(pats >= 1 && pats <= 8, `${pats} taps`); assert.ok(worst > .5, `${worst} m away`); assert.ok(papers > 0, "the work goes on"); assert.ok(sat, "and sits down when you are up");
});
test("chairs: the tap is a hand that reaches a shoulder, twice, and nothing jumps", () => {
  const m = g.shaper(), fig = {}; let was = null, near = 0; for (let t = 0; t < 1.7; t += 1 / 60) { m.clear(); g.drawPerson(m, { x: 0, y: 0, z: 0, face: 0, act: "tap", since: t, now: t, dt: 1 / 60, fig, seed: 4, size: .87, kind: "sub", detail: 1, look: 0 }); const h = fig.out.hand; if (was) assert.ok(Math.hypot(h[0] - was[0], h[1] - was[1], h[2] - was[2]) * 60 < 5); was = h.slice(); if (h[2] > .4 && h[1] > .8 && h[1] < 1.15) near++; } assert.ok(near > 15, "it gets there");
});
