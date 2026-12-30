// Walking through the office on the whole screen: the held mouse, Esc, what gives the mouse back and takes it again, a phone's rim, and the ride by lift.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const names = "({ OFFICE, OFF, sessions, officeWalk, officeKey, officeFull, officeLock, officeLook, officeTurn, officeUse, officeShut, officeClick, officeLeave, officeRide, officeRideStep, officeWalkStep, officeInset, officeHits, whereIs, liftUses, officeAim, drawOffice, lens, cv })";
// a viewer with sessions in several repositories, a mouse that can be held, and a clock of its own
function open({ mouse = true, sessions = [["a", "/w/shop"], ["b", "/w/shop"], ["c", "/w/tool"]], calm = false, locks = true } = {}) {
  const V = load({ phone: !mouse }), g = V.get(names), now = Date.now() / 1000, M = { asked: 0, freed: 0, t: 1000, on: false, later: [] }; if (calm) V.get("calmMotion").matches = true;
  V.ctx.pick = () => {}; const get = V.ctx.document.getElementById; V.ctx.document.getElementById = (id) => id === "offpop" ? Object.assign(get(id), { getBoundingClientRect: () => null }) : get(id); V.ctx.matchMedia = () => ({ matches: mouse }); V.ctx.performance.now = () => M.t; V.ctx.setTimeout = (f, ms) => { M.later.push([f, ms]); }; if (locks) g.cv.requestPointerLock = () => { M.asked++; if (M.no) return Promise.reject(new Error("too soon")); g.OFF.locked = true; }; else g.cv.requestPointerLock = null; V.ctx.document.exitPointerLock = () => { M.freed++; g.OFF.locked = false; };
  for (const [id, root] of sessions) { const s = V.api.newSession(id); s.root = root; let n = 0; s.events = [["SessionStart", {}], ["UserPromptSubmit", { prompt: "fix the cart" }], ["PreToolUse", { tool_name: "Bash", tool_input: { command: "npm test" }, tool_use_id: "t" + n }]].map(([k, o]) => ({ ts: now - 60 + n++, event: { hook_event_name: k, session_id: id, cwd: root, ...o } })); s.state = V.api.build(s); s.last = s.state.last; g.sessions.set(id, s); }
 
  { const R = V.get("ROOM"); for (const k of Object.keys(R)) if (typeof R[k] === "function") R[k] = () => true; R.cut = function* () {}; }   // as if there were a graphics card: without one nobody walks
 const draw = (n = 1, ms = 50) => { for (let i = 0; i < n; i++) { M.t += ms; g.drawOffice(900, 600, ms / 1000); } }; draw(3); return { V, g, M, draw };
}

