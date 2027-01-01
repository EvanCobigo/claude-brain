// Claude's desk: papers and books in one stack each at its own right hand, what each is for, and the lift's bell.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ SOUND, OROOM, DESK_PILE, DELIVER_AT, deskIntake, deskPoint, OPI, spotOf, shaper, stir, deskCells, deskWords, officePlan, officeWalls, officeWorld, officeStep, officeState, officeDesks, officeMore, paperTitle, inRoom, PERSON_SEATED, drawPerson })"), T0 = Date.now() / 1000 - 30, OV = 12;
let n = 0; const ev = (hook_event_name, ts, more = {}) => ({ ts, event: { hook_event_name, cwd: "/w/shop", session_id: "a", ...more } }), call = (tool_name, tool_input, ts, secs = .5) => { const tool_use_id = "t" + ++n; return [ev("PreToolUse", ts, { tool_name, tool_input, tool_use_id }), ev("PostToolUse", ts + secs, { tool_name, tool_input, tool_use_id, tool_response: {} })]; };
const start = [ev("SessionStart", T0), ev("UserPromptSubmit", T0 + 1, { prompt: "fix the cart" })];
function play(evs, secs, see) { const W = g.officeWorld(); let P = null, sig = ""; for (let i = 0; i * .1 < secs; i++) { const t = T0 + i * .1, s = D.api.newSession("a"); s.root = "/w/shop"; s.events = evs.filter((e) => e.ts <= t); s.state = D.api.build(s); s.last = s.state.last; const d = g.officeState(s, t), desks = g.officeDesks(d.crew), more = g.officeMore(d.info, d.crew.length), q = desks.n + JSON.stringify(more); if (q !== sig) { sig = q; P = g.officePlan([{ id: "a", wing: "shop", k: 0, n: 0, desks: desks.n, more }]); P.walls = g.officeWalls(P); } g.officeStep(W, P, [{ d, desks }], t, 100 + i * .1, .1, false); see(W, P, t, s); } }

