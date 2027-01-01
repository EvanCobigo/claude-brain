// The office at work: Claude's telephone and who it calls, how they react, what is written on an errand, breaks, and the typing of those who have nothing to do.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ CALL, CALL_ROLL, phoneRoll, seatAt, OTEL, OROOM, OPI, OFF, OFFICE, SOUND, PERSON_ACTS, canCall, callLeft, phoneAct, telUp, stir, shaper, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, officeTalk })"), T0 = Date.now() / 1000 - 60;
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
const calls = (evs, secs, opt = {}, see = () => {}) => { const l = []; play(evs, 2, secs, (W, P, t, d, now) => { const C = W.men.get("a|main")?.call; if (C && l.at(-1)?.C !== C) l.push({ C, t, t0: C.t0 }); if (C) { l.at(-1).end = now; l.at(-1).to = C.to.slice(); } see(W, P, t, d, now, C); }, opt); return l; };

test("phone: Claude calls an assistant and the accountant, once for each errand, and nobody for its own work", () => {
  const l = calls([...start, ...call("Grep", { pattern: "x" }, T0 + 5), ...call("Read", { file_path: "/w/shop/a.js" }, T0 + 20), ...call("Edit", { file_path: "/w/shop/a.js", old_string: "a", new_string: "b" }, T0 + 50)], 80);
  assert.equal(l.map((x) => x.to.join()).join(" "), "a|t1 a|clerk"); for (const x of l) assert.ok(x.end - x.t0 <= 2 && x.end - x.t0 > 1, "two seconds at most: " + (x.end - x.t0)); assert.equal(calls(start, 40).length, 0, "no errand, no call");
});
test("phone: for a new subagent the call comes first, then it walks in, and it is there at once all the same", () => {
  let seen = null, out = null; const l = calls([...start, sub("g1", T0 + 8)], 20, {}, (W, P, t, d, now) => { const p = W.men.get("a|g1"); if (p && seen == null) seen = t; if (p && !p.ride && out == null) out = now; });
  assert.equal(l.length, 1); assert.equal(l[0].to.join(), "a|g1"); assert.ok(seen - T0 - 8 < .11, "in the picture at once"); assert.ok(l[0].t - seen < .11, "the call begins with it"); assert.ok(out >= l[0].t0 - .06, "the call starts before it walks in"); assert.ok(out - l[0].t0 < 1.6, "and no later than ever");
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
  const [a, , b] = g.OTEL.boss, s = g.OROOM.boss.spots[0]; assert.ok(Math.hypot(a - s.a - g.CALL_ROLL.right, b - s.b) < .7, "within reach"); const tris = (tel) => { const m = g.shaper(); g.stir(m, "boss", (p) => p, { seed: 1, tests: [], tel }, 1, false); return m.n; }; assert.ok(tris(false) > tris(true));
  assert.ok(g.PERSON_ACTS.includes("dial"));
});
test("phone: hands that are full make no call", () => {
  const S = { boss: {} }, p = { there: true, act: "stand", books: [], plan: [] }; assert.equal(g.canCall(p, S), "hand"); for (const carry of ["parcel", "paper", "stack"]) assert.equal(g.canCall({ ...p, carry }, S), null); assert.equal(g.canCall({ ...p, stage: "bring" }, S), null); assert.equal(g.canCall({ ...p, sit: {}, at: { r: S.boss, i: 0 } }, S), "desk"); assert.equal(g.canCall({ ...p, sit: {}, at: { r: S.boss, i: 0 }, act: "toss" }, S), null);
});
const sounds = (f) => { const l = [], names = ["trill", "pager", "fork", "digit", "key", "murmur"], was = Object.fromEntries(names.map((k) => [k, g.SOUND[k]])); for (const k of names) g.SOUND[k] = (...a) => { l.push([k, ...a]); }; try { f(l); } finally { Object.assign(g.SOUND, was); } return l; };
const noise = D.get("officeNoise"), rung = (evs, secs, who, see = () => {}) => { const l = []; let on = null; const heard = sounds(() => play(evs, 2, secs, (W, P, t, d, now) => { noise([...W.men.values()], now, .05); const p = W.men.get("a|" + who); if (p?.ring && p.ring !== on) { on = p.ring; l.push({ by: p.by, room: p.at?.r?.id, t: t - T0, start: now - on.t0 }); } see(W, P, t, d, now, p); })); return { l, heard: heard.map((q) => q[0]) }; };
test("called: at the desk the telephone rings, they answer it, and only then they go", () => {
  let act = new Set(), up = 0, went = null, end = null; const { l, heard } = rung([...start, ...call("Read", { file_path: "/w/shop/a.js" }, T0 + 8)], 16, "clerk", (W, P, t, d, now, p) => { const q = p && g.phoneAct(p, now); if (q) { act.add(q.act); if (g.telUp(p, now)) up++; assert.ok(p.sit && !p.way, "sits while it is on the telephone"); end = now; } else if (end && p.way && went == null) went = now; });
  assert.equal(l.length, 1); assert.equal(l[0].by, "desk"); assert.ok(l[0].start >= -g.CALL_ROLL.travel - .06 && l[0].start < .06, "the ring is scheduled as soon as the call starts"); assert.equal([...act].join(), "answer"); assert.ok(up > 8); assert.ok(went >= end && went - end < .3, "off at once afterwards"); assert.equal(heard.filter((k) => k === "trill").length, 1); assert.ok(!heard.includes("pager"));
});
test("called: in the break room the pager buzzes, they look at it, put the cup down and go", () => {
  let act = new Set(), room = [], cup; const { l, heard } = rung([...start, sub("g1", T0 + 4), done("g1", T0 + 12), ...call("SendMessage", { to: "g1", message: "once more" }, T0 + 60), ...call("Grep", { pattern: "x" }, T0 + 63, 8, { agent_id: "g1" })], 85, "g1", (W, P, t, d, now, p) => { const q = p && g.phoneAct(p, now); if (q) act.add(q.act); else if (act.size && cup === undefined) cup = p.carry; if (p?.at?.r && room.at(-1) !== p.at.r.id) room.push(p.at.r.id); });
  assert.equal(l.length, 1); assert.equal(l[0].by, "pager"); assert.match([...act].join(), /^beep/); assert.equal(cup, null); assert.ok(room.includes("printroom")); assert.equal(heard.filter((k) => k === "pager" || k === "trill").join(), "pager");
});
test("called: the two sounds are quiet and not alike, and of many called at once only a few are heard", () => {
  const power = (name, from, to) => { const sr = 16000, d = g.SOUND.sample(name, 0, sr); let q = 0; for (let hz = from; hz < to; hz += 20) { let a = 0, b = 0; for (let i = 0; i < d.length; i++) { a += d[i] * Math.cos(6.2832 * hz * i / sr); b += d[i] * Math.sin(6.2832 * hz * i / sr); } q += a * a + b * b; } return q; };
  assert.ok(power("trill", 600, 900) > 20 * power("trill", 80, 400), "a note"); assert.ok(power("pager", 80, 400) > 20 * power("pager", 600, 900), "a low buzz"); for (const k of ["trill", "pager"]) assert.ok(g.SOUND.loud(k) < g.SOUND.loud("ring") * .6, k);
  const step = D.get("callStep"), S = { boss: {} }, W = g.officeWorld(), man = (key, more) => W.men.set("a|" + key, { key: "a|" + key, sid: "a", id: key, books: [], plan: [], x: +key.slice(1) || 0, z: 0, there: true, act: "rest", ...more }); man("main", { boss: true, sit: {}, at: { r: S.boss, i: 0 } });
  for (let i = 1; i <= 9; i++) { man("t" + i, { role: "temp", sit: {}, at: { r: { key: i % 3 ? "d" + i : "break" }, i: 0 }, home: "d" + i }); D.get("dial")(W, "a", "a|t" + i, "here"); } step(W, S, { id: "a" }, 1, false, { x: 9, z: 0 }); const men = [...W.men.values()].filter((p) => p.ring); assert.equal(men.length, 9); for (const by of ["desk", "pager"]) assert.equal(men.filter((p) => p.by === by && p.loud).length, 2); assert.ok(W.men.get("a|t9").loud, "the nearest first");
});
test("phone: on its way Claude uses the portable one, whatever its free hand can hold", () => {
  const person = D.get("drawPerson"); for (const carry of [null, "folder", "book"]) for (const walk of [null, 1]) { const tris = (tel) => { const m = g.shaper(), fig = {}; for (let i = 0; i < 20; i++) { m.clear(); person(m, { x: 0, y: 0, z: 0, face: 0, act: "stand", since: 1, now: 1 + i * .02, dt: .02, walk, pace: walk ? 1 : 0, carry, fig, seed: 3, kind: "boss", detail: 2, tel }); } return m.n; }; assert.ok(tris(1) > tris(null), `${carry} ${walk}`); }
});

