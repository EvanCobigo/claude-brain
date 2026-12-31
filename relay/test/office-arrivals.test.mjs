// Nobody and nothing just appears in the office: who is new comes out of a staff lift and carries what is to be done; who leaves goes the same way back.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ OFFICE, OROOM, OFF_TEMPS, BREAK, officePlan, officeShift, officeMove, officeMore, officeWalls, officeWorld, officeStep, officeDesks, officeState, officePlaces, officeSlots, officeShell, officeHits, OFF, whereIs, wayTo, liftAt, innGate, innSlot, inBox, cuts, spotOf, inRoom, shaper, drawPerson })"), T0 = Date.now() / 1000 - 400, H = 3600;
const sess = (id, evs, root = "/w/shop", t = 0) => { const s = D.api.newSession(id); s.root = root; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: root, ...event, session_id: id } })); s.state = D.api.build(s); s.last = Math.max(s.state.last || 0, Date.now() / 1000 - 5); return s; };
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, ...more } }), ask = (prompt, ts) => ev("UserPromptSubmit", ts, { prompt }), sub = (id, ts) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore" }), done = (id, ts) => ev("SubagentStop", ts, { agent_id: id });
const call = (tool_name, tool_input, ts, secs = .5) => { const o = { tool_name, tool_input, tool_use_id: "t" + ++n }; return [ev("PreToolUse", ts, o), ev("PostToolUse", ts + secs, { ...o, tool_response: {} })]; }, grep = (ts) => call("Grep", { pattern: "p" + ts }, ts);
const start = [ev("SessionStart", T0), ask("fix the cart", T0 + 1)];

// several sessions { id: events } played from T0 + from on. Every step is checked: nobody jumps, walks through a wall or through the shut doors of a lift, comes or goes anywhere but in a shut cabin.
// opt.load: { id: secs }: until then only the head of that session is here; opt.hide: { id: secs }: until then nobody knows of it; opt.still: how many steps may put people in place at once (the first one)
function play(all, secs, see = () => {}, { from = 0, step = .1, calm = false, load: late = {}, hide = {}, free = 0, still = 1 } = {}) {
  const W = g.officeWorld(), M = g.officePlaces(), was = new Map(), came = new Map(), most = {}; let P = null, sig = ""; const memo = new Map();
  for (let i = 0; i * step < secs; i++) {
    const at = i * step, t = T0 + from + at, now = 100 + at, list = Object.keys(all).filter((id) => at >= (hide[id] || 0) && all[id].some((e) => e.ts <= t)).map((id) => { const l = all[id].filter((e) => e.ts <= t), root = "/w/" + id[0]; let q = memo.get(id); if (!q || q.n !== l.length) memo.set(id, q = { n: l.length, s: sess(id, l, root) }); return q.s; }); g.officeSlots(M, list);
    const offices = list.map((s) => { let d = g.officeState(s, t); if (at < (late[s.id] || 0)) d = { ...d, mode: "load", subs: [], crew: [], tasks: [], given: null }; return { d, ...M.at.get(s.id), desks: g.officeDesks(d.crew) }; }), plan = offices.map((o) => { const q = most[o.d.id] ||= { desks: 0, more: {} }; q.desks = Math.max(q.desks, o.desks.n); for (const [k, v] of Object.entries(g.officeMore(o.d.info, o.d.crew.length))) q.more[k] = Math.max(q.more[k] || 0, v); return { id: o.d.id, repo: o.repo, k: o.k, n: o.n, desks: q.desks, more: { ...q.more } }; });
    const s = JSON.stringify([M.repos, plan]), grew = s !== sig; if (grew) {
      const old=P;
      sig=s; P=g.officePlan(plan,M.repos); P.walls=g.officeWalls(P);
      if (old) {
        const move=g.officeShift(old,P);
        g.officeMove(W,move);
        // Compare the step in the new frame, including the previous position.
        for (const pos of was.values()) {
          const [dx,dz]=move(...pos);
          pos[0]+=dx; pos[1]+=dz;
        }
      }
    } const doors = new Map(P.house.inns.map((h) => [h.key, g.liftAt(W, h.key).d0 || 0])); g.officeStep(W, P, offices, t, now, step, calm, null);
    for (const [k, p] of W.men) {
      const o = was.get(k), w = g.whereIs(P, p.x, p.z); assert.equal(p.fade, 1, "always there as a whole"); const inn = P.house.inns.find((h) => { const [a, b] = h.lift.f.back(p.x, p.z); return Math.abs(a) < .9 && b > -.02 && b < .12; }); if (inn && !calm) assert.ok(g.liftAt(W, inn.key).d0 > .8, k + " in the doorway while the doors are shut");
      if (!o) { came.set(k, w.inn && p.ride ? w.inn.key : "there"); if (i >= still && !calm && !free) { assert.ok(w.inn, `${k} appears at ${at.toFixed(1)} s outside a lift`); assert.equal(g.liftAt(W, w.inn.key).d0, 0, k + ": its doors are shut"); } }
      else if (!calm) assert.ok(Math.hypot(p.x - o[0], p.z - o[1]) < (g.OFFICE.fast + .9) * step + .02 + (grew ? g.OFFICE.step : 0), k + " jumps at " + at.toFixed(1));
      if (!calm) { const bad = P.walls.find((q) => q.y < 1 && q.lo < 1 && g.inBox(q.b, p.x, p.z, -.001)); assert.ok(!bad, k + " in a wall"); }
    }
    if (!calm) for (const [k, o] of was) if (!W.men.has(k) && P.by.has(k.split("|")[0])) { const w = g.whereIs(P, o[0], o[1]); assert.ok(w.inn, `${k} is gone at ${at.toFixed(1)} s, not in a lift`); assert.equal(g.liftAt(W, w.inn.key).d0, 0, k + " is gone behind shut doors"); }
    { const l = [...W.men.values()].filter((p) => p.slot != null && !p.way); for (const [j, p] of l.entries()) for (const q of l.slice(j + 1)) assert.ok(p.inn !== q.inn || Math.hypot(p.x - q.x, p.z - q.z) > .4, "two in one place in a cabin "); }
    was.clear(); for (const [k, p] of W.men) was.set(k, [p.x, p.z]); see(W, P, at, offices, doors);
  } return { W, P, came };
}
const roomAt = (P, p) => g.whereIs(P, p.x, p.z).room?.key;

