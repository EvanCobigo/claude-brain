// Tests of how the gnomes of the chip view move (relay/src/chip.html, "how a gnome moves"): at 60 frames a second no hand, foot or body part may jump, whatever happens in the session.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load(calm = false) {
  const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1], errors = [], clock = { t: 1e6 };
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : k === "matches" ? calm : stub()), apply: () => stub(), set: () => true });
  const con = { ...console, error: (...a) => errors.push(a.map((x) => x?.stack || String(x)).join(" ")) }, D = class extends Date { static now() { return clock.t * 1000; } };
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} }, matchMedia: () => ({ matches: calm, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 }, URLSearchParams, URL, Date: D, Math, console: con, fetch: async () => ({}) });
  const C = vm.runInContext(src + "\n;({ REC, ROOMS, KIT, openRoom, addRow, show, frame, goInside, setDetail, openAgentRoom, poke, under, now: () => now, card, picked: () => picked, CROWN, SOCKET, truck, trucks, convoy, view: () => MODS.find((m) => m.id === 'agentrooms').view(), man: (id) => MODS.find((m) => m.id === 'agentrooms').view()?.m, get calm() { return calm; }, get M() { return M; } })", ctx); let ms = 0, n = 0;
  for (const k of ["egg", "snake", "ball", "box"]) C.REC[k] = () => {}; // only how they move is tested here; chip-rooms.test.mjs draws them
  const ev = (o) => C.addRow({ seq: ++n, ts: clock.t, event: { session_id: "s", cwd: "/r", ...o } }, true);
  const call = (tool_name, tool_input, x = {}) => { const tool_use_id = "u" + ++n; ev({ hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id, ...x }); return (bad) => ev(bad ? { hook_event_name: "PostToolUseFailure", tool_name, tool_input, tool_use_id, error: "exit 1", ...x } : { hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id, tool_response: { filenames: ["/r/a.rs", "/r/d/b.rs"] }, ...x }); };
  return { C, errors, ev, call, step: (dt = 1 / 60) => { ms += dt * 1000; clock.t += dt; C.frame(ms); } };
}
const WORK = [["Bash", { command: "cargo test" }], ["Grep", { pattern: "x" }], ["WebFetch", { url: "https://a.dev/x" }], ["mcp__srv__do", {}], ["Skill", { skill: "a" }], ["Read", { file_path: "/r/a.rs" }], ["Edit", { file_path: "/r/d/b.rs", old_string: "a", new_string: "b" }], ["Bash", { command: "rm /r/a.rs" }]];
const HANDS = [["lx", "ly", "lz"], ["rx", "ry", "rz"], ["ax", "az"], ["bx", "bz"]], TRUNK = ["lean", "twist", "sway", "dip", "seat"];
function smooth(q, o, what, gone = 0) { // from one frame to the next; returns how far hands and feet went. A planted foot goes back as fast as the body goes on
  let sum = 0; for (const k of HANDS) { const d = Math.hypot(...k.map((x) => o[x] - q[x])); sum += d; assert.ok(d < (k.length < 3 ? 1.1 + 1.3 * gone : 1.35), `${what}: ${k[0]} moved ${d.toFixed(2)} in one frame`); }
  for (const k of TRUNK) assert.ok(Math.abs(o[k] - q[k]) < .22, `${what}: ${k} jumped ${(o[k] - q[k]).toFixed(2)}`); for (const k in o) assert.ok(Number.isFinite(o[k]), `${what}: ${k}`); return sum;
}

