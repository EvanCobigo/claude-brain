// Tests of the chip view's rooms (relay/src/chip.html, slot "rooms"): the districts' interiors, their work and the way in and out.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

const errors = [];
function load() {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const con = { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, clock = { t: 1e6 }, D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: con, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ ROOMS, openRoom, closeRoom, roomOpen, roomIdOf, makeRoom, giveJob, jobOf, addRow, show, frame, zoomAt, goInside, proj, cam, aim, DIST, CHIP, get P() { return P; }, get room() { return room; }, get inside() { return inside; }, get M() { return M; } })", ctx);
  return Object.assign(api, { clock });
}
const C = load(), IDS = ["shell", "search", "web", "mcp", "skill", "files", "you"].filter((id) => C.ROOMS.has(id)); let ms = 0, n = 0;
const run = (k) => { for (let i = 0; i < k; i++) { ms += 40; C.clock.t += .04; C.frame(ms); } };
let SID = "s"; const show = (id) => C.show((SID = id)), ev = (o, sid = SID, ts = C.clock.t) => C.addRow({ seq: ++n, ts, event: { session_id: sid, cwd: "/r", ...o } }, true);
const call = (tool_name, tool_input, x = {}, sid = SID) => { const tool_use_id = "u" + ++n; ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...x }, sid); return (r = {}, bad) => ev(bad ? { hook_event_name: "PostToolUseFailure", tool_name, tool_input, tool_use_id, error: "exit 1", ...x } : { hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id, tool_response: r, ...x }, sid); };
const WORK = {
  shell: (i) => call("Bash", { command: ["cargo test", "git push", "ls -la"][i % 3] }), search: (i) => call("Grep", { pattern: "p" + i }), web: (i) => call("WebFetch", { url: `https://s${i % 9}.dev/x` }), mcp: (i) => call(`mcp__srv${i % 8}__do`, {}),
  skill: (i) => call("Skill", { skill: "skill-" + i % 12 }), files: (i) => call(i % 2 ? "Read" : "Edit", { file_path: `/r/dir${i % 9}/f${i % 30}.rs`, old_string: "a", new_string: "b" }),
  you: (i) => { ev({ hook_event_name: "UserPromptSubmit", prompt: "SECRETWORD please do the thing " + i }); return call("AskUserQuestion", { questions: [{ header: "Layout", question: "SECRETWORD", options: [] }] }); },
};
const jobs = (s) => s.men.reduce((k, w) => k + w.q.length + !!w.job, 0);