test("desk: the lift's bell is short and it, the doors and the motor are quiet", () => {
  const sr = 24000, d = g.SOUND.sample("ding", 0, sr); let last = 0; for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > .03) last = i; assert.ok(last / sr < .45, `it rings for ${(last / sr).toFixed(2)} s`); assert.ok(last / sr > .1, "but it is a bell");
  assert.ok(g.SOUND.loud("ding") <= .5 * .4 && g.SOUND.loud("doors") <= .25 * .4 && g.SOUND.motor <= .03 * .4, "clearly quieter than they were (.5, .25, .03)");
});
test("desk: both stacks lie at Claude's own right hand, on the desk, clear of each other and of what stands there", () => {
  const R = g.OROOM.boss, seat = R.spots[0], K = R.desk, right = -Math.cos(seat.face);
  const [paper, book, parcel] = [g.DESK_PILE.paper, g.DESK_PILE.book, [R.drop[0], R.drop[2]]];
  const sizes = [[.11, .15], [.11, .085], [.17, .14]];
  const objects = [paper, book, parcel];
  for (const [i, [x, z]] of objects.entries()) {
    const [w, h] = sizes[i];
    assert.ok(x - w > K.a0 && x + w < K.a1 && z - h > K.b0 && z + h < K.b1);
    if (i < 2) assert.ok((x - seat.a) * right > .3, "to the boss's right");
    for (let j = 0; j < i; j++) {
      assert.ok(Math.abs(x - objects[j][0]) > w + sizes[j][0] || Math.abs(z - objects[j][1]) > h + sizes[j][1], "separate footprints");
    }
  }
  for (const [i, kind] of [[g.DELIVER_AT, "paper"], [10, "book"]]) {
    const room = { id: "boss" }, spot = g.spotOf(room, i), hand = g.deskIntake(room, i, g.deskPoint(kind));
    const m = g.shaper(), fig = {};
    for (let t = 0; t < .69; t += .02) {
      m.clear();
      const p = g.drawPerson(m, { x: spot.a, y: 0, z: spot.b, face: spot.face, act: "drop",
        since: t, now: t, dt: .02, fig, seed: 3, size: .87, carry: kind, n: 1, hand, kind: "temp", detail: 1 });
      if (t > .66) assert.ok(Math.hypot(p.thing[0] - g.DESK_PILE[kind][0], p.thing[2] - g.DESK_PILE[kind][1]) < .13, "the hand gets there");
    }
  }
});
test("desk: everything is stacked on the same spot, one on top of the other, and even a hundred do not hide the desk", () => {
  const box = (info) => { const m = g.shaper(), none = g.shaper(); g.stir(none, "boss", (p) => p, { live: true }, 5, true); g.stir(m, "boss", (p) => p, { live: true, eds: "0".repeat(200), ...info }, 5, true); const l = []; for (let i = 0; i < m.n; i++) { const [x, y, z] = m.d.slice(i * OV, i * OV + 3); l.push([x, y, z]); } const near = (k) => l.filter(([x, y, z]) => Math.abs(x - g.DESK_PILE[k][0]) < .125 && Math.abs(z - g.DESK_PILE[k][1]) < .19 && y > .7745); return { paper: near("paper"), book: near("book"), n: m.n - none.n }; }, top = (l) => l.reduce((a, p) => Math.max(a, p[1]), 0);
  const papers = (k) => Array.from({ length: k }, () => ({ n: 1, says: [{ what: "search", say: "x" }] })), books = (k) => Array.from({ length: k }, (_, i) => ({ k: i })); let was = 0; for (const k of [1, 2, 5, 9]) { const q = box({ papers: papers(k) }); assert.equal(q.paper.length, q.n, "nothing lies elsewhere"); assert.ok(top(q.paper) > was); was = top(q.paper); } was = 0; for (const k of [1, 2, 5, 9]) { const q = box({ books: books(k) }); assert.equal(q.book.length, q.n); assert.ok(top(q.book) > was); was = top(q.book); }
  const many = box({ papers: papers(100), books: books(100) }); assert.ok(top(many.paper) < 1 && top(many.book) < 1.25);
});
test("desk: every paper says what it was asked for, every book which file it is and what for", () => {
  const evs = [...start, ...call("Grep", { pattern: "total" }, T0 + 3), ...call("Bash", { command: "npm test" }, T0 + 4, 3), ...call("Read", { file_path: "/w/shop/cart.js" }, T0 + 5)], said = new Set(), backs = new Set(); let n = 0, m = 0;
  play(evs, 100, (W, P, t, s) => { const q = W.staff.get("a"); if (!q) return; for (const p of q.papers.concat(q.sheaf)) { n++; assert.ok(p.says.length >= 1); for (const x of p.says) { assert.ok(x.what && x.say); said.add(x.what + ":" + x.say); } assert.ok(g.paperTitle(p)); } if (q.books.length) { m++; const c = g.deskCells(q, [{ path: "/w/shop/cart.js" }], "0"); const text = []; const ctx = new Proxy({}, { get: (o, k) => k === "fillText" ? (x) => text.push(x) : () => ({ width: 1 }), set: () => true }); for (const x of c) x.paint(ctx); if (c.some((x) => x.k === "back0")) { assert.ok(text.includes("cart.js")); backs.add(text.at(-1)); } } });
  assert.ok(n && m); assert.ok([...said].some((x) => x === "search:Grep"), [...said].join()); assert.ok([...said].some((x) => x === "test run:npm test"), [...said].join()); assert.ok(backs.has("to read") && backs.has("read"), [...backs].join());
  const uv = { page: [0, 0, 1, 1], tabs: [0, 0, 1, 1] }, q = { papers: Array.from({ length: 9 }, () => ({ says: [{ what: "git", say: "git log" }] })), books: Array.from({ length: 15 }, (_, k) => ({ k })) }, cells = g.deskCells(q, [], ""); for (const c of cells) uv[c.k] = [0, 0, 1, 1]; assert.ok(g.deskWords(uv).backs.filter(Boolean).length >= 15, "each of fifteen books has its words");
});