for (const id of ["hall", "shell", "search", "web", "mcp", "skill", "files", "you", "coins"]) test(`nobody jumps: ${id}`, () => {
  const { C, errors, ev, call, step } = load(); C.setDetail("high"); C.show("s"); ev({ hook_event_name: "UserPromptSubmit", prompt: "do it please now" }); id === "hall" ? C.goInside(true) : C.openRoom(id); for (let i = 0; i < 60; i++) step();
  const last = new Map(), seen = new Set(), ends = []; let moved = 0, usage = 0;
  for (let i = 0; i < 620; i++) {
    if (i < 480 && i % 40 === 0) { const w = WORK[(i / 40) % WORK.length]; ends.push(call(...w)); if (i % 160 === 0) { ev({ hook_event_name: "UserPromptSubmit", prompt: "and one more thing to do" }); ev({ hook_event_name: "Usage", message_id: "m" + i, model: "claude-opus-5-5", input: 1000 + (usage += 5000), output: 500 }); } } if (i % 40 === 30 && ends.length) ends.shift()(i % 3 === 0);
    step(); for (const w of (id === "hall" ? C.M.ext.factory : C.ROOMS.get(id).get()).men || []) {
      const o = w.fig?.out; if (!o || w.away) continue; const q = last.get(w); seen.add(w.path ? "walk" : w.pose);
      if (q && q.i === i - 1) moved += smooth(q.o, o, `${w.name}, ${q.pose} to ${w.pose}`, Math.hypot(w.a - q.a, w.b - q.b) / .0125);
      last.set(w, { i, a: w.a, b: w.b, o: { ...o }, pose: w.path ? "walk" : w.pose });
    }
  }
  assert.ok(moved > 20, "they do move"); assert.ok(seen.has("walk") && seen.size > 3, [...seen].join()); assert.deepEqual(errors, []);
});
test("every pose and every habit, on its own, from beginning to end and into the next", () => {
  const { C, step } = load(), { figure, POSES, HABITS } = C.KIT, near = (w, k, i) => { const o = { ...w.fig.out }; if (w.last) smooth(w.last, o, `${k}, frame ${i}`); w.last = o; };
  const man = (i, x) => ({ name: "n" + i, i, ph: i * .7, a: 0, b: 0, fa: 1, fb: 0, sc: 1, job: null, path: null, carry: null, ...x }), poses = Object.keys(POSES), P = poses.map((k, i) => man(i, { pose: k, job: {} })), H = Object.keys(HABITS).map((k, i) => man(i, { pose: "idle", k }));
  for (let i = 0; i < 900; i++) {
    step(); P.forEach((w, j) => { w.k = Math.min(1, (i % 300) / 66); if (i && i % 300 === 0) w.pose = poses[(j + i / 300) % poses.length]; figure(w, .0125, null, null); near(w, w.pose, i); });
    for (const w of H) { const t = (i % 330) / 300; figure(w, .0125, t < 1 ? [w.k, t] : null, null); near(w, w.k, i); }
  }
});
test("the foot on the ground stays where it is while the gnome walks", () => {
  const { C, call, step } = load(); C.setDetail("high"); C.show("s"); C.openRoom("files"); for (let i = 0; i < 60; i++) step(); call("Read", { file_path: "/r/a.rs" }); const s = C.ROOMS.get("files").get(), last = new Map(); let n = 0, slid = 0;
  for (let i = 0; i < 400; i++) { step(); for (const w of s.men) { const f = w.fig; if (!f) continue; const q = last.get(w), far = q && Math.hypot(w.a - q.a, w.b - q.b) / .0125; if (w.path && q?.path && !f.from && Math.abs(f.turn) < .2 && f.v > 20 && far > .1) for (const [x, z] of [["ax", "az"], ["bx", "bz"]]) if (f.out[z] === 0 && q[z] === 0) { n++; slid += Math.abs(q[x] - f.out[x] - far) / far; } last.set(w, { a: w.a, b: w.b, path: !!w.path, ax: f.out.ax, bx: f.out.bx, az: f.out.az, bz: f.out.bz }); } }
  assert.ok(n > 20, "steps were seen: " + n); assert.ok(slid / n < .12, `slides ${(slid / n * 100).toFixed(0)}% of the way`);
});
test("a hammer strikes three times, then its owner looks at the work; the hand is down when the sparks fly", () => {
  const { C, step } = load(); const w = { pose: "hammer", ph: 0 }, hits = []; let was = 0; for (let i = 0; i < 60 * 6; i++) { step(); const b = C.KIT.beat(w); if (b.hit && b.n !== was) { hits.push(b.n); assert.ok(b.lift < .1, "down at the blow: " + b.lift); } was = b.n; }
  assert.deepEqual(hits.slice(0, 6), [1, 2, 4, 5, 6, 8]);
});
test("with reduced motion a gnome at rest or at work stands still", () => {
  const { C, call, step } = load(true); assert.equal(C.calm, true); C.show("s"); C.openRoom("web"); for (let i = 0; i < 60; i++) step(); call("WebFetch", { url: "https://a.dev" }); for (let i = 0; i < 400; i++) step(); const s = C.ROOMS.get("web").get(), at = () => JSON.stringify(s.men.map((w) => [w.pose, w.fig?.out])), a = at(); assert.match(a, /"type"/); for (let i = 0; i < 30; i++) step(); assert.equal(at(), a);
});
test("an agent in its own workshop doesn't jump either", () => {
  const { C, errors, ev, call, step } = load(); C.setDetail("high"); C.show("s"); ev({ hook_event_name: "SubagentStart", agent_id: "z1", agent_type: "Explore" }); C.openAgentRoom("z1"); for (let i = 0; i < 60; i++) step(); let last = null, moved = 0; const seen = new Set(), ends = [];
  for (let i = 0; i < 900; i++) { if (i < 500 && i % 60 === 0) ends.push(call(...WORK[(i / 60) % WORK.length], { agent_id: "z1" })); if (i % 60 === 45 && ends.length) ends.shift()(i % 3 === 0); if (i === 600) ev({ hook_event_name: "SubagentStop", agent_id: "z1" }); step(); const m = C.man("z1"), o = m?.fig?.out; if (!o) continue; seen.add(m.path ? "walk" : m.pose); if (last) moved += smooth(last.o, o, `${last.p} to ${m.pose}`, Math.hypot(m.a - last.a, m.b - last.b) / .0125); last = { o: { ...o }, a: m.a, b: m.b, p: m.pose }; }
  assert.ok(moved > 20); assert.ok(seen.has("walk") && seen.has("drop"), [...seen].join()); assert.deepEqual(errors, []);
});
test("the cat moves its legs when it walks", () => {
  const { C, call, step } = load(); C.setDetail("high"); C.show("s"); call("Grep", { pattern: "x" })(); C.goInside(true); for (let i = 0; i < 60; i++) step(); for (let i = 0; i < 4; i++) { call("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" })(); call("Bash", { command: "ls" })(); step(); }
  let far = 0; for (let i = 0; i < 60 * 45 && !far; i++) { step(); far = C.M.ext.factory.cat?.walk || 0; } assert.ok(far > 0);
});
test("every truck has its own driver, who keeps the wheel straight on a straight road", () => {
  const { C, step } = load(); C.show("s"); C.goInside(false); for (let i = 0; i < 90; i++) step(); for (let i = 0; i < 4; i++) C.truck(3, "#fff", true, i * .14); const men = new Set(), cars = new Set(), turns = [];
  for (let i = 0; i < 1500; i++) { step(); for (const t of C.trucks) if (t.man?.fig) { men.add(t.man); cars.add(t); turns.push(Math.abs(t.man.fig.turn)); } } assert.ok(cars.size >= 4); assert.equal(men.size, cars.size); assert.ok(turns.filter((x) => x > 5).length < turns.length * .2, "hard over most of the way");
});
test("a hammer is heard with reduced motion too", () => { const { C, step } = load(true), w = { pose: "hammer", ph: 0 }; let n = 0; for (let i = 0; i < 180; i++) { step(); if (C.KIT.struck(w)) n++; } assert.ok(n >= 4, "blows: " + n); });
test("an agent in a hurry still strikes before it leaves the bench", () => {
  const { C, ev, call, step } = load(); C.setDetail("high"); C.show("s"); ev({ hook_event_name: "SubagentStart", agent_id: "z1", agent_type: "Explore" }); C.openAgentRoom("z1"); for (let i = 0; i < 60; i++) step(); const x = { agent_id: "z1" };
  call("Edit", { file_path: "/r/a.rs", old_string: "a", new_string: "b" }, x)(); call("Read", { file_path: "/r/a.rs" }, x)(); call("Bash", { command: "ls" }, x)(); let sparks = 0, at = ""; for (let i = 0; i < 600; i++) { step(); sparks = Math.max(sparks, C.view().bits.length); at += C.man("z1").pose[0]; } assert.match(at, /h/); assert.ok(sparks > 0);
});