test("rooms open and close by id, and Claude's hall still opens on its own", () => {
  show("s"); run(2); assert.equal(C.roomOpen(), null); assert.equal(C.openRoom("nowhere"), false);
  for (const id of IDS) { assert.equal(C.openRoom(id), true); assert.equal(C.roomOpen(), id); run(60); assert.equal(C.inside, 1); const d = C.ROOMS.get(id), [x, y] = C.proj(d.u, d.v); assert.ok(Math.abs(x - C.P.bx) < 2 && Math.abs(y - C.P.by) < C.P.ah * .2, "in the middle"); }
  C.goInside(true); run(60); assert.equal(C.roomOpen(), null); assert.equal(C.room, null); assert.equal(C.inside, 1);
  C.openRoom(IDS[0]); run(60); C.closeRoom(); assert.equal(C.roomOpen(), null); run(120); assert.equal(C.inside, 0); assert.equal(C.room, null); assert.ok(Math.abs(C.cam.px) < 1 && Math.abs(C.cam.zoom - 1) < .01);
});
test("zooming in on a room opens it, zooming out leaves it; the chip still opens the hall; empty board stops the zoom", () => {
  for (const id of IDS) {
    C.goInside(false); run(120); const d = C.ROOMS.get(id); for (let i = 0; i < 40 && !C.roomOpen(); i++) { C.zoomAt(1.2, ...C.proj(d.u, d.v)); run(6); } assert.equal(C.roomOpen(), id);
    for (let i = 0; i < 30; i++) { C.zoomAt(.85); run(3); } run(60); assert.equal(C.roomOpen(), null); assert.equal(C.room, null);
  }
  C.goInside(false); run(120); for (let i = 0; i < 15; i++) C.zoomAt(1.2); run(60); assert.equal(C.room, null); assert.equal(C.inside, 1); C.goInside(false); run(120);
});
test("every room draws and answers taps in every state, from every side: empty, busy, failed, idle", () => {
  const sides = [0, 1.6, 3.2, 4.8, .8]; show("draw"); for (const id of IDS) { C.openRoom(id); for (const yaw of sides) { C.aim.yaw = yaw; run(12); } } // nothing yet
  show("s"); for (const id of IDS) {
    const r = C.ROOMS.get(id); C.openRoom(id); run(40); const ends = []; for (let i = 0; i < 9; i++) { ends.push(WORK[id](i)); run(5); }
    const s = C.M.ext.rooms[id]; assert.ok(jobs(s) > 0, id + " has work"); for (const yaw of sides) { C.aim.yaw = yaw; run(30); }
    ends.forEach((e, i) => e({}, i % 3 === 0)); run(120); for (let x = 0; x < 1200; x += 90) for (let y = 60; y < 760; y += 70) { const o = r.pick(x, y); if (o) { const c = o.card(); assert.ok(c.h && typeof c.m === "string" && c.rows.length <= 5); } }
    C.clock.t += 400; run(300); C.aim.yaw = 0; assert.ok(s.lit < .1, id + " is dark when idle"); assert.equal(jobs(s), 0, id + " rests");
  }
  assert.deepEqual(errors, []);
});
test("jobs come from events only, and queues stay short however fast events come", () => {
  show("quiet"); for (const id of IDS) { C.openRoom(id); run(200); assert.equal(jobs(C.M.ext.rooms[id]), 0, id); }
  show("s"); for (const id of IDS) { C.openRoom(id); run(20); for (let i = 0; i < 150; i++) WORK[id](i)({}); const s = C.M.ext.rooms[id]; run(1); for (const w of s.men) assert.ok(w.q.length <= 3, id); assert.ok(s.calls.length <= 40); assert.ok(s.lane.length <= 10 && s.bits.length <= 90); }
  assert.ok(C.M.ext.rooms.open.size <= 80); assert.deepEqual(errors, []);
});
test("a room that nobody can see does nothing but note its calls, also while the board shows its closed house", () => {
  C.goInside(false); run(120); show("closed"); C.openRoom("web"); run(60); show("closed2"); WORK.shell(0); run(20); const s = C.M.ext.rooms.shell; assert.equal(s.men, null); assert.equal(s.calls.length, 1); assert.equal(s.calls[0].done, 0);
  C.goInside(false); run(200); assert.equal(s.men, null, "nobody works where nobody looks"); C.openRoom("shell"); run(60); assert.ok(s.men?.length, "at work once it is open");
});
test("switching the session while a room is open shows the other session's room", () => {
  C.openRoom("shell"); run(60); const a = C.M.ext.rooms.shell; ev({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "make" }, tool_use_id: "q" }, "other"); assert.equal(a.calls.length, 1);
  show("other"); run(30); assert.equal(C.roomOpen(), "shell"); const b = C.M.ext.rooms.shell; assert.notEqual(a, b); assert.equal(b.calls[0].lab, "make"); assert.ok(b.men.some((w) => w.job), "what is going on goes on"); assert.deepEqual(errors, []);
});
test("a machine shows its command: running, failed, done; a stopped turn ends what still ran", () => {
  show("m"); C.openRoom("shell"); run(30); const s = C.M.ext.rooms.shell, bad = call("Bash", { command: "npm test" }), ok = call("Bash", { command: "git status" }); call("Bash", { command: "sleep 99" }); run(5);
  assert.deepEqual([...s.seats].filter(Boolean).map((c) => c.lab), ["npm test", "git status", "sleep"]); bad({}, true); ok({}); run(5); assert.deepEqual([...s.seats].filter(Boolean).map((c) => [!!c.done, c.bad]), [[true, true], [true, false], [false, false]]);
  assert.ok(s.men.find((w) => w.r === "fix").job, "the repair worker goes"); ev({ hook_event_name: "Stop" }); assert.ok(s.calls.every((c) => c.done)); assert.deepEqual(errors, []);
});
test("engine room: however many commands run at once, each has its own engine, and none stands on another", () => {
  show("many"); C.openRoom("shell"); run(30); const s = C.M.ext.rooms.shell, E = C.ROOMS.get("shell").engines, ends = []; assert.equal(s.seats.length, 6);
  for (let i = 0; i < 17; i++) ends.push(call("Bash", { command: `tool${i} go` })); run(150); assert.equal(new Set([...s.seats].filter((c) => c && !c.done)).size, 17, "none waits"); assert.ok(s.calls.every((c) => c.done || c.seat));
  const P = s.seats.map((_, i) => E.place(s, i)); for (const [i, p] of P.entries()) { assert.ok(p.a - .1 * p.k >= -.34 && p.a + .1 * p.k <= .35, "inside its rank"); for (const q of P.slice(i + 1)) assert.ok(p.b !== q.b || Math.abs(p.a - q.a) >= .2 * p.k, "side by side"); }
  const names = C.ROOMS.get("shell").spots(s, C.clock.t).map((p) => p.text).join(); for (let i = 0; i < 17; i++) assert.match(names, new RegExp(`tool${i}\\b`)); assert.match(names, /17 RUNNING/);
  ends.forEach((e, i) => e({}, i === 16)); run(5); assert.equal(s.seats.length, 18, "they stay while they still tell how it ended"); for (let i = 0; i < 12; i++) { C.clock.t += 4; run(20); } assert.equal(s.seats.length, 6); assert.ok(s.pull < .05, "the shaft comes to rest"); assert.deepEqual(errors, []);
});
test("engine room: every background command has its own machine", () => {
  show("bg"); C.openRoom("shell"); run(30); for (let i = 0; i < 7; i++) call("Bash", { command: `serve${i} --port ${i}`, run_in_background: true })({}); run(30); const s = C.M.ext.rooms.shell, E = C.ROOMS.get("shell").engines, L = E.bgs(); assert.equal(L.length, 7);
  const at = L.map((_, i) => E.fanAt(7, i)); at.slice(1).forEach((p, i) => assert.ok(p[0] - at[i][0] >= p[2] + at[i][2], "none on another")); const names = C.ROOMS.get("shell").spots(s, C.clock.t).map((p) => p.text).join(); for (let i = 0; i < 7; i++) assert.match(names, new RegExp("serve" + i)); assert.deepEqual(errors, []);
});
test("a room of another module: it can move, and when it is gone the board comes back", () => {
  let u = .3; const state = { men: null }; C.makeRoom({ id: "agent:x", title: "Test", col: "#9effb0", r: .045, u: () => [u, .1], get: () => state, crew: [["a", "helper", "#9effb0", [0, 0, 1, 0]]], busy: () => true, sign: () => ["T", "x"], spots: () => [] });
  assert.equal(C.roomIdOf({ sub: true, id: "x" }), "agent:x"); C.openRoom("agent:x"); run(60); u = .5; run(5); assert.ok(Math.abs(C.proj(.5, .1)[0] - C.P.bx) < 2, "the camera goes along");
  C.giveJob(state, "a", C.jobOf("t", [{ to: [.3, .3] }, { act: "type", t: .2 }])); run(100); assert.equal(jobs(state), 0); C.ROOMS.delete("agent:x"); run(150); assert.equal(C.roomOpen(), null); assert.equal(C.inside, 0); assert.deepEqual(errors, []);
});
test("search: a result that doesn't say what matched is never counted as 0 files", { skip: !C.ROOMS.has("search") }, () => {
  show("unsaid"); C.openRoom("search"); const s = C.M.ext.rooms.search, last = () => s.calls[s.calls.length - 1].n;
  call("Grep", { pattern: "a" })({}); assert.equal(last(), null); call("Grep", { pattern: "b" })({ filenames: [] }); assert.equal(last(), 0); call("Grep", { pattern: "c" })({ filenames: ["/r/x.rs"] }); assert.equal(last(), 1);
});

