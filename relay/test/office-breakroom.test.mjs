// The break room an office shares grows in stages with the people who may rest there: on its own land, never back, and no other room moves.
import test from "node:test";
import assert from "node:assert/strict";
import { Offices, listOffices } from "../src/offices.mjs";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const g = load().get("({ OFFICE, OROOM, REST, LAND, IDLE_SPOTS, frameAt, officePlan, officeWalls, officeMore, officeHits, officeHome, officeLedger, ledgerTake, homesOf, officePlaces, restStage, placesOf, spotOf, wayTo, toSpot, furnish, stir, shaper })"), { REST } = g, stages = [0, 1, 2, 3];
const plan = (stage, wings = 6) => { const P = g.officePlan(Array.from({ length: wings }, (_, i) => ({ id: "s" + i, repo: "r" + i % 2, k: i >> 1, n: i, desks: 3, more: { breakroom: stage * REST.step } }))); P.walls = g.officeWalls(P); return P; };
const over = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > .01 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > .01;

test("break room: its stages, and the measure", () => {
  assert.deepEqual([0, 9, 10, 15, 16, 21, 22, 500].map(g.restStage), [0, 0, 1, 1, 2, 2, 3, 3]);
  for (const k of stages) { const r = plan(k).hubs[0].rooms[1]; assert.equal(r.id, "breakroom"); assert.ok(Math.abs(r.B - 4.6 - k * REST.step) < 1e-9); assert.equal(g.IDLE_SPOTS.filter((i) => i < g.placesOf(r)).length, 9 + 6 * k); }
});
test("break room: no other room moves, and it stays on the land kept for it", () => {
  const first = plan(0); for (const k of stages) { const P = plan(k); for (const [key, r] of first.rooms) if (r.id !== "breakroom") assert.deepEqual([...P.rooms.get(key).box], [...r.box], key);
    for (const H of P.hubs) { const r = H.rooms[1], land = H.site.reserve[2]; assert.ok(r.box[0] >= land[0] && r.box[1] >= land[1] && r.box[2] <= land[2] && r.box[3] <= land[3]); assert.ok(!over(land, H.site.reserve[0]) && !over(land, H.site.reserve[1])); for (const [key, q] of P.rooms) if (q !== r) assert.ok(!over(land, q.box), key); for (const q of P.far) assert.ok(!over(land, q.b), q.key); } }
});
test("break room: every seat is reached without going through anything, and nobody sits in another", () => {
  for (const k of stages) { const P = plan(k), r = P.hubs[0].rooms[1], blocks = [], uses = [], m = g.shaper(), kit = { use: (kind, f, b, i) => uses.push([kind, i]), sign: () => [0, 0, 1, 1], block: (a, b, face, a0, b0, a1, b1) => { const l = [[a0, b0], [a1, b1]].map(([x, z]) => [a + x * Math.cos(face) + z * Math.sin(face), b - x * Math.sin(face) + z * Math.cos(face)]); blocks.push([Math.min(l[0][0], l[1][0]), Math.min(l[0][1], l[1][1]), Math.max(l[0][0], l[1][0]), Math.max(l[0][1], l[1][1])]); } };
    g.furnish(m, "breakroom", (p) => p, { more: r.more, seed: 1, live: true, n: 0 }, kit); assert.deepEqual(fights({ d: m.d, n: m.n }, { skip: (k) => k === 2 }), []); const n = g.placesOf(r), l = Array.from({ length: n }, (_, i) => g.spotOf(r, i)); assert.equal(uses.filter((u) => u[0] === "chair").length, l.filter((s) => s.sit).length);
    for (const [i, s] of l.entries()) { assert.ok(s.b < r.B - .2); for (const q of l.slice(i + 1)) assert.ok(Math.hypot(s.a - q.a, s.b - q.b) > .5); if (i < 10) continue; const way = [[0, .3], [0, .6], ...s.via, [s.a, s.b]]; for (let j = 1; j < way.length; j++) for (let u = 0; u <= 40; u++) { const a = way[j - 1][0] + (way[j][0] - way[j - 1][0]) * u / 40, b = way[j - 1][1] + (way[j][1] - way[j - 1][1]) * u / 40; if (j === way.length - 1 && Math.hypot(a - s.a, b - s.b) < .75) continue; const hit = blocks.find((q) => Math.hypot(Math.max(q[0] - a, 0, a - q[2]), Math.max(q[1] - b, 0, b - q[3])) < .2); assert.ok(!hit, `stage ${k}, seat ${i}: ${a.toFixed(2)}, ${b.toFixed(2)} in ${hit}`); } } }
});
test("break room: while it grows its old end wall slides to the new one", () => {
  const at = (grow) => { const m = g.shaper(), go = g.stir(m, "breakroom", (p) => p, { more: 2 * REST.step, grow, busy: 0 }, 1, false); let b = 0; for (let i = 0; i < m.n * 12; i += 12) if (Math.abs(m.d[i]) > 1.7) b = Math.max(b, m.d[i + 2]); return [go, b, m.n]; };
  const l = [0, .5, 1].map((k) => at({ from: 1, k })); assert.ok(l.every((q) => q[0])); assert.ok(Math.abs(l[0][1] - 7.2) < .15 && Math.abs(l[2][1] - 9.8) < .15, String(l)); assert.ok(l[1][1] > l[0][1] + 1); assert.ok(at(null)[2] < l[0][2]);
});
test("break room: the relay remembers it: a page opened later, with nobody there, finds the same stage", () => {
  const rows = [], now = 1e6; let t = now - 5000; const say = (session, hook_event_name, more = {}) => rows.push({ seq: rows.length + 1, ts: ++t, session, body: JSON.stringify({ ts: t, event: { hook_event_name, session_id: session, cwd: "/w/shop", ...more } }) });
  const off = new Offices({ store: listOffices(), events: (seq, n) => rows.filter((r) => r.seq > seq).slice(0, n), now: () => now }), crew = () => JSON.parse(off.view(0)).offices[0].crew;
  for (const s of ["a", "b"]) { say(s, "SessionStart"); for (let i = 0; i < 8; i++) { say(s, "SubagentStart", { agent_id: s + i, agent_type: "x" }); say(s, "SubagentStop", { agent_id: s + i }); } say(s, "SubagentStart", { agent_id: s + 0, agent_type: "x" }); } assert.equal(crew(), 16, "both at once, a second start of one is still one");
  say("a", "SessionEnd"); say("b", "SessionEnd"); say("c", "SessionStart"); say("c", "SubagentStart", { agent_id: "c0" }); assert.equal(crew(), 16, "never less again");
  const L = g.officeLedger(); g.ledgerTake(L, JSON.parse(off.view(0))); const e = [...L.offices.values()][0], M = { repos: ["#1"], homes: new Map([["#1", { key: "#1", name: "shop", at: [0], e, more: {}, people: 0, rows: 1 }]]) }; assert.equal(g.homesOf(M)[0].more.breakroom, 2 * REST.step);
});
