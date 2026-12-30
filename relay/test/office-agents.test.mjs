// The office and the other views tell of the same subagents: whoever runs in one of them has a person in the office.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeList, officePlaces, officeSlots, stepZones, webIndex, delegation, sessOf, take, sessions, OFFICE })"), NOW = 2e9;
let clock = NOW; D.ctx.Date = class extends Date { constructor(...a) { super(...(a.length ? a : [clock * 1000])); } static now() { return clock * 1000; } };
let n = 0; const ev = (id, hook_event_name, ts, more = {}) => ({ ts: NOW + ts, event: { hook_event_name, cwd: "/w/" + id, session_id: id, ...more } });
const by = (ag) => ag ? { agent_id: ag, agent_type: "general-purpose" } : {}, work = (id, ag, ts, secs = 2, tool = "Grep", input = { pattern: "x" }) => { const u = { tool_name: tool, tool_input: input, tool_use_id: "a" + ++n, ...by(ag) }; return [ev(id, "PreToolUse", ts, u), ...(secs == null ? [] : [ev(id, "PostToolUse", ts + secs, { ...u, tool_response: {} })])]; };
// an Agent call: bg: its answer comes at once and the agent works on; else it is open until the agent ends
const hire = (id, ag, ts, { bg = false, from = "" } = {}) => { const u = { tool_name: "Agent", tool_input: { description: "task " + ag, subagent_type: "general-purpose", ...(bg ? { run_in_background: true } : {}) }, tool_use_id: "h" + ag, ...by(from) }; return [ev(id, "PreToolUse", ts, u), ev(id, "SubagentStart", ts + .2, by(ag)), ...(bg ? [ev(id, "PostToolUse", ts + .3, { ...u, tool_response: { isAsync: true, status: "async_launched", agentId: ag } })] : [])]; };
const open = (id, ts = -600) => [ev(id, "SessionStart", ts, { source: "startup" }), ev(id, "UserPromptSubmit", ts + 1, { prompt: "fix the cart" })], end = (id, ag, ts) => ev(id, "SubagentStop", ts, by(ag));
const beat = (id, ag, from, to) => { const l = []; for (let t = from; t < to; t += 9) l.push(...work(id, ag, t, 3)); return l; };
// the page: opened at `from`, with the events as they come, for secs seconds. see(world, what each session has, t) at every step
function page(evs, from, secs, see = () => {}, step = .1) {
  evs = evs.slice().sort((a, b) => a.ts - b.ts); g.sessions.clear(); const W = g.officeWorld(), M = g.officePlaces(), most = new Map(); let P = null, sig = "", k = 0;
  for (let i = 0; i * step < secs; i++) {
    clock = NOW + from + i * step + 4; const t = clock - 4; const hot = new Set(); while (k < evs.length && evs[k].ts <= clock) { const id = evs[k].event.session_id; g.take(g.sessOf(id), evs[k++]); hot.add(id); }
    for (const id of hot) { const s = g.sessions.get(id); s.state = D.api.build(s); }
    const list = g.officeList([...g.sessions.values()]); g.officeSlots(M, list); const offices = list.map((s) => { const d = g.officeState(s, t); return { d, ...M.at.get(s.id), desks: g.officeDesks(d.crew) }; }).sort((a, b) => a.n - b.n);
    const plan = offices.map((o) => { let q = most.get(o.d.id); if (!q) most.set(o.d.id, q = { desks: 0, more: {} }); q.desks = Math.max(q.desks, o.desks.n); for (const [a, v] of Object.entries(g.officeMore(o.d.info, o.d.crew.length))) q.more[a] = Math.max(q.more[a] || 0, v); return { id: o.d.id, repo: o.repo, k: o.k, n: o.n, desks: q.desks, more: { ...q.more } }; }), now = JSON.stringify([M.repos, plan]); if (now !== sig) { sig = now; P = g.officePlan(plan, M.repos); P.walls = g.officeWalls(P); }
    g.officeStep(W, P, offices, t, 100 + i * step, step, false); see(W, [...g.sessions.values()], t, offices, P);
  }
  return { W, P, t: clock - 4 };
}
// who runs, as the web (and 3D, prism, brain) draws it and as the Claude scene and the Processes panel have it; a finished one is drawn a while longer, so only who still acts counts there
function elsewhere(s, t) { const S = s.state; g.stepZones(S, t); const tree = [...g.delegation(S, t).at.values()].filter((q) => !q.main && !q.over && q.state !== "queued").map((q) => q.id), web = (g.webIndex(S).ags || []).filter((q) => !["done", "failed"].includes(q.st.state) && q.st.text !== "queued").map((q) => q.id); return new Set([...tree, ...web]); }
const people = (W, id) => new Set([...W.men.values()].filter((p) => p.sid === id && p.role === "sub").map((p) => p.id));
// plays it, and at every step nobody who runs elsewhere may be missing for longer than two rides of the lift take
function same(evs, from, secs, want) {
  const gone = new Map(); const r = page(evs, from, secs, (W, l, t) => { for (const s of l) { const here = people(W, s.id); for (const id of elsewhere(s, t)) { const k = s.id + "|" + id; if (here.has(id)) gone.delete(k); else { gone.set(k, (gone.get(k) || 0) + .1); assert.ok(gone.get(k) < 12, `${k} runs in the other views and is not in the office`); } } } });
  for (const [id, ids] of Object.entries(want)) { const s = g.sessions.get(id); assert.deepEqual([...elsewhere(s, r.t)].sort(), ids.slice().sort(), "who runs in the other views"); const men = [...r.W.men.values()].filter((p) => p.sid === id && p.role === "sub" && ids.includes(p.id)); assert.equal(men.length, ids.length); assert.ok(men.every((p) => !p.ride && !p.hid), "nobody is stuck in the lift"); }
  return r;
}
// a session that ended (its machine went to sleep), was opened again and then started its subagents: as recorded in a cloud session
const back = (id, how) => [...open(id, -7200), ...hire(id, id + "old", -7100, { bg: true }), ...beat(id, id + "old", -7090, -7000), ev(id, "SessionEnd", -6900, { reason: "other" }), ...(how === "start" ? [ev(id, "SessionStart", -300, { source: "resume" })] : []), ev(id, "UserPromptSubmit", -299, { prompt: "go on" })];