test("arrivals: a subagent comes out of a staff lift with its parcel, puts it onto its own desk and sits down", () => {
  const seen = [], drops = []; let sat = 0; const { came } = play({ a: [...start, sub("g1", T0 + 8)] }, 60, (W, P, at) => { const p = W.men.get("a|g1"); if (!p) return; const s = (p.ride ? "lift" : roomAt(P, p) || "way") + ":" + (p.carry || "-"); if (seen.at(-1) !== s) seen.push(s); for (const [k, q] of W.drops) if (k.startsWith("a|g1") && !drops.length) { drops.push(at); assert.equal(q.room, "a|desk0"); assert.equal(q.you, false); assert.equal(p.act, "put"); assert.equal(roomAt(P, p), "a|desk0", "he stands at his desk"); const D = g.inRoom(P.rooms.get("a|desk0"), g.OROOM.desk.drop); assert.ok(Math.hypot(D[0] - p.x, D[2] - p.z) < .6, "within reach"); } if (p.sit && p.there && !sat) sat = at; });
  assert.equal(came.get("a|g1"), "inn0"); assert.equal(seen.join(" "), "lift:parcel way:parcel a|desk0:parcel a|desk0:-"); assert.equal(drops.length, 1); assert.ok(sat > drops[0] && sat < 45, "then sits: " + sat);
});
test("arrivals: the parcel in the hands meets the place where it lies, on both desks", () => {
  for (const [id, i] of [["desk", 4], ["boss", 11]]) { const s = g.spotOf({ id }, i), goal = g.OROOM[id].drop, m = g.shaper(), fig = {}; let q; for (let t = 0; t < 1.34; t += .02) { m.clear(); q = g.drawPerson(m, { x: s.a, y: 0, z: s.b, face: 0, act: "put", since: t, now: 5 + t, dt: .02, fig, seed: 3, size: .9, kind: "post", you: true, goal, detail: 2 }); } assert.ok(Math.hypot(q.thing[0] - goal[0], q.thing[1] - .12 - goal[1], q.thing[2] - goal[2]) < .05, `${id}: ${q.thing.map((v) => v.toFixed(2))}`); const d = g.OROOM[id].desk; assert.ok(goal[0] - .17 > d.a0 && goal[0] + .17 < d.a1 && goal[2] - .14 > d.b0 && goal[2] + .14 < d.b1, "on the desk"); }
});
test("arrivals: a Claude whose session starts while one looks comes by lift, brings its first prompt itself, and its accountant comes too", () => {
  const b = [ev("SessionStart", T0 + 10), ask("a new page", T0 + 10.2)]; let blue = null; const carried = new Set(), { came, W, P } = play({ a: start, b }, 70, (W, P) => { const p = W.men.get("b|main"); if (p?.carry) carried.add(p.carry + p.you); for (const q of W.drops.values()) if (q.room === "b|boss") blue ??= [q.you, roomAt(P, p)]; });
  assert.match(came.get("b|main"), /^inn/); assert.match(came.get("b|clerk"), /^inn/); assert.equal(came.get("a|main"), "there"); assert.ok(![...came.keys()].some((k) => /^b\|p\d/.test(k)), "nobody else had to bring it"); assert.ok(carried.has("parceltrue")); assert.deepEqual(blue, [true, "b|boss"]); assert.equal(roomAt(P, W.men.get("b|main")), "b|boss"); assert.equal(roomAt(P, W.men.get("b|clerk")), "b|pool0");
});
test("arrivals: a later prompt is brought by one messenger, who stays and fetches the next one at the lift; prompts close together plug in separately", () => { g.BREAK.chance = 0;
  const shown=new Set(); let most = 0, drops = new Set(), P0 = null; const { came, W } = play({ a: [...start, ask("and the footer", T0 + 10), ask("and the header", T0 + 10.3), ask("one more", T0 + 62)] }, 200, (W, P) => { const l = [...W.men.values()].filter((p) => p.role === "post"); const q=W.staff.get("a"); if(q?.socket) shown.add(q.wallGoal); P0 = P; most = Math.max(most, l.length); for (const [k, q] of W.drops) { drops.add(k); assert.ok(q.you && q.room === "a|boss"); } }, { from: 2 });
  assert.equal(most, 1); assert.deepEqual([...came.keys()].filter((k) => /\|p\d/.test(k)), ["a|p1"]); assert.equal(drops.size,3); assert.deepEqual([...shown],["and the footer","and the header","one more"]); const post = W.men.get("a|p1"); assert.equal(roomAt(W.plan || P0, post), "a|pool5"); assert.ok(!post.carry || post.carry === "cup");
});
test("arrivals: a burst of twelve subagents rides in a few cabins, and everybody gets to an office of his own", () => {
  const evs = [...start]; for (let i = 0; i < 12; i++) evs.push(sub("g" + i, T0 + 10 + i * .1)); let ten = null, last = 0, most = 0; const { W, P, came } = play({ a: evs }, 75, (W, P, at) => { const l = [...W.men.values()].filter((p) => p.role === "sub"), out = l.filter((p) => !g.whereIs(P, p.x, p.z).inn); most = Math.max(most, l.filter((p) => p.ride).length); if (out.length >= 10) ten ??= at; if (out.length < 12) last = at; });
  assert.ok(ten < 21, `ten are out after ${(ten - 10).toFixed(1)} s`); assert.ok(last < 24, "all after " + (last - 10).toFixed(1)); assert.ok(most <= 6); const l = [...W.men.values()].filter((p) => p.role === "sub"); assert.equal(l.length, 12); assert.equal(new Set(l.map((p) => roomAt(P, p))).size, 12); assert.ok(l.every((p) => /\|desk\d+$/.test(roomAt(P, p)) && p.there)); assert.ok(l.every((p) => came.get(p.key) === "inn0"));
});
test("arrivals: who does a task comes by lift, waits for the next one at a desk of its own, typing only the murmur, and never leaves", () => { g.BREAK.chance = 0;
  const evs = [...start]; for (let i = 0; i < 9; i++) evs.push(...grep(T0 + 6 + i * .3)); evs.push(...grep(T0 + 150)); const desks = new Map(), acts = new Set(); let most = 0, sat = 0, again = false; const { came, W } = play({ a: evs }, 260, (W, P, at) => { const l = [...W.men.values()].filter((p) => p.role === "temp"); most = Math.max(most, l.length); const here = l.filter((p) => p.there && p.at?.r?.id === "pool"); sat = Math.max(sat, here.length); assert.equal(new Set(here.map((p) => p.at.r.key)).size, here.length, "two at one desk"); for (const p of here) { assert.notEqual(p.at.r.i, 0, "that is the accountant's"); desks.set(p.key, p.at.r.key); if (p.sit && p.act !== "seat") acts.add(p.act); } if (at > 151 && at < 176 && l.some((p) => desks.has(p.key) && p.plan.length)) again = true; });
  assert.equal(most, g.OFF_TEMPS); assert.ok(sat >= 4, "they sit there together: " + sat); assert.deepEqual([...acts].filter((x) => !["rest", "think", "type"].includes(x)), []); assert.ok(again, "a new task sends one of them off from there"); assert.equal([...came.keys()].filter((k) => /\|t\d/.test(k)).length, 5, "nobody else had to come for it"); assert.ok([...came].every(([k, v]) => !/\|t\d/.test(k) || /^inn/.test(v))); const end = [...W.men.values()].filter((p) => p.role === "temp"); assert.equal(end.length, 5, "all of them are still here"); assert.ok(end.every((p) => p.there && p.at.r.id === "pool" && p.murmur), "at their desks: " + end.map((p) => p.at?.r.id + p.act));
});
test("arrivals: a subagent that has finished stays, one that was stopped goes home at once; and one that gets work again walks back, or turns round in the lift", () => {
  let Q = null; const { W } = play({ a: [...start, sub("g1", T0 + 6), done("g1", T0 + 40)] }, 215, (W, P) => { Q = P; }); assert.equal(roomAt(Q, W.men.get("a|g1")), "@a|breakroom");
  let back = 0; const id = (ts) => sub("g1", ts), p2 = play({ a: [...start, sub("g1", T0 + 6), done("g1", T0 + 30), sub("g1", T0 + 60)] }, 100, (W, P, at) => { if (at > 58) { assert.ok(W.men.has("a|g1")); if (roomAt(P, W.men.get("a|g1")) === "a|desk0") back++; } }); assert.equal([...p2.came.keys()].filter((k) => k === "a|g1").length, 1); assert.ok(back > 0, "it just walked back to its office");
  // wanted again at the very moment the doors shut on it: made by hand
  const W2 = g.officeWorld(), P = g.officePlan([{ id: "a", repo: "r", k: 0, n: 0, desks: 1, more: {} }]), agent = { id: "g1", n: 1, started: T0, ended: null, good: false, state: "working", text: "" }, d = { id: "a", mode: "rest", live: true, subs: [agent], tasks: [], given: null, answered: null, start: T0, last: T0, info: {} }, o = [{ d, desks: new Map([["g1", 0]]) }]; let t = T0, last = null, shut = 0, home = false; const go = (secs, f = () => false) => { for (let i = 0; i < secs * 20; i++) { t += .05; g.officeStep(W2, P, o, t, t - T0 + 100, .05, false, null); const p = W2.men.get("a|g1"); if (p && last) assert.ok(Math.hypot(p.x - last[0], p.z - last[1]) < .22); last = p && [p.x, p.z]; if (f(p)) return true; } return false; };
  go(2); Object.assign(agent, { ended: t, state: "failed" }); assert.ok(go(60, (p) => p.slot != null && p.there), "he stands in the cabin"); agent.ended = null; assert.ok(go(40, (p) => { assert.ok(p, "he is still here"); return p.there && p.at?.r?.key === "a|desk0"; }), "and comes out again");
});
test("arrivals: a page that is opened in the middle shows everybody in place at once, also when the events come a little later; nobody brings an old prompt", () => {
  const evs = [...start]; for (let i = 0; i < 5; i++) evs.push(sub("g" + i, T0 + 2 + i)); evs.push(ev("PreToolUse", T0 + 9, { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: "z" }));
  const one = play({ a: evs }, 3, (W, P, at) => { if (!at) { assert.equal(W.men.size, 8); assert.ok([...W.men.values()].every((p) => p.there && !p.ride)); assert.equal(W.drops.size, 0); } }, { from: 12 }); assert.ok([...one.came.values()].every((v) => v === "there")); assert.ok(![...one.W.men.values()].some((p) => p.role === "post"));
  const two = play({ a: evs }, 6, (W, P, at) => { if (at > 5.05) assert.ok([...W.men.values()].filter((p) => p.role !== "temp").every((p) => p.there)); }, { from: 12, load: { a: 5 }, free: 1 }); assert.equal(two.W.men.size, 8); assert.ok([...two.came.values()].every((v) => v === "there"));
});
test("arrivals: a session that comes back after a while walks in too, and with reduced motion everything is simply there", () => {
  const { came } = play({ a: start, b: [ev("SessionStart", T0 - 300), ask("long ago", T0 - 290)] }, 40, () => {}, { hide: { b: 8 } }); assert.match(came.get("b|main"), /^inn/); assert.ok(![...came.keys()].some((k) => /b\|p\d/.test(k)));
  let doors = 0, lies = new Set(), calmOk = true; play({ a: [...start, sub("g1", T0 + 6), ask("more", T0 + 8), ...grep(T0 + 9), done("g1", T0 + 20)] }, 140, (W, P) => { for (const h of P.house.inns) doors = Math.max(doors, g.liftAt(W, h.key).d0 || 0); for (const k of W.drops.keys()) lies.add(k.split("|")[1]); for (const p of W.men.values()) if (p.way || p.ride || p.carry === "parcel" && p.you) calmOk = false; }, { calm: true }); assert.equal(doors, 0); assert.deepEqual([...lies], ["g1"]); assert.ok(calmOk, "nobody walks or carries");
});
test("arrivals: a long mixed day with four sessions: nobody ever appears, vanishes or passes shut doors", () => {
  let k = 7; const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647, all = {}; for (const [j, id] of ["a", "b", "c", "a2"].entries()) { const l = all[id] = [ev("SessionStart", T0 + j * 14), ask("go " + id, T0 + 1 + j * 14)]; for (let i = 0; i < 26; i++) { const t = T0 + 5 + j * 14 + rnd() * 120, r = rnd(), g = "g" + i; if (r < .35) l.push(sub(g, t), done(g, t + 3 + rnd() * 50)); else if (r < .5) l.push(ask("p" + i, t)); else if (r < .8) l.push(...grep(t)); else l.push(...call("Read", { file_path: `/w/${id}/${i}.js` }, t)); } l.sort((x, y) => x.ts - y.ts); }
  const { came, W } = play(all, 760); for (const q of W.staff.values()) assert.equal(q.mail.length, 0, "every prompt plugged in"); assert.ok([...came.values()].filter((v) => /^inn/.test(v)).length > 30); const left = [...W.men.values()].filter((p) => p.role !== "boss" && p.role !== "clerk"); assert.ok(left.length > 20, "everybody is still here"); assert.ok(left.every((p) => p.there && !p.ride && !p.leaving && !p.plan.length), "and waits"); for (const [j, p] of left.entries()) for (const q of left.slice(j + 1)) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > .4, p.key + " in " + q.key);
});
test("arrivals: the places in and before the staff lifts are free, and you can't walk in", () => {
  const P = g.officePlan([{ id: "a", repo: "r", k: 0, n: 0, desks: 1, more: {} }, { id: "b", repo: "q", k: 0, n: 1, desks: 1, more: {} }]); P.walls = g.officeWalls(P); g.officeShell(g.shaper(), P); g.OFF.world ||= g.officeWorld(); for (const h of P.house.inns) { for (let i = 0; i < 12; i++) assert.ok(!g.officeHits(P, ...h.lift.f.at(...g.innGate(i)), false, .15), "gate " + i); for (let i = 0; i < 6; i++) { const [x, z] = h.lift.f.at(...g.innSlot(i)); assert.equal(g.whereIs(P, x, z).inn?.key, h.key); assert.ok(g.officeHits(P, x, z, false)); } }
});
