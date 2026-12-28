// The office (the OFFICE block of viewer.html): who has a desk, what they are seen doing, and that everyone can be reached.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const names = "({ OFFICE, OFF, sessions, officeList, officeSeats, officePlan, alongWay, wayLong, officeState, officeSay, officeTap, officeGo, officeCard, handOf, POSE, drawOffice })", D = load(), g = D.get(names), T0 = Date.now() / 1000 - 30, H = 3600;
const sess = (V, id, evs, root = "/w/shop") => { const s = V.api.newSession(id); s.root = root; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: root, ...event, session_id: id } })); s.state = V.api.build(s); s.last = s.state.last; return s; };
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, ...more } }), ask = (prompt, ts) => ev("UserPromptSubmit", ts, { prompt }), pre = (tool_name, tool_input, ts, more = {}) => ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id: "t" + ++n, ...more });

test("office: a desk for whoever runs, waits or was active in the last day, and for the newest four at least", () => {
  const now = 1e6 * H, s = (id, ago, more = {}) => ({ id, last: now - ago, ended: now - ago, ...more }), ids = (l) => g.officeList(l, now).map((x) => x.id).join();
  assert.equal(ids([]), ""); assert.equal(ids([1, 2, 3, 4, 5, 6].map((i) => s("o" + i, i * 100 * H))), "o1,o2,o3,o4", "old ones only: the newest four"); assert.equal(ids([1, 2, 3, 4, 5, 6].map((i) => s("d" + i, i * H))), "d1,d2,d3,d4,d5,d6", "all of the last day");
  assert.equal(g.officeList(Array.from({ length: 60 }, (_, i) => s("m" + i, i * 60)), now).length, 60, "no cap");
});
test("office: a desk is kept while its session is there, a new one takes a free desk, and no two share one", () => {
  const seats = new Map(), L = (...ids) => ids.map((id) => ({ id, last: 1, ended: 1 })), of = () => [...seats].map(([k, v]) => k + v).sort().join();
  g.officeSeats(seats, L("a", "b", "c")); assert.equal(of(), "a0,b1,c2"); g.officeSeats(seats, L("c", "a")); assert.equal(of(), "a0,c2"); g.officeSeats(seats, L("z", "c", "a", "y")); assert.equal(of(), "a0,c2,y3,z1"); assert.equal(new Set(seats.values()).size, 4);
});
test("office: islands do not touch, desks lie inside the room, and every way leads from the lift through the door to the chair", () => {
  for (const tall of [false, true]) for (let k = 1; k <= 90; k++) {
    const P = g.officePlan(k, tall); assert.ok(P.n * 4 >= k && P.cols * P.rows >= P.n && P.cols * (P.rows - 1) < P.n, "no empty row");
    for (let i = 0; i < k; i++) { const s = P.seat(i); assert.ok(Math.abs(s.x) + .8 < P.X && Math.abs(s.z) + 1.7 < P.Z, `desk ${i} of ${k}`); const w = P.way(i), end = g.alongWay(w, 1e9), start = g.alongWay(w, 0); assert.ok(end.over && !start.over); assert.ok(Math.hypot(end.x - s.x, end.z - s.z) < 1.4); assert.ok(start.x > P.X, "comes from outside");
      for (let j = 1; j < w.length; j++) if ((w[j - 1][0] - P.X) * (w[j][0] - P.X) < 0) assert.ok(Math.abs(w[j][1] - P.dz) < .01, "through the door"); assert.ok(g.wayLong(w) / g.OFFICE.walk < 60, "a walk, not a journey"); }
    const isles = Array.from({ length: P.n }, (_, i) => P.isle(i)); isles.forEach((a, i) => isles.slice(i + 1).forEach((b) => assert.ok(Math.abs(a[0] - b[0]) > 5 || Math.abs(a[1] - b[1]) > 5)));
  }
});
test("office: what somebody is seen doing comes from the events", () => {
  const at = (evs, t, more = {}) => g.officeState(Object.assign(sess(D, "a", evs), more), t), start = [ev("SessionStart", T0), ask("fix the cart", T0 + 1)];
  let d = at([...start, pre("Edit", { file_path: "/w/shop/a.js", old_string: "a", new_string: "b" }, T0 + 2)], T0 + 5); assert.equal(d.mode + d.hand, "worktype"); assert.equal(d.goal, "fix the cart"); assert.equal(d.from, T0);
  assert.equal(at([...start, pre("Read", { file_path: "/w/shop/a.js" }, T0 + 2)], T0 + 5).hand, "read"); assert.equal(at([...start, pre("WebFetch", { url: "https://example.org/x" }, T0 + 2)], T0 + 5).hand, "phone");
  d = at([...start, pre("Bash", { command: "git push" }, T0 + 2), ev("PermissionRequest", T0 + 3, { tool_name: "Bash", tool_input: { command: "git push" } })], T0 + 5); assert.equal(d.mode, "wait"); assert.match(g.officeSay(d), /waiting on you/);
  assert.equal(at([...start, ev("Stop", T0 + 4)], T0 + 9).mode, "rest"); d = at([...start, ev("SessionEnd", T0 + 4)], T0 + 9, { ended: T0 + 4 }); assert.equal(d.mode, "gone"); assert.equal(d.to, T0 + 4);
  for (const m of ["type", "read", "phone", "think", "rest", "wait"]) assert.equal(g.POSE[m].length, g.POSE.stand.length);
});
test("office: every subagent stands at its desk", () => {
  const evs = [ev("SessionStart", T0), ask("review", T0 + 1)]; for (let i = 0; i < 23; i++) evs.push(ev("SubagentStart", T0 + 2 + i * .1, { agent_id: "g" + i, agent_type: "Explore" }), pre("Read", { file_path: `/w/shop/${i}.js` }, T0 + 5 + i * .1, { agent_id: "g" + i, agent_type: "Explore" }));
  const d = g.officeState(sess(D, "a", evs), T0 + 12); assert.equal(d.subs.length, 23); assert.equal(new Set(d.subs.map((a) => a.n)).size, 23);
});
for (const phone of [false, true]) test(`office: every session is there and can be tapped${phone ? " on a phone" : ""}, also in a crowd, and no prompt or answer stands there beyond its goal line`, () => {
  const V = load({ phone }), h = V.get(names), [W, Hh] = phone ? [390, 560] : [1080, 800], now = Date.now() / 1000, said = [], fill = V.ctx.CanvasRenderingContext2D?.prototype;
  for (const many of [1, 6, 40]) {
    h.sessions.clear(); h.OFF.seats.clear(); h.OFF.cam = null; const secret = "the reply says pineapple"; for (let i = 0; i < many; i++) { const e = genSession(i + 1, 60, { files: 10, t0: now - 500 }); const s = sess(V, "s" + i, [ask("tidy page " + i + " and more".repeat(20) + " pineapple", now - 501), ...e, ev("AssistantText", now - 2, { text: secret })]); s.last = now - i; h.sessions.set(s.id, s); }
    h.officeGo(null); for (let i = 0; i < 3; i++) h.drawOffice(W, Hh, .05); assert.equal(h.OFF.desks.length, many); const got = new Set(); for (const [x, y, id] of h.OFF.hits) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); if (x >= 0 && x <= W && y >= 0 && y <= Hh) { const hit = h.officeTap(x, y); if (hit) got.add(hit); } } for (const { d } of h.OFF.desks) assert.ok(got.has(d.id), `${d.id} of ${many}`);
    for (const { d } of h.OFF.desks) { h.officeGo(d.id); const html = h.officeCard(now); assert.ok(!/pineapple/.test(html)); assert.ok(html.includes("see its web")); } for (const { d } of h.OFF.desks) assert.ok(d.goal.length <= 140 && !/pineapple/.test(d.goal + d.text)); }
});