test("the boss chair rolls with the seated boss, stays at the phone between calls and returns home exactly", () => {
  const events = [...start, ...call("Grep", { pattern: "one" }, T0 + 12), ...call("Read", { file_path: "/w/shop/two.js" }, T0 + 14.7)];
  let arrived = false, returned = false, ready = 0, second = false;
  const list = calls(events, 32, {}, (W, P, t, d, now, C) => {
    const boss = W.men.get("a|main"), room = boss.at?.r;
    if (room?.id !== "boss" || !boss.there || !boss.sit) return;
    const chair = W.chairs.get(room.key);
    if (!chair || boss.down !== 1) return;
    const q = boss.sit, home = g.seatAt(room, q.i, q.s, q.turn, q.roll).chair;
    const roll = g.phoneRoll(boss, now);
    assert.ok(Math.abs(chair.a - home.a - roll * g.CALL_ROLL.right) < .001);
    const [x, z] = room.f.at(chair.a, chair.b);
    assert.ok(Math.hypot(boss.x - x, boss.z - z) < .001);
    if (C && now >= C.t0) { assert.equal(roll, 1); arrived = true; }
    if (arrived && !C && roll === 1) ready++;
    if (C?.to.includes("a|clerk")) second = true;
    if (second && !C && roll === 0) { assert.equal(chair.a, home.a); returned = true; }
  });
  assert.equal(list.length, 2);
  assert.ok(arrived && returned && ready > 0);
});

