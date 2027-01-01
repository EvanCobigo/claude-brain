// Four things that once went wrong in the office: tiny people, rooms nobody could enter, legs left behind the body, and subagents resting before they were done.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, OFF, OFF_TALL, OROOM, shaper, drawPerson, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeWalkStep, officeHits, officeFree, whereIs, liftAt })"), T0 = Date.now() / 1000 - 60;
const m = g.shaper(), base = { y: 0, carry: null, calm: false, detail: 1, fail: 0, fade: 1, pace: 0, walk: null };
const top = () => { let y = 0; for (let i = 0; i < m.n; i++) y = Math.max(y, m.d[i * 12 + 1]); return y; };

test("people: nobody is ever small, whether they come, go, walk, stand or turn", () => {
  for (const kind of ["boss", "sub", "temp", "clerk", "post"]) for (const walk of [false, true]) {
    const tall = [0, .05, .2, .5, .8, 1].map((fade) => { const fig = {}; let y = 0; for (let i = 0; i < 40; i++) { m.clear(); g.drawPerson(m, { ...base, kind, seed: 7, act: "stand", since: i / 20, now: 9 + i / 20, dt: .05, x: 0, z: walk ? i * .06 : 0, face: 0, walk: walk ? i * .06 : null, pace: walk ? 1.2 : 0, size: g.OFF_TALL, fig, fade }); y = Math.max(y, top()); } return y; });
    assert.ok(tall[5] > 1.4, kind); for (const y of tall) assert.ok(Math.abs(y - tall[5]) < .001, `${kind} ${walk ? "walking" : "standing"}: ${tall.map((q) => q.toFixed(2))}`);
  }
});

// somebody walks a way with sharp corners the way officeStep moves people; how far the middle of the feet is from the body, along the walk and across it
function stroll(fps, way, pace, seed) {
  const fig = {}, dt = 1 / fps; let x = way[0][0], z = way[0][1], leg = 1, gone = 0, face = 0, worst = 0, apart = 0, behind = 0, n = 0; const all = [];
  for (let i = 0; i < 40 * fps && leg < way.length; i++) {
    const e = way[leg], dx = e[0] - x, dz = e[1] - z, l = Math.hypot(dx, dz), to = Math.atan2(dx, dz), t = Math.atan2(Math.sin(to - face), Math.cos(to - face)), s = Math.min(l, pace * dt); face += Math.max(-dt * 6, Math.min(dt * 6, t * (1 - Math.exp(-dt * 9)))); if (l < .01) { leg++; continue; } x += dx / l * s; z += dz / l * s; gone += s; if (l - s < .001) leg++;
    m.clear(); const o = g.drawPerson(m, { ...base, kind: "sub", seed, act: "stand", since: i * dt, now: 9 + i * dt, dt, x, z, face, walk: gone, pace, size: g.OFF_TALL, fig }), F = fig.feet, a = (F[0].x + F[1].x) / 2 - o.hip[0], b = (F[0].z + F[1].z) / 2 - o.hip[2], back = -(a * dx + b * dz) / l; if (i > fps / 2) { worst = Math.max(worst, Math.hypot(a, b)); behind += back; n++; all.push(Math.hypot(a, b)); } apart = Math.max(apart, Math.hypot(F[0].x - F[1].x, F[0].z - F[1].z));
  } all.sort((a, b) => a - b); return { worst, apart, behind: behind / n, p95: all[Math.floor(all.length * .95)] };
}
const WAY = [[0, 0], [0, 4], [3, 4], [3, 1], [.5, 1], [2.5, 3.5], [2.5, -2], [-4, -2]];
test("people: legs and body stay together round sharp corners, at every speed and with few pictures a second", () => {
  for (const fps of [60, 30, 20, 12, 10]) for (const pace of [.7, 1.45, 2.7, 3.4]) { const q = stroll(fps, WAY, pace, 3), say = `${fps} pictures a second, ${pace} m/s: ${JSON.stringify(q)}`; assert.ok(q.worst < .34, say); assert.ok(q.behind < .15, say); assert.ok(q.apart < .8, say); }
});

