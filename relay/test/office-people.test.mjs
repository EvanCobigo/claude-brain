// Who runs errands in the office: Claude gets up only for what matters, the accountant fetches files, at most five others do everything else.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const names = "({ officeTask, officeOut, officeFiles, OFF_TEMPS, OFFICE, OROOM, OFF, SIGNS, sessions, officeList, officePlaces, officeSlots, denRows, denCount, denAt, openWay, cuts, inBox, liftAt, officeCarry, officePlan, officeMore, officeShift, officeMove, officeShell, officeSigns, OFF_TALL, drawPerson, inRoom, officeWalls, officeHits, officeWalkStep, officeWorld, officeStep, officeUp, officeDesks, whereIs, wayTo, wayLong, spotOf, roomOfCall, officeState, officeSay, officeTap, officeGo, officeWalk, officeCard, officeKey, furnish, shaper, litAt, lens, officeCam, drawOffice, SOUND, camera, setLook })", D = load(), g = D.get(names), T0 = Date.now() / 1000 - 30, H = 3600;
const sess = (V, id, evs, root = "/w/shop") => { const s = V.api.newSession(id); s.root = root; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: root, ...event, session_id: id } })); s.state = V.api.build(s); s.last = s.state.last; return s; };
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, ...more } }), ask = (prompt, ts) => ev("UserPromptSubmit", ts, { prompt }), pre = (tool_name, tool_input, ts, more = {}) => ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id: "t" + ++n, ...more });
const start = [ev("SessionStart", T0), ask("fix the cart", T0 + 1)];

// one session played from T0 on, a step of 1/20 s: see(world, plan, t) after every step
function play(evs, secs, see, { from = 0, step = .05, me = null } = {}) {
  const W = g.officeWorld(); let P = null, sig = "", desks = null; for (let i = 0; i * step < secs; i++) { const t = T0 + from + i * step, s = sess(D, "a", evs.filter((e) => e.ts <= t)); if (!s.state.calls && !s.events.length) continue; const d = g.officeState(s, t); desks = g.officeDesks(d.crew); const more = g.officeMore(d.info, d.crew.length); if (sig !== desks.n + JSON.stringify(more)) { sig = desks.n + JSON.stringify(more); const old=P; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); if(old) g.officeMove(W,g.officeShift(old,P),me); } g.officeStep(W, P, [{ d, desks }], t, 100 + i * step, step, false, me); see(W, P, t, d); } return W;
}
const sub = (id, ts, more = {}) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore", ...more });

const post = (tool_name, tool_input, ts, id, more = {}) => ev("PostToolUse", ts, { tool_name, tool_input, tool_use_id: id, tool_response: {}, ...more }), call = (tool, input, ts, secs = .5) => { const a = pre(tool, input, ts); return [a, post(tool, input, ts + secs, a.event.tool_use_id)]; }, file = (n) => ({ file_path: `/w/shop/${n}.js` });
const watch = (evs, secs, opt = {}) => { const log = new Map(), out = { log, most: 0, binned: 0, papers: 0, world: null, carried: new Set(), jumps: 0 }, was = new Map(); let plan = null;   // who stands at the back wall goes a step with it when the room gets deeper
  out.world = play(evs, secs, (W, P, t, d) => {
  if (plan && plan !== P) {
    const shift=g.officeShift(plan,P);
    for (const last of was.values()) {
      const [dx,dz]=shift(...last);
      last[0]+=dx; last[1]+=dz;
    }
  }
  let temps = 0; plan ??= P; for (const p of W.men.values()) { if (p.role === "temp") temps++; const l = log.get(p.key) || []; log.set(p.key, l); const at = p.there && p.at?.r ? `${p.at.r.id}:${p.act}` : null; if (at && l.at(-1) !== at) l.push(at); if (p.carry) out.carried.add(p.role + ":" + p.carry); const o = was.get(p.key); if (o && Math.hypot(p.x - o[0], p.z - o[1]) > (g.OFFICE.fast + .9) * (opt.step || .1) + .02 + (P !== plan ? g.OFFICE.step : 0)) out.jumps++; was.set(p.key, [p.x, p.z]); const bad = P.walls.find((w) => w.y < 1 && w.lo < 1 && p.x > w.b[0] && p.x < w.b[2] && p.z > w.b[1] && p.z < w.b[3]); assert.ok(!bad, p.key + " not through a wall"); }
  plan = P; out.most = Math.max(out.most, temps); const q = W.staff.get("a"); if (q) { out.binned = q.binned; out.papers = Math.max(out.papers, q.papers.length); } opt.see?.(W, P, t, d); }, { step: .1, ...opt }); return out; };