test("whole screen: the button starts the walk and holds the mouse, Esc frees it, the next Esc leaves the whole screen, the last one the walk", () => {
  const { g, M } = open(), O = g.OFF; g.officeFull(true); assert.ok(O.full && O.walk && O.locked); g.officeFull(true); assert.equal(M.asked, 1, "pressing again asks for nothing"); assert.equal(g.officeKey("Escape"), true); assert.ok(!O.locked && O.full && O.walk); g.officeKey("Escape"); assert.ok(!O.full && O.walk); g.officeKey("Escape"); assert.ok(!O.walk);
  g.officeFull(true); g.officeWalk(false); assert.ok(!O.full && !O.locked && !O.walk, "ending the walk ends the whole screen"); g.officeFull(true); g.officeLeave(); assert.ok(!O.full && !O.locked && !O.walk && !O.pop, "so does leaving the office");
});
test("whole screen: without a mouse to hold, or on a phone, it is the same walk", () => {
  for (const o of [{ mouse: false }, { locks: false }]) { const { g, M } = open(o); g.officeFull(true); assert.ok(g.OFF.full && g.OFF.walk && !g.OFF.locked); assert.equal(M.asked, 0); g.officeFull(false); assert.ok(!g.OFF.full && g.OFF.walk); }
});
test("whole screen: just after Esc a browser says no; it is asked once more, not again and again", async () => {
  const { g, M } = open(); M.no = true; g.officeFull(true); await new Promise((r) => setImmediate(r)); const wait = M.later.filter(([, ms]) => ms === 1300); assert.equal(wait.length, 1); wait[0][0](); await new Promise((r) => setImmediate(r)); assert.equal(M.asked, 2); assert.equal(M.later.filter(([, ms]) => ms === 1300).length, 1);
  M.no = false; g.officeFull(false); wait[0][0](); assert.ok(!g.OFF.locked, "nor when the whole screen is over");
});
test("the held mouse: right looks right, down looks down, both the same way as a drag on foot; a leap no hand made is left out", () => {
  const { g } = open(); g.officeFull(true); const k = g.OFF.walk; Object.assign(k, { yaw: .5, pitch: 0 }); g.officeLook(100, 0); assert.ok(k.yaw < .5 && k.pitch === 0);
  const v = g.lens({ x: k.x, y: 1.6, z: k.z, yaw: .5 + Math.PI, pitch: 0, D: .02, K: 700, ox: 0, oy: 0 }), at = (yaw, y) => v.to([k.x + Math.sin(yaw) * 5, 1.6 + y, k.z + Math.cos(yaw) * 5]); assert.ok(at(k.yaw, 0)[0] > 50, "what is looked at now was on the right"); g.officeLook(0, 100); assert.ok(k.pitch < 0 && at(.5, Math.tan(k.pitch) * 5)[1] > 50, "and below");
  const was = [k.yaw, k.pitch]; g.officeLook(640, 0); g.officeLook(0, -512); assert.deepEqual([k.yaw, k.pitch], was); for (let i = 0; i < 200; i++) g.officeLook(0, 200); assert.ok(k.pitch >= -1.2 && k.pitch < -1.19, "never over backwards"); const y = k.yaw; g.officeTurn(10, 0, .005); assert.ok(k.yaw < y);
});
test("on foot the picture follows the head at once: once you are there it glides no more", () => {
  const { g, draw } = open(); g.officeFull(true); draw(80); assert.equal(g.OFF.gliding, false); const k = g.OFF.walk; for (const d of [150, 150, -200]) { g.officeLook(d, 40); draw(); assert.ok(Math.abs(Math.sin(g.OFF.cam.yaw - Math.PI - k.yaw)) < 1e-6 && Math.abs(g.OFF.cam.pitch + k.pitch) < 1e-6, "no lag"); assert.equal(g.OFF.gliding, false); }
});
test("a popup gives the mouse back while you read, and closing it takes it again; a tap beside it uses nothing", () => {
  const { g, M, draw } = open(), O = g.OFF; g.officeFull(true); draw(80); { const f = O.plan.houses[0].lift.f, [x, z] = f.at(0, -1.4); Object.assign(O.walk, { x, z, yaw: f.th, pitch: 0 }); } draw(3); assert.equal(O.hot?.kind, "lift", "the lift door stands before you"); const n = M.asked;
  g.officeKey("w"); assert.ok(O.keys.has("w")); assert.equal(g.officeKey("f"), true); assert.ok(O.pop && !O.locked && !O.keys.size); const z = O.walk.z, x0 = O.walk.x; O.keys.add("w"); draw(5); assert.equal(O.walk.z + O.walk.x, z + x0, "nobody walks behind it"); O.keys.clear(); g.officeKey("Escape"); assert.ok(!O.pop && O.locked && O.full); assert.equal(M.asked, n + 1);
  draw(2); g.officeClick(5, 5); assert.ok(O.pop && !O.locked, "a click uses what stands in the middle, wherever the pointer was"); O.again = true; g.officeShut(true); O.shutTap = true; g.officeClick(450, 300); assert.ok(!O.pop && O.locked, "the click that closed it only takes the mouse again");
  g.officeKey("Escape"); g.officeKey("f"); g.officeKey("Escape"); assert.ok(!O.locked, "it stays free when it was free before");
});
test("the lift: a door outside on both floors, two buttons within, and every ride ends in the free where it says", () => {
  for (const calm of [false, true]) { const { g, draw, M } = open({ calm }), O = g.OFF; g.officeFull(true); draw(2); const P = O.plan, k = () => O.walk, LH = (id) => O.world.lifts.get(P.by.get(id).house.key), ids = P.suites.map((s) => s.id); assert.equal(ids.length, 3);
    const f0 = P.houses[0].lift.f; for (const [[x, z], up, i] of [[f0.at(0, -1.5), false, 1], [P.you.f.at(0, 1), true, 1], [f0.at(0, .9), false, 0], [P.up.f.at(0, .9), true, 0]]) { Object.assign(k(), { x, z, up, y: up ? g.OFFICE.up : 0 }); const u = g.liftUses(P, k()); assert.equal(u.length, 1); assert.equal(u[0].i, i); const eye = [x, k().y + 1.62, z], d = u[0].at.map((q, j) => q - eye[j]), l = Math.hypot(...d); assert.ok(l < 3.2, "within reach"); assert.equal(g.officeAim(u, eye, d.map((q) => q / l))?.u, u[0]); }
    for (const to of ["you", "hall", ids[0], "you", ids[2], ids[1], "hall", "hall", "you", "you"]) { const go = to === ids[2]; if (go && LH(to)) LH(to).phase = "go"; g.officeRide(to); assert.ok(!O.pop); const from = [k().x, k().z]; let dark = 0; for (let i = 0; i < 40; i++) { M.t += 50; dark = Math.max(dark, g.officeRideStep(P, M.t / 1000)); } assert.ok(calm || dark > .85, "dark for a moment"); assert.ok(!k().ride); const h = g.whereIs(P, k().x, k().z, k().up), S = P.by.get(to), L = O.world.lifts.get(k().via); assert.ok(L); assert.equal(k().up, to === "you"); assert.equal(k().y, to === "you" ? g.OFFICE.up : 0); assert.ok(!g.officeHits(P, k().x, k().z, k().up), to + " " + from); assert.ok(!h.lift); if (S) assert.ok(Math.hypot(k().x - S.F.x, k().z - S.F.z) < 1.5 && k().via === S.house.key); else assert.ok(to === "you" ? h.room?.id === "you" : h.hall); if (L.phase !== "go") { assert.equal(L[to === "you" ? "d0" : "d1"], 0, "the door it left is shut"); assert.equal(L.y, to === "you" ? 1 : 0); }
      const a = [k().x, k().z]; O.keys.add("w"); for (let i = 0; i < 10; i++) g.officeWalkStep(P, .03, M.t / 1000 + i * .03); O.keys.clear(); assert.ok(Math.hypot(k().x - a[0], k().z - a[1]) > .2, "and you can walk on"); } }
});
test("a phone's rim: words keep clear of it on the whole screen, and only there", () => {
  const { g } = open({ mouse: false }); assert.equal(g.officeInset(390, 664).join(), "0,0"); g.officeFull(true); g.OFF.rim = { k: "390x664", v: [0, 37] }; assert.equal(g.officeInset(390, 664).join(), "0,37"); g.officeFull(false); assert.equal(g.officeInset(390, 664).join(), "0,0"); g.officeFull(true); assert.equal(g.OFF.rim, null, "measured anew each time");
});