let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, ...more } }), pre = (tool_name, tool_input, ts, id, more = {}) => ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id: id || "t" + ++n, ...more }), post = (tool_name, tool_input, ts, id, more = {}) => ev("PostToolUse", ts, { tool_name, tool_input, tool_use_id: id, tool_response: {}, ...more });
const sess = (evs) => { const s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: s.root, ...event, session_id: "a" } })); s.state = D.api.build(s); s.last = s.state.last; return s; };
function play(evs, secs, see, from = 0, step = .1) {
  const W = g.officeWorld(); let P = null, sig = ""; for (let i = 0; i * step < secs; i++) { const t = T0 + from + i * step, s = sess(evs.filter((e) => e.ts <= t)), d = g.officeState(s, t), desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length); if (sig !== desks.n + JSON.stringify(more)) { sig = desks.n + JSON.stringify(more); P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); } g.officeStep(W, P, [{ d, desks }], t, 100 + i * step, step, false, null); see(W, P, t, d); } return W;
}
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })], ask = { description: "look", subagent_type: "Explore", prompt: "x" }, sub = (id, ts, more = {}) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore", ...more }), stop = (id, ts) => ev("SubagentStop", ts, { agent_id: id });
const rests = (evs, secs, who, until) => { const at = []; play([...start, ...evs], secs, (W, P, t) => { const p = W.men.get("a|" + who); if (p && (p.room?.id === "breakroom" || p.at?.r?.id === "breakroom") && t < T0 + until) at.push(+(t - T0).toFixed(1)); }); return at; };
test("people: a subagent goes to the break room only when its work is finished", () => {
  const run = [pre("Agent", ask, T0 + 2, "s1"), sub("g1", T0 + 2.2)];
  for (const answer of [{ isAsync: true, status: "async_launched", agentId: "g1" }, { status: "teammate_spawned", agentId: "g1" }, "Async agent launched successfully.\nagentId: g1"]) assert.deepEqual(rests([...run, post("Agent", ask, T0 + 2.5, "s1", { tool_response: answer })], 14, "g1", 99), [], "started in the background, still at work: " + JSON.stringify(answer));
  const bg = post("Agent", ask, T0 + 2.5, "s1", { tool_response: { isAsync: true, status: "async_launched", agentId: "g1" } });
  assert.deepEqual(rests([...run, bg, stop("g1", T0 + 5), post("SendMessage", { to: "g1", message: "go on" }, T0 + 5.2, "m1", { tool_response: { success: true } })], 24, "g1", 99), [], "sent on with something new, before its first call");
  assert.deepEqual(rests([...run, bg, pre("Agent", ask, T0 + 3, "s2", { agent_id: "g1" }), sub("g2", T0 + 3.2), post("Agent", ask, T0 + 3.4, "s2", { agent_id: "g1", tool_response: { isAsync: true, status: "async_launched", agentId: "g2" } }), stop("g1", T0 + 5)], 24, "g1", 99), [], "its own subagent is still at work");
  assert.deepEqual(rests([...run, bg, post("TaskStop", { task_id: "g1" }, T0 + 5, "k1")], 30, "g1", 99), [], "stopped is not finished: it goes home");
  const done = rests([...run, bg, stop("g1", T0 + 5)], 90, "g1", 99); assert.ok(done.length > 50 && done[0] >= 5, "finished: now it rests");
});

test("office: every room can be entered on foot, also when you come to its door at a slant or beside the middle", () => {
  const P = g.officePlan([{ id: "a", repo: "shop", k: 0, n: 0, desks: 6, more: {} }, { id: "b", repo: "shop", k: 1, n: 1, desks: 2, more: {} }, { id: "c", repo: "blog", k: 0, n: 2, desks: 0, more: {} }]); P.walls = g.officeWalls(P); g.OFF.plan = P; const W = g.OFF.world = g.officeWorld(); g.OFF.rooms = new Map(); assert.ok(g.OFFICE.door >= .9, "a doorway nearly two metres wide");
  for (const r of P.rooms.values()) if (r.id !== "you" && r.id !== "floor" && !r.bay) for (const a of [-.6, -.3, 0, .3, .6]) for (const slant of [-.5, 0, .5]) {
    const [x, z] = r.f.at(a, -1.1); if (g.officeHits(P, x, z, false) || Math.abs(a + Math.tan(slant) * 1.1) > g.OFFICE.door) continue; const k = g.OFF.walk = { x, z, y: 0, up: false, yaw: r.f.th + slant, pitch: 0, vx: 0, vz: 0, turn: 0, gone: 0, bob: 0 }; g.OFF.keys.clear(); g.OFF.keys.add("w"); let inn = false; for (let i = 0; i < 180 && !inn; i++) { g.officeWalkStep(P, 1 / 30, i / 30); inn = g.whereIs(P, k.x, k.z).room === r; } assert.ok(inn, `${r.key} from ${a} at ${slant}`); }
  g.OFF.walk = null; g.OFF.keys.clear();
});