test("the whole boss phone stands on the desk and the left index presses the dial", () => {
  const { drawPerson, bossPhone, frameAt, OFF_TALL } = D.get("({drawPerson, bossPhone, frameAt, OFF_TALL})");
  const [a, , b, yaw] = g.OTEL.boss, seat = g.OROOM.boss.spots[0], desk = g.OROOM.boss.desk;
  for (const x of [-.112, .112]) for (const z of [-.09, .10]) {
    const dx = a + x * Math.cos(yaw) + z * Math.sin(yaw);
    const dz = b - x * Math.sin(yaw) + z * Math.cos(yaw);
    assert.ok(dx > desk.a0 && dx < desk.a1 && dz > desk.b0 && dz < desk.b1);
  }
  const pose = { x: seat.a + g.CALL_ROLL.right, y: 0, z: seat.b, face: seat.face, at: { i: 0 } };
  const deskPhone = bossPhone(pose, { id: "boss", f: frameAt(0, 0, 0, 0) });
  const [left, height, ahead] = deskPhone.dial, dial = [pose.x - left, height, pose.z - ahead];
  const m = g.shaper();
  for (const seed of [2, 3, 7]) {
    const fig = {};
    let hits = 0;
    for (let i = 0; i < 190; i++) {
      const t = i / 100, q = drawPerson(m.clear(), { ...pose, deskPhone, act: "dial", now: t, since: t,
        dt: .01, fig, seed, kind: "boss", size: OFF_TALL * 1.03, down: 1, detail: 2 });
      if (g.CALL.keys.some(at => Math.abs(t - at) < .001)) {
        const tip = q.tips[0];
        assert.ok(Math.hypot(...tip.map((v, j) => v - dial[j])) < .025);
        hits++;
      }
      if (i === 24 || i === 165) {
        assert.ok(Math.hypot(q.thing[0] - (pose.x - deskPhone.fork[0]), q.thing[2] - (pose.z - deskPhone.fork[2])) < .035);
      }
      if (i === 100) assert.ok(Math.hypot(...q.thing.map((v, j) => v - q.head[j])) < .15);
    }
    assert.equal(hits, 3);
  }
});