test("search: the files float in space; matched ones light up and come down, their number stays bounded, a search without hits finds none", { skip: !C.ROOMS.has("search") }, () => {
  show("find"); C.openRoom("search"); run(20); const s = C.M.ext.rooms.search, names = (i, k) => Array.from({ length: k }, (_, j) => `/r/a${i}/f${j}.rs`); call("Grep", { pattern: "none" })({ numFiles: 0, filenames: [] }); run(20); assert.equal(s.dr.length, 0);
  call("Grep", { pattern: "x" })({ numFiles: 3, filenames: names(0, 3) }); run(60); assert.equal(s.dr.filter((d) => d.on).length, 3); assert.ok(s.dr.every((d) => d.p[2] > .5), "above the walls, not in a cabinet"); assert.ok(new Set(s.dr.map((d) => d.eye)).size === 3, "the telescopes share the work"); run(400); assert.ok(s.dr.every((d) => d.fell), "their light came down"); for (let i = 1; i < 12; i++) call("Glob", { pattern: "q" + i })({ numFiles: 9, filenames: names(i, 9) }); run(60); assert.ok(s.dr.filter((d) => d.on).length <= 22); assert.deepEqual(errors, []);
});
test("files: the shredder only runs for deleted files, and six racks hold every folder", { skip: !C.ROOMS.has("files") }, () => {
  show("rec"); C.openRoom("files"); for (let i = 0; i < 40; i++) WORK.files(i)({}); run(60); const s = C.M.ext.rooms.files; assert.equal(s.gone || 0, 0); assert.ok(!s.men.find((w) => w.r === "shred").job); assert.equal(s.racks.filter(Boolean).length, 6); assert.equal(s.racks.reduce((n, o) => n + o.list.length, 0), 40, "the sixth holds all other folders");
  call("Bash", { command: "rm /r/dir1/f1.rs" })({}); run(2); assert.equal(s.gone, 1); assert.ok(s.men.find((w) => w.r === "shred").job); assert.deepEqual(errors, []);
});
test("you: prompts count as envelopes, a question rings until it is answered, and no words of yours show anywhere", { skip: !C.ROOMS.has("you") }, () => {
  show("me"); C.openRoom("you"); run(20); const r = C.ROOMS.get("you"), s = C.M.ext.rooms.you, answer = WORK.you(1); run(5); assert.ok(s.inbox > 0); const desk = s.men.find((w) => w.r === "desk"); assert.match(desk.job.text, /ringing/); run(200); assert.ok(desk.job, "still ringing");
  const seen = () => { const out = [JSON.stringify(s.calls), ...s.men.map((w) => w.job?.text)]; for (let x = 0; x < 1200; x += 60) for (let y = 60; y < 760; y += 40) { const o = r.pick(x, y); if (o) out.push(JSON.stringify(o.card())); } return out.join(" "); };
  assert.doesNotMatch(seen(), /SECRETWORD/); answer({ answers: { SECRETWORD: "SECRETWORD" } }); run(400); assert.ok(!desk.job || !/ringing/.test(desk.job.text)); assert.doesNotMatch(seen(), /SECRETWORD/); assert.deepEqual(errors, []);
});