for (const how of ["start", "prompt"]) test(`agents: a session that had ended and goes on (${how}) has its subagents in the office`, () => {
  const ids = ["g1", "g2", "g3", "g4", "g5", "g6"], evs = [...back("s", how), ...ids.flatMap((a, i) => [...hire("s", a, -200 + i, { bg: true }), ...beat("s", a, -190 + i, 60)]), ev("s", "Stop", -180)];
  same(evs, 0, 30, { s: ids }); same(evs, -210, 40, { s: ids });   // opened in the middle of it, and watched from before they came
});
test("agents: what ran when a session ended is over, and is back once it is heard of again", () => {
  const evs = [...back("s", "start"), ...work("s", "", -200)]; same(evs, 0, 5, { s: [] }); assert.equal(g.sessions.get("s").state.endedAt, null);
  same([...evs, ...beat("s", "sold", 2, 40)], 0, 20, { s: ["sold"] }); const to = { tool_name: "SendMessage", tool_input: { to: "sold", message: "x" }, tool_use_id: "m1" }; same([...evs, ev("s", "PreToolUse", 2, to), ev("s", "PostToolUse", 3, { ...to, tool_response: { success: true } })], 0, 20, { s: ["sold"] });
});
test("agents: a late event from before the end does not open a session again", () => {
  const s = g.sessOf("late"); for (const e of [...open("late"), ev("late", "SessionEnd", -100), ...work("late", "", -120)]) g.take(s, e); assert.equal(s.ended, NOW - 100);
});
test("agents: page opened in the middle of a run", () => {
  same([...open("s"), ...hire("s", "g1", -300), ...beat("s", "g1", -290, 60), ...hire("s", "g2", -200, { bg: true }), ...beat("s", "g2", -190, 60)], 0, 20, { s: ["g1", "g2"] });
});
test("agents: several sessions at once, one of them resumed", () => {
  const evs = [...back("a", "start"), ...open("b"), ...open("c")]; for (const id of ["a", "b", "c"]) for (const k of [1, 2]) evs.push(...hire(id, id + k, -100 + k, { bg: k === 2 }), ...beat(id, id + k, -90 + k, 60));
  same(evs, -20, 45, { a: ["a1", "a2"], b: ["b1", "b2"], c: ["c1", "c2"] });
});
test("agents: in the background, while Claude's own turn is over", () => {
  same([...open("s"), ...hire("s", "g1", 5, { bg: true }), ev("s", "Stop", 8), ...beat("s", "g1", 10, 90)], 0, 60, { s: ["g1"] });
});
test("agents: nested, also when the one above has finished first", () => {
  const evs = [...open("s"), ...hire("s", "g1", -90, { bg: true }), ...beat("s", "g1", -85, -60), ...hire("s", "g2", -50, { from: "g1" }), ...beat("s", "g2", -45, 60)]; same(evs, 0, 20, { s: ["g1", "g2"] });
  const r = page([...evs, end("s", "g1", 5)], 0, 30, (W, l, t) => { const o = people(W, "s"); assert.ok(t < NOW + 3 || o.has("g2")); }); assert.ok(elsewhere(g.sessions.get("s"), r.t).has("g2")); assert.equal(g.officeState(g.sessions.get("s"), r.t).subs.find((a) => a.id === "g2").ended, null);
});
test("agents: nine at once, one after the other, and all have an office of their own", () => {
  const ids = [..."123456789"].map((k) => "g" + k), evs = [...open("s"), ...ids.flatMap((a, i) => [...hire("s", a, 5 + i * .3, { bg: true }), ...beat("s", a, 12 + i, 90)])], { W } = same(evs, 0, 60, { s: ids });
  assert.equal(new Set([...W.men.values()].filter((p) => p.role === "sub").map((p) => p.home)).size, 9);
});
test("agents: one long command without a sign of life for half an hour keeps its place", () => {
  const evs = [...open("s", -2000), ...hire("s", "g1", -1900, { bg: true }), ...work("s", "g1", -1890, null, "Bash", { command: "make all" })]; same(evs, 0, 5, { s: ["g1"] }); assert.equal(g.officeList([...g.sessions.values()]).length, 1);
});
test("agents: a session that waits for you keeps its people however long it waits", () => {
  const evs = [...open("s", -9000), ...hire("s", "g1", -8900, { bg: true }), ...work("s", "g1", -8800), ev("s", "PermissionRequest", -8700, { tool_name: "Bash", ...by("g1") })], { W } = same(evs, 0, 5, { s: ["g1"] }); assert.ok(people(W, "s").has("g1"));
  assert.equal(g.officeState(g.sessions.get("s"), clock - 4).mode, "wait");
});
test("agents: without a room in the plan one is in the break room, never left out", () => {
  page([...open("s"), ...hire("s", "g1", -90), ...beat("s", "g1", -80, 60)], 0, .2, (W, l, t, offices, P) => { const bare = { ...P, rooms: new Map([...P.rooms].filter(([k]) => !k.includes("|desk"))) }, V = g.officeWorld(); g.officeStep(V, bare, offices, t, 5, .1, false); const p = V.men.get("s|g1"); assert.ok(p); assert.equal(p.home, "@s|breakroom"); });
});
test("agents: only who has really finished rests in the break room", () => {
  const evs = [...open("s"), ...hire("s", "g1", -90, { bg: true }), ...beat("s", "g1", -80, -20), end("s", "g1", -10), ...hire("s", "g2", -90, { bg: true }), ...beat("s", "g2", -80, 60)], { W } = same(evs, 0, 20, { s: ["g2"] });
  assert.equal(W.men.get("s|g1").at.r.id, "breakroom"); assert.notEqual(W.men.get("s|g2").at.r.id, "breakroom");
});