// ----- the whip
const seen1 = (C, id) => (id === "hall" ? C.M.ext.factory : C.ROOMS.get(id).get()).men.filter((w) => w.sx != null);
for (const id of ["hall", "shell", "agent"]) test(`the whip: a rope that holds together, and a worker who hurries without a jump: ${id}`, () => {
  const { C, errors, ev, call, step } = load(); C.setDetail("high"); C.show("s"); if (id === "agent") { ev({ hook_event_name: "SubagentStart", agent_id: "z1", agent_type: "Explore" }); C.openAgentRoom("z1"); } else id === "hall" ? C.goInside(true) : C.openRoom(id); for (let i = 0; i < 90; i++) step();
  const w = id === "agent" ? C.view().m : seen1(C, id).find((x) => x.r === "shell") || seen1(C, id)[0], o = C.under(w.sx, w.sy); assert.ok(o.who, "a worker is found"); C.poke(o, w.sx, w.sy); assert.equal(C.picked(), o, "the card with the last actions still opens"); assert.ok(o.card().h);
  const man = o.who, H = C.KIT.hurry; assert.ok(H(man) > 1.7); let last = null, hit = 0, longest = 0, seen = new Set();
  for (let i = 0; i < 60 * 14; i++) { if (i === 12 || i === 80) C.poke(o, w.sx, w.sy); if (i === 120) call("Bash", { command: "cargo test" }, id === "agent" ? { agent_id: "z1" } : {}); step(); seen.add(man.path ? "walk" : man.pose); assert.ok(H(man) <= 3);
    if (man.lash?.p) { const L = man.lash.p; for (let k = 1; k < L.length; k++) { const d = Math.hypot(...L[k].map((x, j) => x - L[k - 1][j])); assert.ok(Number.isFinite(d)); longest = Math.max(longest, d); } for (const q of L) assert.ok(q[2] > .1, "above the floor"); if (man.lash.hit && !hit) { hit = 1; const T = L[L.length - 1], U = .0125 * man.sc; assert.ok(Math.hypot(T[0] - man.a / U, T[1] - man.b / U) < 5 && T[2] < 10, "the tip is at the worker: " + T.map((x) => x.toFixed(1))); } }
    const q = { a: man.a, b: man.b, o: { ...man.fig.out } }; if (last) smooth(last.o, q.o, `${id}, frame ${i}, ${man.pose}`, Math.hypot(q.a - last.a, q.b - last.b) / (.0125 * man.sc)); last = q; }
  assert.ok(hit, "it struck"); assert.ok(longest < 1.6, "no link stretches: " + longest); assert.equal(man.lash, null, "and it is gone again"); assert.equal(H(man), 1, "the hurry wears off"); assert.deepEqual(errors, []);
});
test("whoever is whipped with nothing to do stands to attention: no job is made up", () => {
  const { C, step } = load(); C.setDetail("high"); C.show("s"); C.openRoom("web"); for (let i = 0; i < 90; i++) step(); const w = seen1(C, "web")[0]; w.pose = "sleep"; w.rest = 30; C.KIT.whip(w); const poses = new Set(); for (let i = 0; i < 300; i++) { step(); poses.add(w.pose); assert.equal(w.job, null); assert.equal(w.q.length, 0); assert.notEqual(w.pose, "sleep"); } assert.ok(poses.has("attend"), [...poses].join());
});
test("a hurried worker gets the same work done sooner", () => {
  const time = (lashes) => { const { C, call, step } = load(); C.setDetail("high"); C.show("s"); C.goInside(true); for (let i = 0; i < 90; i++) step(); for (const x of ["a", "b"]) call("Edit", { file_path: `/r/${x}.rs`, old_string: "a", new_string: "b" })(); const L = C.M.ext.factory.men.filter((w) => w.r === "write"), jobs = () => L.some((w) => w.job || w.q.length); for (let i = 0; i < 240 && !jobs(); i++) step(); assert.ok(jobs(), "there is work"); for (const w of L) for (let i = 0; i < lashes; i++) C.KIT.whip(w); let n = 0; while (jobs() && n < 1500) { step(); n++; } return n; };
  const slow = time(0), fast = time(3); assert.ok(fast < slow * .75, `${slow} frames, whipped ${fast}`);
});
test("with reduced motion there is no rope, but they hurry all the same", () => { const { C, step } = load(true); C.show("s"); C.openRoom("web"); for (let i = 0; i < 60; i++) step(); const w = seen1(C, "web")[0]; C.KIT.whip(w); step(); assert.ok(!w.lash); assert.ok(C.KIT.hurry(w) > 1.7); assert.ok(!w.flight, "and nobody runs about"); });
test("whipped, they jump, run a round and come back to the job they had; whoever stands near jumps too", () => {
  const { C, errors, call, step } = load(); C.setDetail("high"); C.show("s"); C.goInside(true); for (let i = 0; i < 90; i++) step(); const s = C.M.ext.factory; call("Bash", { command: "cargo test" }); const w = s.men.find((x) => x.r === "shell"); for (let i = 0; i < 400 && w.pose !== "lever"; i++) step(); assert.equal(w.pose, "lever");
  const near = s.men.find((o) => o !== w && !o.agent); near.a = w.a - .1; near.b = w.b + .1; near.path = null; near.keep = null; const at = [w.a, w.b], job = w.job, jobs = [w, near].reduce((n, m) => n + m.q.length + !!m.job, 0); C.KIT.whip(w, s.men); let up = 0, far = 0, other = 0, ran = false;
  for (let i = 0; i < 60 * 4; i++) { step(); up = Math.max(up, w.fig.lift); other = Math.max(other, near.fig.lift); far = Math.max(far, Math.hypot(w.a - at[0], w.b - at[1])); ran ||= w.fig.fear > .5; }
  assert.ok(up > 2.5, "it jumps: " + up); assert.ok(other > .8, "so does its neighbour: " + other); assert.ok(far > .1 && ran, "it runs: " + far); assert.equal(w.flight, null); assert.equal(w.job, job, "the same job goes on"); assert.ok(Math.hypot(w.a - at[0], w.b - at[1]) < .02, "where it was"); assert.ok([w, near].reduce((n, m) => n + m.q.length + !!m.job, 0) <= jobs + 1, "no job is made up"); assert.deepEqual(errors, []);
});