test("nobody sits about: without a call everyone does a chore, which is no job and is never counted", () => {
  C.goInside(false); run(120); show("chores"); for (const id of [...IDS, "coins"]) { C.openRoom(id); run(60); const s = C.ROOMS.get(id).get(), seen = new Set(); for (let i = 0; i < 40; i++) { run(15); for (const w of s.men) { assert.ok(!["sit", "sleep"].includes(w.pose), `${id}: ${w.name} ${w.pose}`); if (!w.keep && !w.job) run(3); /* a picture lies between two chores */ assert.ok(w.keep || w.job?.keep, `${id}: ${w.name} stands about`); if (w.keep?.text) seen.add(w.keep.text); } } assert.ok(seen.size > 1, id + ": " + [...seen].join()); assert.ok(s.men.every((w) => !w.job || w.job.keep)); }
  assert.deepEqual(errors, []);
});
test("a gnome puts every ball into the tube and takes it out: a call's ball is carried first", () => {
  show("orbs"); C.openRoom("shell"); run(80); const s = C.ROOMS.get("shell").get(), hand = s.men.find((w) => w.r === "tube"); assert.ok(hand); let carried = 0, was = false; const look = () => { const c = hand.carry?.k === "orb"; if (c && !was) carried++; was = c; }; const end = WORK.shell(0); for (let i = 0; i < 200; i++) { run(1); look(); } const inn = carried; end(); for (let i = 0; i < 400; i++) { run(1); look(); } assert.ok(inn >= 1, "taken out of the tube"); assert.ok(carried > inn, "and the answer put into it"); assert.deepEqual(errors, []);
});
test("the bank: tokens are minted, weighed, bagged and taken into the vault behind its door; not one is lost on the way", () => {
  show("bank"); C.openRoom("coins"); run(80); const s = C.ROOMS.get("coins").get(), v = s.v, way = () => v.mint.reduce((n, o) => n + o.tok, 0) + v.tray + v.hand + v.bags.reduce((n, o) => n + o.tok, 0); assert.equal(v.door, 0); ev({ hook_event_name: "Usage", message_id: "b1", model: "claude-opus-5-5", input: 41000, output: 900 }); assert.equal(way(), C.M.tokens);
  let open = 0, held = false, shut = true, inside = false; const g = s.men.find((w) => w.r === "guard"); for (let i = 0; i < 1500; i++) { run(1); open = Math.max(open, v.door); held ||= g.carry?.k === "door"; if (g.a > -.6 && g.a < -.21 && g.b < -.26) { inside = true; shut &&= v.door > 1.3; } assert.ok([0, C.M.tokens].includes(way()), "nothing lost: " + way()); }
  assert.equal(way(), 0, "all of it is in the vault"); assert.ok(open > 1.4 && held, "the guard pulled the door open"); assert.ok(inside && shut, "and went in through the open door"); assert.equal(v.door, 0, "shut again"); assert.deepEqual(errors, []);
});
test("Claude's hall: two tube hands carry a call's ball to the tube, and its answer out of it", () => {
  show("hallorbs"); C.goInside(true); run(80); const s = C.M.ext.factory, hands = s.men.filter((w) => w.r === "tube"), was = new Set(); assert.equal(hands.length, 2); let carried = 0; const look = (n) => { for (let i = 0; i < n; i++) { run(1); for (const w of hands) { const c = w.carry?.k === "orb"; if (c && !was.has(w)) carried++; c ? was.add(w) : was.delete(w); } } };
  const end = WORK.shell(0); look(300); assert.equal(carried, 1, "out"); assert.equal(s.orbs.length, 0); end(); look(400); assert.equal(carried, 2, "and in"); assert.equal(s.sock.length, 0); assert.deepEqual(errors, []);
});