const of = (o, who) => (o.log.get("a|" + who) || []).join(" ");

test("people: a search or a test brings somebody in, who does it in its room, leaves a paper on the desk and goes back to work; Claude picks it up while seated", () => {
  const o = watch([...start, ...call("Grep", { pattern: "x" }, T0 + 3), ...call("Bash", { command: "npm test" }, T0 + 5, 6)], 150); assert.equal(o.jumps, 0);
  assert.match(of(o, "t1"), /printroom:copy.*boss:drop.*pool:rest/); assert.match(of(o, "t2"), /testlab:check.*boss:drop.*pool:rest/); assert.doesNotMatch(of(o, "main"), /library|printroom|testlab|archive|phones/); assert.match(of(o, "main"), /boss:grab.*boss:skim boss:toss/); assert.ok(o.binned >= 1); assert.ok(o.carried.has("temp:paper")); assert.equal([...o.world.men.values()].filter((p) => p.role === "temp").length, 8, "the standby crew stays"); assert.equal(o.world.staff.get("a").papers.length, 0);
});
test("people: never more than twelve at once, what comes then waits, and nothing is forgotten", () => {
  const evs = [...start]; for (let i = 0; i < 24; i++) evs.push(...call(["Grep", "WebFetch", "Bash"][i % 3], [{ pattern: "p" + i }, { url: "https://example.org/" + i }, { command: "npm test" }][i % 3], T0 + 3 + i * .8, 1)); let sheets = 0; const had = new Set(), o = watch(evs, 170, { see: (W) => { const q = W.staff.get("a"); for (const x of q.papers.concat(q.sheaf)) if (!had.has(x)) { had.add(x); sheets += x.n; } } });
  assert.equal(o.most, g.OFF_TEMPS); assert.equal(sheets, 24, "every task ends as a paper that Claude gets"); assert.ok(o.binned >= 1 && o.binned < 24, "a single errand can return several sheets"); assert.equal(o.world.staff.get("a").todo.length, 0);
});
test("people: one who has a command in the background stays as long as it runs", () => {
  const input = { command: "npm run dev", run_in_background: true }, a = pre("Bash", input, T0 + 3), evs = [...start, a, ev("PostToolUse", T0 + 3.2, { tool_name: "Bash", tool_input: input, tool_use_id: a.event.tool_use_id, tool_response: { backgroundTaskId: "b1" } }), ...call("KillShell", { shell_id: "b1" }, T0 + 50)]; let at40 = "", end = 0;
  const o = watch(evs, 90, { see: (W, P, t) => { const p = W.men.get("a|t1"); if (p && Math.abs(t - T0 - 45) < .06) at40 = p.at.r.id + ":" + p.act; } }); assert.equal(at40, "testlab:check"); assert.match(of(o, "t1"), /testlab:check.*boss:drop/);
});
test("people: the accountant fetches the very book the file is, reads it, brings it to Claude, and takes it back", () => {
  const spots = new Set(), out = new Set(); let last = []; const evs = [...start, ...call("Read", file("a"), T0 + 3), ...call("Read", file("b"), T0 + 3.5), ...call("Bash", { command: "cat c.js" }, T0 + 4)], o = watch(evs, 260, { see: (W, P, t, d) => { const p = W.men.get("a|clerk"); if (p.there && p.at?.i >= 100) spots.add(p.act + p.at.i); last = g.officeOut(W, "a"); for (const k of last) out.add(k); } });
  const l = of(o, "clerk"); assert.match(l, /library:reach.*library:read.*boss:drop.*boss:grab.*library:shelve/, l); for (const k of [0, 1, 2]) { assert.ok(spots.has("reach" + (100 + k)), "takes " + k); assert.ok(spots.has("shelve" + (100 + k)), "puts back " + k); assert.ok(out.has(k)); } assert.deepEqual([...last], [], "all of them are on the shelf again"); assert.match(of(o, "main"), /boss:read/); assert.doesNotMatch(of(o, "main"), /library/); assert.equal(o.jumps, 0);
});
test("people: Claude handles edits, commits and pushes and receives test failures at the desk", () => {
  const edit = watch([...start, ...call("Read", file("a"), T0 + 2), ...call("Edit", { ...file("b"), old_string: "a", new_string: "b" }, T0 + 4)], 120); assert.match(of(edit, "main"), /library:reach.*boss:read.*boss:type/); assert.equal(edit.jumps, 0);
  const git = watch([...start, ...call("Bash", { command: "git commit -m 'x'" }, T0 + 4), ...call("Bash", { command: "git push origin main" }, T0 + 6)], 110); assert.match(of(git, "main"), /archive:grab.*archive:file.*phones:phone/); assert.ok(git.carried.has("boss:folder"));
  const a = pre("Bash", { command: "npm test" }, T0 + 4), bad = watch([...start, a, ev("PostToolUseFailure", T0 + 6, { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: a.event.tool_use_id, error: "Exit code 1" })], 80);
  assert.match(of(bad,"main"), /boss:grab boss:skim boss:drop/);
  assert.doesNotMatch(of(bad,"main"), /testlab:grab/);
  assert.ok([...bad.log.values()].some(actions=>/testlab:grab.*boss:drop/.test(actions.join(" "))), "an employee delivers the incident");
  const news = watch([...start, ...call("Write", { ...file("new"), content: "x" }, T0 + 4)], 90); assert.doesNotMatch(of(news, "main"), /library/, "a new file has no book on the shelf yet"); assert.match(of(news, "clerk"), /library:shelve/, "it gets its place there afterwards");
});
test("people: a page opened in the middle shows the standby crew, even in a quiet session", () => {
  const evs = [...start]; for (let i = 0; i < 9; i++) evs.push(...call("Grep", { pattern: "p" + i }, T0 + 2 + i * .2)); evs.push(pre("Bash", { command: "npm test" }, T0 + 9)); let first = null; play(evs, .3, (W) => { first ||= [...W.men.values()].map((p) => `${p.role}:${p.there}`).sort().join(); }, { from: 12 }); assert.equal(first, ["boss:true", "clerk:true", ...Array(8).fill("temp:true")].join(), "whoever came for an earlier task has not left");
  const quiet = watch(start, 60); assert.deepEqual([...quiet.world.men.values()].map((p) => p.role).sort(), ["boss", "clerk", "post", ...Array(8).fill("temp")], "nobody had a task; whoever brought the prompt waits for the next one"); assert.equal(quiet.most, 8);
});
test("people: with a long busy session everybody stays close to the events", () => {
  const evs = [...start]; for (let i = 0; i < 120; i++) evs.push(...(i % 4 === 3 ? call("Edit", { ...file("e" + i % 7), old_string: "a", new_string: "b" }, T0 + 3 + i) : i % 4 ? call("Read", file("r" + i % 30), T0 + 3 + i) : call("Grep", { pattern: "p" + i }, T0 + 3 + i))); const o = watch(evs, 380, { step: .1 }), q = o.world.staff.get("a"); assert.equal(q.self.length + q.todo.length + q.reads.length + q.papers.length, 0, "all of it is done a while after the last event"); assert.equal(o.jumps, 0);
});
test("people: also with a job always waiting, Claude reads in between what lies on its desk", () => {
  const evs = [...start]; for (let i = 0; i < 60; i++) evs.push(...call(i % 2 ? "Edit" : "Grep", i % 2 ? { ...file("e" + i % 5), old_string: "a", new_string: "b" } : { pattern: "p" + i }, T0 + 3 + i * 1.5)); let most = 0, busy = 0; const o = watch(evs, 90, { step: .1, see: (W, P, t) => { const q = W.staff.get("a"); most = Math.max(most, q.papers.length); if (t < T0 + 88 && /skim/.test(W.men.get("a|main").act)) busy++; } }); assert.ok(busy > 10, "it reads while the work goes on"); assert.ok(most < 20, `${most} sheets lay there at most`); assert.ok(o.binned >= 1, "and throws it away");
});
