// The office (the OFFICE block of viewer.html): one building with an office for each running session, the rooms people go to, the parcels and the lifts, and walking through it.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";

const names = "({ OFFICE, OROOM, placesOf, OFF, SIGNS, sessions, officeList, officePlaces, officeSlots, denRows, denCount, denAt, openWay, cuts, inBox, liftAt, officeCarry, officePlan, officeMore, officeShift, officeMove, officeShell, officeSigns, letter, lettersOf, OFF_TALL, drawPerson, inRoom, officeWalls, officeHits, officeWalkStep, officeWorld, officeStep, officeUp, officeDesks, whereIs, wayTo, wayLong, spotOf, roomOfCall, officeState, officeSay, officeTap, officeGo, officeWalk, officeCard, officeKey, furnish, shaper, litAt, lens, officeCam, drawOffice, SOUND, camera, setLook })", D = load(), g = D.get(names), T0 = Date.now() / 1000 - 30, H = 3600;
const sess = (V, id, evs, root = "/w/shop") => { const s = V.api.newSession(id); s.root = root; s.events = evs.map(({ ts, event }) => ({ ts, event: { cwd: root, ...event, session_id: id } })); s.state = V.api.build(s); s.last = s.state.last; return s; };
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, ...more } }), ask = (prompt, ts) => ev("UserPromptSubmit", ts, { prompt }), pre = (tool_name, tool_input, ts, more = {}) => ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id: "t" + ++n, ...more });
const start = [ev("SessionStart", T0), ask("fix the cart", T0 + 1)];

test("office: only who is running or waits for you has an office, nobody who has gone, and nobody of the past", () => {
  const now = Date.now() / 1000, s = (id, ago, more = {}) => ({ id, last: now - ago, ended: null, ...more }), ids = (l) => g.officeList(l).map((x) => x.id).join();
  assert.equal(ids([]), ""); assert.equal(ids([s("run", 100), s("run2", 10)]), "run2,run", "the latest first"); assert.equal(ids([s("run", 100), s("done", 60, { ended: now - 60 }), s("just", 1, { ended: now - 1 })]), "run", "who has ended is gone at once"); assert.equal(ids([s("silent", 9 * H)]), "", "one that was quiet for hours is of the past");
  assert.equal(ids([s("ask", 11 * H, { note: { wait: now - 11 * H } })]), "ask", "one that waits for you stays"); assert.equal(g.officeList(Array.from({ length: 60 }, (_, i) => s("m" + i, i))).length, 60, "no cap");
});
test("office: sessions of one repository stand together, the older first, and relay wing numbers stay stable", () => {
  const s = (id, root, first) => ({ id, root, last: 1e6, note: { first } }), list = [s("a2", "/w/a", 20), s("b1", "/w/b", 5), s("a1", "/w/a", 10), s("b2", "/w/b", 9), s("a3", "/w/a", 30)], M = g.officePlaces(); g.officeSlots(M, list); const put = () => [...M.at].map(([id, q]) => [id, q.repo + q.k]), of = (l) => l.map((x) => M.at.get(x));
  assert.equal(new Set(put().map((q) => q[1])).size, 5, "a place for each"); assert.equal(M.repos.length, 2, "a ground for each repository"); assert.equal(new Set(of(["a1", "a2", "a3"]).map((q) => q.repo)).size, 1); assert.notEqual(M.at.get("a1").repo, M.at.get("b1").repo); assert.deepEqual([...of(["a1", "a2", "a3"]).map((q) => q.k)], [0, 1, 2], "the older before the newer");
  const was = new Map(put()), order = M.repos.join(); g.officeSlots(M, list.filter((x) => x.id !== "a1").concat(s("c1", "/w/c", 40), s("b3", "/w/b", 50))); const now = new Map(put()); for (const [k, v] of was) if (k !== "a1") assert.equal(now.get(k), v, "nobody moves"); assert.equal(M.repos.slice(0, 2).join(), order, "nor does a ground"); assert.equal(new Set(now.values()).size, 6); assert.ok(!M.at.has("a1")); assert.equal(M.repos.length, 3);
});
const crowd = [[1, 0], [2, 3], [7, 5], [23, 9], [38, 1], [5, 31]], planOf = (n, subs, repos = 3) => g.officePlan(Array.from({ length: n }, (_, i) => ({ id: "s" + i, repo: "r" + i % repos, k: Math.floor(i / repos), n: i, desks: i % 2 ? 2 : subs, more: i % 3 ? { library: .4 * (i % 5), archive: 1.2 } : {} })));
test("office: floors do not overlap, a room lies in its office, each has all its rooms, and an office of its own for everybody who comes", () => {
  for (const [n, subs] of crowd) { const P = planOf(n, subs), H = g.OFFICE, over = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > .01 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > .01; assert.equal(P.suites.length, n); const floors = [...P.halls.map((q) => q.floor), ...P.all.flatMap((a) => a.floors)]; floors.forEach((a, i) => floors.slice(i + 1).forEach((b) => assert.ok(!over(a, b), "two floors in one place: " + [a, b]))); P.all.forEach((a, i) => { P.all.slice(i + 1).forEach((b) => assert.ok([a, b].some((q) => q.hub) || !over(a.box, b.box), `${a.id} over ${b.id}`)); }); P.suites.forEach((a, i) => { for (const h of P.halls) assert.ok(!over(a.box, h.b), "the hallway and the lobby are free"); assert.ok(!over(a.box, P.core));
    const desks = a.rooms.filter((r) => r.id === "desk"); assert.ok(desks.length >= Math.max(2, a.id.slice(1) % 2 ? 2 : subs) && desks.length % 4 === 2, "two beside Claude's office, then whole rows"); for (const id of ["printroom", "testlab", "phones", "boss"]) assert.equal(a.rooms.filter((r) => r.id === id).length, 1, id); for (const id of ["library", "archive", "breakroom", "tanks"]) assert.equal(a.common.rooms.filter((r) => r.id === id).length, 1, id + ", shared by its office"); assert.equal(a.common.tanks.bays.filter((r) => r.sid === a.id).length, 1, "a tank of its own"); assert.equal(a.rooms.filter((r) => r.id === "pool").length, 14, "desks for the accountant, messenger and up to twelve workers");
    a.rooms.forEach((r, j) => { assert.ok(r.box[0] >= a.box[0] - .01 && r.box[2] <= a.box[2] + .01 && r.box[1] >= a.box[1] - .01 && r.box[3] <= a.box[3] + .01, r.key); a.rooms.slice(j + 1).forEach((q) => assert.ok(!over(r.box, q.box), r.key + " " + q.key)); const [u, v] = a.F.back((r.box[0] + r.box[2]) / 2, (r.box[1] + r.box[3]) / 2); if (r.id === "boss") { assert.ok(Math.abs(u) < .01 && v > 13 && r.left != null, "Claude's own office is at the far end"); assert.ok(a.rooms.every((q) => q.id === "desk" || a.F.back(q.f.x, q.f.z)[1] < v), "behind everything but the subagents' offices"); } else if (r.id === "pool") assert.ok(Math.abs(u) < H.half - 1 && v < a.F.back(a.boss.f.x,a.boss.f.z)[1] && r.left == null, "the assistants sit in the main room"); else { assert.ok(r.left != null, "a room with a door"); if (!r.inner) assert.ok(Math.abs(u) > H.half, "it opens off the sides"); } }); }); }
});
// a small seeded generator, so that a failure can be repeated
const dice = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// Reject remote walls before testing a segment. Large loops have thousands of wall pieces.
const crosses = (wall,a,b) => wall[0]<=Math.max(a[0],b[0]) && wall[2]>=Math.min(a[0],b[0]) &&
  wall[1]<=Math.max(a[1],b[1]) && wall[3]>=Math.min(a[1],b[1]) && g.cuts(wall,a,b);
const near = (a, b) => Math.max(Math.max(a[0], b[0]) - Math.min(a[2], b[2]), Math.max(a[1], b[1]) - Math.min(a[3], b[3]));   // the gap between two boxes
test("office: 250 plans: one building; every repository has a stretch of the hallway for itself, and the room of the user stands in the middle, above everything", () => {
  for (let seed = 1; seed <= 250; seed++) {
    const r = dice(seed), n = 1 + Math.floor(r() * 24), repos = 1 + Math.floor(r() * 5), list = Array.from({ length: n }, (_, i) => ({ id: "s" + i, root: "/w/r" + Math.floor(r() * repos), last: 1e6, note: { first: i } })), M = g.officePlaces(); g.officeSlots(M, list); const grow = Object.entries(g.OFFICE.grow), offices = list.map((s) => ({ id: s.id, ...M.at.get(s.id), desks: Math.floor(r() * 14), more: Object.fromEntries(grow.map(([k, [, , most]]) => [k, g.OFFICE.step * Math.floor(r() * (most + 1))])) })), P = g.officePlan(offices, M.repos), say = "seed " + seed, all = (P) => JSON.stringify(P.suites.map((s) => [s.box, s.rooms.map((q) => q.box)]));
    assert.equal(all(g.officePlan(offices, M.repos)), all(P), say + ": the same again"); assert.equal(P.houses.length, 1, "one building"); assert.equal(new Set(P.sites.map((q) => q.repo)).size, M.repos.length); assert.ok(P.sites.length === M.repos.length || M.repos.some((k) => M.homes.get(k).at.length > 1), say + ": more than one stretch only for more than four sessions");
    P.sites.forEach(a => {
      assert.equal(new Set(a.suites.map(q => list.find(s => s.id === q.id).root)).size, 1, say + ": one repository");
      for (const S of a.suites) {
        assert.ok(near(S.box, P.core) > 0, say + ": clear of the middle");
        assert.equal(S.site, a, say + ": an office belongs to its own stretch");
        for (const other of P.suites) if (other !== S) assert.ok(near(S.box, other.box) > -.01, say + ": distinct wings");
      }
    });
    assert.ok(P.you.f.y >= g.OFFICE.high + .5 && P.you.box.every((v, i) => (i < 2 ? v > P.core[i] : v < P.core[i])), "on top of the tower in the middle");
    assert.ok(Math.abs(P.you.box[0] + P.you.box[2]) < .01);
    assert.equal(P.loop.sides.length, 4);
    assert.ok(P.sites.every((s,i) => !i || s.place > P.sites[i-1].place), say + ": ordered by relay place");
    const w = g.officeWalls(P); assert.ok(w.every((q) => q.hi <= g.OFFICE.high)); if (seed < 40) for (const S of P.suites) for (const q of S.rooms) if (q.left != null && q.id !== "desk") assert.ok(w.some((x) => x.win && q.f.back((x.b[0] + x.b[2]) / 2, (x.b[1] + x.b[3]) / 2)[1] < 0 && Math.abs(q.f.back((x.b[0] + x.b[2]) / 2, (x.b[1] + x.b[3]) / 2)[0]) < q.A / 2), "windows look into every room");
    // the hallway leads from the lobby past every office
    if (seed < 60) for (const S of P.suites) { const way = g.wayTo(P, S, { r: S.boss, i: 0 }, { lift: 0 }); assert.ok(way.every((p, i) => !i || !w.some((q) => q.y < 1 && q.lo < 1 && crosses(q.b, way[i - 1], p))), say + ": from its desk to the lift without a wall"); }
  }
});
test("office: an office grows in steps up to a limit, and the interior keeps its local coordinates", () => {
  const info = (k) => ({ files: k, searches: k, tests: Array(Math.min(k, 60)), commits: k, calls: k, done: k * 6 }), all = [0, 1, 5, 20, 80, 400, 5000, 1e6].map((k) => g.officeMore(info(k), k)); for (const [id, [, , most]] of Object.entries(g.OFFICE.grow)) { const l = all.map((m) => m[id] || 0); assert.equal(l[0], 0, id); assert.ok(l.every((v, i) => !i || v >= l[i - 1]), id + " never shrinks with more work"); assert.ok(l.every((v) => v <= most * g.OFFICE.step + 1e-9 && Math.abs(v / g.OFFICE.step - Math.round(v / g.OFFICE.step)) < 1e-6), id + ": " + l); }
  const plan = (desks, more = {}) => g.officePlan([{ id: "a", repo: "r", k: 0, n: 0, desks, more }, { id: "b", repo: "r", k: 1, n: 1, desks: 2, more: {} }, { id: "c", repo: "q", k: 0, n: 2, desks: 1, more: {} }]), at = (P) => new Map(P.suites.flatMap((S) => S.rooms.map((r) => [r.key, [...S.F.back(r.f.x,r.f.z), r.f.th-S.th].map((v) => Math.abs(v)<1e-8?"0":v.toFixed(6)).join()]))); let was = at(plan(0)); for (let k = 1; k <= 40; k++) { const now = at(plan(k)); for (const [id, v] of was) assert.equal(now.get(id), v, `${id} moved when office ${k} was added`); was = now; }
  const a = at(plan(6)), b = at(plan(6, Object.fromEntries(Object.entries(g.OFFICE.grow).map(([k, q]) => [k, q[2] * g.OFFICE.step])))); for (const [id, v] of a) assert.equal(b.get(id), v, id + " moved when the rooms grew deeper");
  const A = plan(4), B = plan(30), move = g.officeShift(A, B); for (const S of A.suites) for (const r of S.rooms) { const q = B.rooms.get(r.key), [dx, dz] = move(r.f.x, r.f.z); assert.ok(Math.hypot(r.f.x + dx - q.f.x, r.f.z + dz - q.f.z) < 1e-6, "an office moves as a whole, and who is in it with it"); }
  const C = g.officePlan([{ id: "b", repo: "r", k: 1, n: 1, desks: 2, more: {} }, { id: "z", repo: "s", k: 0, n: 5, desks: 1, more: {} }]);
  const S = C.by.get("b"), [x,z] = A.by.get("b").F.at(1,5), [dx,dz] = g.officeShift(A,C)(x,z), [a0,b0] = S.F.back(x+dx,z+dz);
  assert.ok(Math.hypot(a0-1,b0-5)<1e-6, "also when others have gone");
});
test("office: every way leads through doors and round what stands on the floor, from any room to any other, to the lift and out", () => {
  const cross = (P, S, way) => { const walls = P.walls.filter((w) => w.y < 1 && w.lo < 1).map((w) => w.b), lay = S.stands.filter((q) => (q[2] - q[0]) * (q[3] - q[1]) < 1); for (let i = 1; i < way.length; i++) { const [a, b] = [way[i - 1], way[i]], w = walls.find((q) => crosses(q, a, b)); if (w) return `${i}: through ${w.map((q) => q.toFixed(2))}`; if (lay.some((q) => g.cuts(q, S.F.back(...a), S.F.back(...b)))) return i + ": through the furniture"; } return null; };
  for (const [n, subs] of [[1, 0], [4, 5], [9, 13]]) { const P = planOf(n, subs); P.walls = g.officeWalls(P); for (const S of new Set([P.suites[0], P.suites[n - 1]])) for (const r of [...S.rooms, ...S.common.rooms]) { const spots = g.placesOf(r) + 3; for (let i = 0; i < spots; i++) { const from = { r, i };
    for (const [what, to] of [["boss", { r: S.boss, i: 0 }], ["library", { r: S.common.rooms.find((q) => q.id === "library"), i: 1 }], ["tank", { r: S.common.tanks.bays.find((q) => q.sid === S.id), i: 0 }], ["phones", { r: S.rooms.find((q) => q.id === "phones"), i: 0 }], ["last desk", { r: S.rooms.at(-1), i: 0 }], ["lift", { lift: i }], ["out", { out: 1 }]]) { if (to.r === r) continue; const way = g.wayTo(P, S, from, to), bad = cross(P, S, way); assert.equal(bad, null, `${r.key} ${i} -> ${what}`); assert.ok(way.every((p) => p.every(Number.isFinite))); const e = way.at(-1); if (to.r) { const s = g.spotOf(to.r, to.i), q = to.r.f.at(s.a, s.b); assert.ok(Math.hypot(e[0] - q[0], e[1] - q[1]) < .01); } else if (to.lift != null) assert.ok(g.inBox(S.house.b, ...e), "it ends in the lobby, before the lift"); else assert.equal(g.whereIs(P, ...e).elevator?.key, P.house.elevator.key, "it ends in a lift for the staff"); } } }
    for (const S of P.suites) { for (const at of [P.house.elevator.f.at(0, 1.1), S.house.lift.f.at(0, -1), P.house.elevator.f.at(0, -1)]) for (const r of S.rooms) { const way = g.wayTo(P, S, { x: at[0], z: at[1] }, { r, i: 0 }); assert.equal(cross(P, S, way), null, "from a lift to " + r.key); } } }
});
test("office: each kind of work has its room", () => {
  const room = (tool, input) => { const s = sess(D, "r", [...start, pre(tool, input, T0 + 2)]), c = s.state.calls.at(-1); return g.roomOfCall(c).join(); }, f = { file_path: "/w/shop/a.js" };
  assert.equal(room("Read", f), "library,reach"); assert.equal(room("Edit", { ...f, old_string: "a", new_string: "b" }), "desk,type"); assert.equal(room("Write", { ...f, content: "a" }), "desk,type"); assert.equal(room("Grep", { pattern: "x" }), "printroom,copy"); assert.equal(room("Glob", { pattern: "*.js" }), "printroom,copy"); assert.equal(room("Bash", { command: "rg total src" }), "printroom,copy"); assert.equal(room("Bash", { command: "cat a.js" }), "library,reach");
  assert.equal(room("Bash", { command: "cargo build" }), "desk,type"); assert.equal(room("Bash", { command: "npm test" }), "testlab,check"); assert.equal(room("Bash", { command: "git commit -m x" }), "archive,file"); assert.equal(room("WebFetch", { url: "https://example.org" }), "phones,phone"); assert.equal(room("mcp__linear__list", {}), "phones,phone");
});
test("office: what a session is up to comes from its events", () => {
  const at = (evs, t, more = {}) => g.officeState(Object.assign(sess(D, "a", evs), more), t); let d = at([...start, pre("Edit", { file_path: "/w/shop/a.js", old_string: "a", new_string: "b" }, T0 + 2)], T0 + 5); assert.equal(d.mode, "work"); assert.equal(d.goal, "fix the cart"); assert.equal(d.start, T0); assert.equal(d.given, T0 + 1); assert.equal(d.info.files, 1); assert.equal(d.sent, 0);
  d = at([...start, pre("Bash", { command: "git push" }, T0 + 2), ev("PermissionRequest", T0 + 3, { tool_name: "Bash", tool_input: { command: "git push" } })], T0 + 5); assert.equal(d.mode, "wait"); assert.match(g.officeSay(d), /waiting on you/);
  d = at([...start, ev("Stop", T0 + 4)], T0 + 9); assert.equal(d.mode, "rest"); assert.equal(d.answered, T0 + 4); assert.equal(d.sent, 1);
});
// one session played from T0 on, a step of 1/20 s: see(world, plan, t) after every step
function play(evs, secs, see, { from = 0, step = .05, me = null } = {}) {
  const W = g.officeWorld(); let P = null, sig = "", desks = null; for (let i = 0; i * step < secs; i++) { const t = T0 + from + i * step, s = sess(D, "a", evs.filter((e) => e.ts <= t)); if (!s.state.calls && !s.events.length) continue; const d = g.officeState(s, t); desks = g.officeDesks(d.crew); const more = g.officeMore(d.info, d.crew.length); if (sig !== desks.n + JSON.stringify(more)) { sig = desks.n + JSON.stringify(more); P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); } g.officeStep(W, P, [{ d, desks }], t, 100 + i * step, step, false, me); see(W, P, t, d); } return W;
}
const sub = (id, ts, more = {}) => ev("SubagentStart", ts, { agent_id: id, agent_type: "Explore", ...more });
test("office: a subagent walks to the library for a file, then to its own desk, carries its parcel to the lift and rests in the break room", () => {
  const evs = [...start, sub("g1", T0 + 2), pre("Read", { file_path: "/w/shop/a.js" }, T0 + 35, { agent_id: "g1", tool_use_id: "read" }), ev("PostToolUse", T0 + 35.4, { tool_name: "Read", tool_input: { file_path: "/w/shop/a.js" }, tool_response: {}, agent_id: "g1", tool_use_id: "read" }), ev("SubagentStop", T0 + 100, { agent_id: "g1" })], seen = [], carried = new Set(); let up = 0, drop = 0, last = null, dings = 0;
  play(evs, 200, (W, P, t, d) => { const p = W.men.get("a|g1"); for (const q of W.sounds) if (q[0] === "ding") dings++; drop = Math.max(drop, W.drops.size); if (!p) return; if (last) assert.ok(Math.hypot(p.x - last[0], p.z - last[1]) < (g.OFFICE.fast + .7) * .1 + .01, "nobody jumps"); last = [p.x, p.z]; const bad = P.walls.find((w) => w.y < 1 && w.lo < 1 && p.x > w.b[0] && p.x < w.b[2] && p.z > w.b[1] && p.z < w.b[3]); assert.ok(!bad, "not through a wall"); if (p.carry) carried.add(p.carry); const w = p.there && p.at?.r ? p.at.r.id : p.there && p.at?.lift != null ? "lift" : null; if (w && seen.at(-1) !== w) seen.push(w); up = Math.max(up, g.officeUp(W, d)); }, { step: .1 });
  const way = seen.join(" "); assert.match(way, /desk.*library.*desk.*lift.*breakroom/, way); for (const k of ["book", "parcel", "cup"]) assert.ok(carried.has(k), k); assert.ok(drop >= 1, "what it was given lay on its desk"); assert.equal(up, 1, "the parcel arrived upstairs"); assert.ok(dings >= 2, "the lift says ding when it leaves and when it is there");
});
test("office: the boss brings the answer to the lift, and a prompt lies on the desk", () => {
  let given = 0, stage = new Set(), up = 0; play([...start, ev("Stop", T0 + 12)], 100, (W, P, t, d) => { for (const q of W.drops.values()) if (q.you) { given++; assert.equal(q.room, P.suites[0].boss.key); } const p = W.men.get("a|main"); if (p?.stage) { assert.equal(W.staff.get("a")?.socket?.goal, "fix the cart"); stage.add(p.stage); } up = g.officeUp(W, d); }, { step: .1 }); assert.ok(given > 0); assert.ok(stage.has("bring") && stage.has("put")); assert.equal(up, 1);
});
test("office: opened in the middle of things, everybody is where they belong at once", () => {
  const evs = [...start]; for (let i = 0; i < 23; i++) evs.push(sub("g" + i, T0 + 2 + i * .1), pre("Read", { file_path: `/w/shop/${i}.js` }, T0 + 5 + i * .1, { agent_id: "g" + i })); let first = true;
  play(evs, .3, (W, P, t, d) => { if (!first) return; first = false; assert.equal(d.subs.length, 23); assert.equal(W.men.size, 33, "Claude, the accountant, eight staff and 23 subagents"); assert.equal(W.sounds.length, 0); const at = [...W.men.values()].filter((p) => p.role === "sub").map((p) => p.x.toFixed(2) + "," + p.z.toFixed(2)); assert.equal(new Set(at).size, 23, "no two stand in one place"); }, { from: 12 });
});
test("office: when an office gets more rooms, everybody moves with theirs", () => {
  const evs = [...start]; for (let i = 0; i < 10; i++) evs.push(sub("g" + i, T0 + 3 + i)); let grew = new Set(), checked = 0;
  play(evs, 25, (W, P) => { grew.add(P.suites[0].rooms.length); for (const p of W.men.values()) if (p.there && p.at?.r) { checked++; assert.equal(g.whereIs(P, p.x, p.z).room?.key, p.at.r.key, p.key); } }, { step: .1 }); assert.ok(grew.size > 2 && checked > 100);
});
test("office: on foot nobody gets through a wall or into the furniture, and every room can be entered", () => {
  const P = planOf(4, 6); P.walls = g.officeWalls(P); g.OFF.rooms.clear(); for (const r of [P.you, ...P.suites.flatMap((s) => s.rooms)]) { const blocks = []; g.furnish(g.shaper(), r.id, r.f, { files: 30, edited: 4, searches: 5, tests: [{ ok: true }], commits: 3, calls: 2, busy: 0, at: 0, seed: 3, live: true, n: 12, more: r.more || 0 }, { block: (a, b, c, d) => { const p = r.f.at(a, b), s = r.f.at(c, d); blocks.push([Math.min(p[0], s[0]), Math.min(p[1], s[1]), Math.max(p[0], s[0]), Math.max(p[1], s[1])]); }, sign: () => [0, 0, 1, 1] }); g.OFF.rooms.set(r.key, { blocks }); }
  const walk = (x, z, tx, tz, up = false, secs = 40) => { const k = g.OFF.walk = { x, z, up, y: up ? g.OFFICE.up : 0, yaw: Math.atan2(tx - x, tz - z), pitch: 0, vx: 0, vz: 0, turn: 0, gone: 0, bob: 0 }; g.OFF.keys.clear(); g.OFF.keys.add("w"); for (let i = 0; i < secs * 30 && Math.hypot(k.x - tx, k.z - tz) > .25; i++) { k.yaw = Math.atan2(tx - k.x, tz - k.z); g.officeWalkStep(P, 1 / 30, 100 + i / 30); assert.ok(!g.officeHits(P, k.x, k.z, k.up, .1), "stands clear"); } g.OFF.keys.clear(); return Math.hypot(k.x - tx, k.z - tz) < .26; };
  const gate = (S, r) => r.left != null ? r.f.at(0, -.7) : r.f.at(0, -.6); for (const S of P.suites) { const [hx, hz] = S.F.at(0, -1.2), [cx, cz] = S.F.at(0, .8); assert.ok(walk(hx, hz, cx, cz), "into the office"); for (const r of S.rooms) { const [dx, dz] = gate(S, r), [ix, iz] = r.f.at(0, r.id === "desk" ? .45 : .55); assert.ok(walk(dx, dz, ix, iz, false, 4), "into " + r.key); assert.equal(g.whereIs(P, g.OFF.walk.x, g.OFF.walk.z).room?.key, r.key); } }
  const h = P.house; assert.ok(!walk(h.x - 3.4, h.z, h.x - 3.4, h.z - 9, false, 4) && !walk(h.x, h.z, h.x, h.z + 9, false, 6), "not into the tower, nor out of the front door"); g.OFF.world = g.officeWorld(); assert.ok(!walk(...h.lift.f.at(0, -1), ...h.lift.f.at(0, 1), false, 4), "nor into the lift while it is shut"); g.liftAt(g.OFF.world, h.key).d0 = 1; assert.ok(walk(...h.lift.f.at(0, -1), ...h.lift.f.at(0, 1), false, 4), "but when it is open"); assert.equal(g.whereIs(P, ...h.lift.f.at(0, 1)).lift, true); g.OFF.world = g.officeWorld(); g.OFF.walk = null; g.OFF.rooms.clear();
});
test("office: the lift opens for who walks up to it, takes them upstairs and lets them out in the room of the user", () => {
  const W = g.officeWorld(), P = planOf(4, 0), h = P.house, f = h.lift.f, me = { yaw: f.th, up: false, vx: 0, vz: 0 }, put = (b) => { [me.x, me.z] = f.at(.2, b); }; put(-.6); let t = 0; const L = g.liftAt(W, h.key), run = (s, done) => { for (let i = 0; i < s * 20 && !done(); i++) { t += .05; g.officeStep(W, P, [], T0 + t, 100 + t, .05, false, me); if (L.y > .5 !== me.up && g.whereIs(P, me.x, me.z, me.up).lift) g.officeCarry(P, me, h, L.y > .5); } return done(); };
  assert.ok(run(3, () => L.d0 > .95), "the doors open"); assert.ok(!W.lifts.get("elevator")?.d0, "the private elevator stays independent"); put(1); assert.ok(run(14, () => L.phase === "top" && L.d1 > .9), "up, and the doors open there"); assert.equal(W.top, h.key); assert.ok(me.up); const [a, b] = P.up.f.back(me.x, me.z); assert.ok(Math.abs(a - .2) < 1e-6 && Math.abs(b - 1) < 1e-6 && Math.abs(Math.sin(me.yaw - P.up.f.th)) < 1e-6, "who rides keeps their place in the cabin and looks at the door");
  [me.x, me.z] = P.you.f.at(0, 3); assert.ok(run(12, () => L.d1 === 0 && W.top == null), "the doors close again, and the lift goes home"); [me.x, me.z] = P.you.f.at(0, .8); assert.ok(run(20, () => L.phase === "top" && L.d1 > .9), "it comes back for you"); [me.x, me.z] = P.up.f.at(0, 1); assert.ok(run(14, () => !me.up && L.d0 > .9), "and takes you down to the lobby you came from"); assert.ok(g.whereIs(P, me.x, me.z).lift);
});
test("office: everything that is sent arrives, whichever office it is from", () => {
  const W = g.officeWorld(), P = planOf(6, 0), h = P.house; for (const S of P.suites) for (let i = 0; i < 2; i++) g.liftAt(W, h.key).load.push({ sid: S.id, boss: true, dx: 0, dz: -.45 }); for (let t = 0; t < 90; t += .05) g.officeStep(W, P, [], T0 + t, 100 + t, .05, false, null); assert.equal(W.seen.size, 6); assert.equal([...W.seen.values()].reduce((a, b) => a + b, 0), 12); assert.equal(W.top, null);
});
test("office: every sign with an arrow points where it says, read from the side on which it can be read", () => {
  for (const n of [1, 3, 7]) { const P = planOf(n, 6), m = g.shaper(), by = new Map(P.suites.map((s, i) => [s.id, { id: s.id, no: i, project: "shop", start: 1.7e9, goal: "look round", mode: "work" }])); g.SIGNS.at.clear(); g.SIGNS.x = g.SIGNS.y = g.SIGNS.h = 0; const said = []; g.officeSigns(m, P, { by, desks: new Map(), said });
    let seen = 0; for (const { t, x, z, face, at, to: target, dir, routes } of said) {
      if (routes) {
        if (routes.some(row => row.kind === "lobby")) {
          const lines = t.split("   ");
          routes.forEach((row, i) => {
            assert.ok(lines[i].startsWith(row.dir === 1 ? "→" : "←"), lines[i]);
            const forward = (row.to - row.at + P.loop.length) % P.loop.length;
            assert.ok((row.dir === 1 ? forward : P.loop.length - forward) <= P.loop.length / 2 + 1e-6);
          });
        }
        continue;
      } if (!/[←→↑]/.test(t)) continue; seen++;
      if (Number.isFinite(at)) {
        const L = P.loop, forward = (target - at + L.length) % L.length;
        const side = L.sides.find(s => at>=s.start && at<s.start+s.length);
        assert.ok(side && Number.isFinite(target) && Math.abs(dir)===1, t);
        assert.ok((dir===1 ? forward : L.length-forward)<=L.length/2+1e-6, t+" takes the long way");
        const [dx,dz] = side.b.map((b,j)=>(b-side.a[j])/side.length);
        assert.ok(t.includes(dir===1 ? "\u2192" : "\u2190"), t+" shows the chosen arrow");
        assert.ok(dx*Math.cos(face)-dz*Math.sin(face)>.99, t+" clockwise is right from the reader");
        if (/LOBBY/.test(t)) assert.equal(target,L.lobby);
        else if (/LIBRARY/.test(t)) assert.ok(P.hubs.some(h=>h.rooms[0].door===target));
        else assert.ok(P.suites.some(S=>S.door===target));
        continue;
      }
      const right = [Math.cos(face), -Math.sin(face)], on = [-Math.sin(face), -Math.cos(face)], S = P.suites.find((q) => g.inBox(q.box, x, z)), to = (w) => /HALLWAY/.test(w) ? S.F.at(0, -2) : /LIFT/.test(w) ? (S ? S.F.at(0, -2) : [P.house.lift.f.x, P.house.lift.f.z]) : /OFFICES/.test(w) ? [Math.sign(x) * (Math.abs(x) < 12 ? 30 : 500), 0] : (S ? S.rooms : P.hubs.filter((q) => Math.sign(q.F.x) === Math.sign(x)).flatMap((q) => q.rooms)).filter((r) => r.id === { CLAUDE: "boss", "PRINT ROOM": "printroom", PHONES: "phones", LIBRARY: "library", ARCHIVE: "archive", AGENTS: "desk", CONTEXT: "tanks" }[w]).map((r) => [r.f.x, r.f.z]);
      for (const part of t.split("   ")) { for (const w of part.replace(/[←→↑]/, "").trim().split(/HALLWAY · LIBRARY|OFFICES · LOBBY · LIFTS/.test(part) ? /(?!)/ : / · (?=AGENTS|LIBRARY|CONTEXT|ARCHIVE)/)) { const a = part.match(/[←→↑]/)[0], all = to(w), l = Array.isArray(all[0]) ? all : [all]; assert.ok(l.length, w); assert.ok(l.some(([tx, tz]) => { const dx = tx - x, dz = tz - z, r = dx * right[0] + dz * right[1], f = dx * on[0] + dz * on[1]; return a === "↑" ? f > 1 : a === "→" ? r > 1 : r < -1; }), `${t}: ${w} is not there, ${n} offices`); } } }
    assert.ok(seen >= n * 4, seen + " signs with arrows"); }
});
test("office: the signs of up to forty offices fit on their sheet, with room to spare for the labels in the rooms", () => {
  for (const [n, desks] of [[1, 4], [4, 12], [7, 6], [16, 10], [40, 6]]) { const S = g.SIGNS, was = S.k; S.k = Math.min(1, Math.max(.28, Math.sqrt(4 / n))); S.at.clear(); S.x = S.y = S.h = 0; const gen = S.gen, P = planOf(n, desks), who = new Map(P.suites.flatMap((s) => s.rooms.filter((r) => r.id === "desk").map((r) => [r.key, r.i + 100 * +s.id.slice(1)]))); g.officeSigns(g.shaper(), P, { by: new Map(P.suites.map((s, i) => [s.id, { id: s.id, no: i, project: "shop", start: 1.7e9, goal: "look at " + i, mode: "work" }])), desks: who }); assert.equal(S.gen, gen, n + " offices"); assert.ok(S.y + S.h < S.H * .9, `${n} offices: ${S.y + S.h}`); S.k = was; }
});
test("turning by drag is inverse: what is near goes against the hand, in the prism, the brain and the 3D web; in the office it goes with the hand", () => {
  const src = D.get("start").toString(); assert.match(src, /dragA = drag\.a - dx \* \.008; dragT = drag\.t - dy \* \.008/);
  for (const mode of ["prism", "brain", "deep"]) { const near = D.get(`(() => { const N = camera("${mode}", .3, 0, 1000, 800).N; const at = (a, t) => { dragT = t; const q = camera("${mode}", .3, a, 1000, 800).turn(N); dragT = 0; return q; }; return [at(0, 0), at(-.2, 0), at(0, -.2)]; })()`); assert.ok(near[1][0] < near[0][0] - .05, mode + ": a drag to the right moves what is near to the left"); assert.ok(near[2][1] < near[0][1] - .05, mode + ": a drag down moves it up"); }
  const cam = (a) => { D.get(`(dragA = ${a}, 0)`); const c = g.officeCam(planOf(1, 0), 1000, 700, { w: 950, h: 680 }, null, null); D.get("(dragA = 0)"); return c; }, a = cam(0), b = cam(-.2), v = g.lens(a), front = [a.x + 5 * Math.sin(a.yaw), 0, a.z + 5 * Math.cos(a.yaw)], shift = g.lens({ ...b, K: a.K, ox: a.ox }).to(front)[0] - v.to(front)[0]; assert.ok(shift > 1, `a drag to the right moves what is near to the right: ${shift}`);
});
for (const phone of [false, true]) test(`office: every session is there and can be tapped${phone ? " on a phone" : ""}, also in a crowd, and no prompt or answer stands there beyond its goal line`, () => {
  const V = load({ phone }), h = V.get(names), [W, Hh] = phone ? [390, 560] : [1080, 800], now = Date.now() / 1000;
  for (const many of [1, 6, 38]) {
    V.ctx.performance.now = () => many * 31000;
    h.sessions.clear(); h.OFF.slots = h.officePlaces(); h.OFF.cam = null; const secret = "the reply says pineapple"; for (let i = 0; i < many; i++) { const e = genSession(i + 1, 40, { files: 10, t0: now - 500 }), s = sess(V, "s" + i, [ask("tidy page " + i + " and make it quick", now - 501), ...e, ev("Stop", now - 1, { last_assistant_message: secret })], "/w/r" + i % 5); s.last = now - i / 50; h.sessions.set(s.id, s); }
    h.officeGo(null); for (let i = 0; i < 3; i++) h.drawOffice(W, Hh, .05); assert.equal(new Set(h.OFF.plan.sites.map((q) => q.repo)).size, Math.min(5, many), "a ground for each repository"); assert.equal(h.OFF.offices.length, many); const got = new Set(); for (const [x, y] of h.OFF.hits) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); } for (let y = 4; y < Hh; y += 7) for (let x = 4; x < W; x += 7) { const q = h.officeTap(x, y); if (q) got.add(q.id); } assert.equal(got.size, many, "every office can be tapped");
    for (const [i, { d }] of h.OFF.offices.entries()) { h.officeGo(d.id); if (i < 8) h.drawOffice(W, Hh, .05); const html = h.officeCard(now); assert.ok(!/pineapple/.test(html)); assert.ok(html.includes("see its web")); assert.ok(d.goal.length <= 140 && !/pineapple/.test(d.goal + d.text)); } assert.ok(![...h.SIGNS.at.keys()].some((k) => /pineapple/.test(k)));
  }
});
test("office: people fit under the doors, sit on their chairs, and their hands are where the keys, the shelf and the drawer are", () => {
  const H = g.OFFICE, find = (size, kind, seed, act, more = {}) => { let o = null; const m = g.shaper(), fig = {}; for (let i = 0; i < 60; i++) { o = g.drawPerson(m, { walk: null, pace: 0, carry: null, kind, size, fade: 1, calm: false, detail: 2, fail: 0, x: 0, y: 0, z: 0, face: 0, act, since: (more.at || 3) - 3 + i * .05, now: 100 + i * .05, dt: .05, fig, seed, ...more }); } let top = 0; for (let i = 0; i < m.n; i++) top = Math.max(top, m.d[i * 12 + 1]); return { ...o, top }; };
  assert.equal(g.OFF_TALL, .9); for (let seed = 1; seed < 16; seed++) for (const [kind, k] of [["boss", 1.03], ["sub", .97]]) { const size = g.OFF_TALL * k, up = find(size, kind, seed, "stand"), was = find(k, kind, seed, "stand"); assert.ok(Math.abs(up.top / was.top - .9) < .01, "a tenth shorter"); assert.ok(up.top < H.lintel - .3 && up.top < H.high - 1, `${up.top.toFixed(2)} m under a door of ${H.lintel}`);
    const key = find(size, kind, seed, "type"), old = find(1, kind, seed, "type"); assert.ok(Math.abs(key.hand[1] - old.hand[1]) < .03 && Math.abs(key.hand[2] - old.hand[2]) < .05, `hands on the keys: ${key.hand} was ${old.hand}`); assert.ok(key.head[1] > 1.0 && key.head[1] < old.head[1], "sits on the same chair, and is shorter");
    for (const [act, at] of [["reach", 2.35], ["copy", 1.05], ["copy", 5], ["check", 2], ["file", 1.1], ["read", 5]]) { const a = find(size, kind, seed, act, { at }).hand, b = find(1, kind, seed, act, { at }).hand; assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < .04, `${act}: the hand is at ${a.map((v) => v.toFixed(2))}, the thing at ${b.map((v) => v.toFixed(2))}`); }
    const put = find(size, kind, seed, "put", { at: 1.3, goal: [0, .745, .56] }); assert.ok(Math.abs(put.thing[1] - .745 - .12) < .03 && Math.abs(put.thing[2] - .56) < .04, "the parcel stands on the table: " + put.thing); }
});
test("office: silent, and in no trouble, where there is no sound", () => { g.SOUND.wake(); g.SOUND.ear(0, 1, 0, 0, 1); for (const k of ["key", "space", "page", "print", "ding", "thud", "doors", "drawer", "pour", "step", "knob", "ring", "pick"]) g.SOUND[k](0, 0, 0, 1); g.SOUND.hum(.3); g.SOUND.rest(); });
test("signs: raised letters, each made once, with sides and a shadow near and only a face far away", () => {
  const a = g.letter("A", "#eaf5ed", "#16241c"), far = g.letter("A", "#eaf5ed", "#16241c", true), zs = new Set([...Array(a.n).keys()].map((i) => a.d[i * 12 + 2].toFixed(2)));
  assert.equal(g.letter("A", "#eaf5ed", "#16241c"), a, "made once"); assert.ok(zs.size >= 4 && far.n * 3 < a.n, "depth and shadow near, a face far"); assert.ok(far.n > 0);
  const P = planOf(3, 6), groups = new Map(), said = [], long = "feature/a-very-long-branch-name-that-goes-on-and-on-for-ever";
  g.officeSigns(g.shaper(), P, { by: new Map(P.suites.map((s, i) => [s.id, { id: s.id, no: i, project: "my-repository-with-a-very-long-name", branch: long, start: 1.7e9, goal: "look", mode: "work" }])), desks: new Map(), said }, groups);
  assert.ok(said.some((q) => q.t.includes("feature/") && q.t.endsWith("…")), "long branch names end in an ellipsis"); assert.ok(said.some((q) => q.t === "LIFT · YOU"));
  let near = 0, little = 0; for (const q of groups.values()) { near += q.near.n; little += q.far.n; } assert.ok(near > 0 && little * 3 < near);
  for (const q of groups.values()) for (const m of [q.near, q.far]) for (let i = 0; i < m.n; i++) { const [x, y, z] = m.d.slice(i * 12, i * 12 + 3); assert.ok(said.some((s) => Math.hypot(s.x - x, s.z - z) <= s.w / 2 + .2 && y >= s.y - .02 && y <= s.y + s.h + .02), "a letter stands on its plate"); }
  for (const q of said) for (const l of g.lettersOf(q.t.split("   "), q.w, q.h)) { assert.ok((l.text.length * 6 - 1) * l.cell <= q.w + 1e-9, l.text + " fits across"); assert.ok(l.y >= -q.h / 2 - 1e-9 && l.y + 7 * l.cell <= q.h / 2 + 1e-9, l.text + " fits upright"); }
});
