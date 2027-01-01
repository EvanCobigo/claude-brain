// The office stays fast: how much a picture may ask for, what may be left out of it, and that opening a panel writes only what is seen.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

// a graphics card that paints nothing and counts everything
function card() {
  const n = { draws: 0, sent: 0, made: 0, programs: 0, tex: 0 }, names = new Map(), multi = { multiDrawArraysWEBGL() { n.draws++; } };
  const gl = new Proxy({}, { get(_, k) {
    if (typeof k !== "string") return undefined; if (/^[A-Z][A-Z0-9_]*$/.test(k)) { if (!names.has(k)) names.set(k, names.size + 1); return names.get(k); }
    if (/^draw(Arrays|Elements)/.test(k)) return () => { n.draws++; }; if (k === "getExtension") return (x) => x === "WEBGL_multi_draw" ? multi : null; if (k === "getParameter") return () => 4; if (k === "checkFramebufferStatus") return () => gl.FRAMEBUFFER_COMPLETE; if (k === "isContextLost") return () => false;
    if (k === "bufferSubData") return (t, at, d, from, long) => { n.sent += long ? long * (d.BYTES_PER_ELEMENT || 1) : d.byteLength; }; if (k === "bufferData") return (t, d) => { n.made++; n.sent += d.byteLength || 0; }; if (/^tex(Sub)?Image2D$/.test(k)) return () => { n.tex++; }; if (k === "linkProgram") return () => { n.programs++; }; if (k === "getInternalformatParameter") return () => [4]; if (/InfoLog$/.test(k)) return () => ""; return () => ({});
  } });
  return { n, el: { style: {}, hidden: true, width: 0, height: 0, getContext: (k) => k === "webgl2" ? gl : null, addEventListener() {} } };
}
// a page with `many` sessions, each with `subs` subagents at work, and a clock of its own
function office({ many = 3, subs = 3, phone = false, byId = {} } = {}) {
  const C = card(), M = { t: 1000, wall: 1.79e9, cost: 0 }, V = load({ phone, byId: { room: C.el, ...byId } }), g = V.get("({ OFF, OFFICE, ROOM, OFIT, OV, sessions, drawOffice, officeWalk, officePlan, officeWalls, officeSight, officeReady, shaper, SOUND, whole, webBoxOf: () => webBox })");
  V.ctx.performance.now = () => M.t += M.cost; V.ctx.Date = class extends Date { constructor(...a) { super(...(a.length ? a : [M.wall * 1000])); } static now() { return M.wall * 1000; } }; V.ctx.pick = () => {}; V.get("console = { ...console, warn() {} }");
  const add = (id, root) => { const s = V.api.newSession(id); s.root = root; s.n = 0; g.sessions.set(id, s); say(id, "SessionStart"); say(id, "UserPromptSubmit", { prompt: "fix the cart" }); for (let i = 0; i < subs; i++) say(id, "SubagentStart", { agent_id: id + "g" + i, agent_type: "Explore" }); return s; };
  const say = (id, hook_event_name, more = {}, back = 0) => { const s = g.sessions.get(id); s.events.push({ ts: M.wall - 5 - back, event: { hook_event_name, session_id: id, cwd: s.root, ...more } }); s.state = V.get("advance")(s); s.last = s.state.last; };
  for (let i = 0; i < many; i++) add("s" + i, "/w/repo" + (i >> 1));
  const [W, H] = phone ? [390, 488] : [900, 600], draw = (n = 1, ms = 1000 / 60) => { for (let i = 0; i < n; i++) { M.t += ms; M.wall += ms / 1000; g.drawOffice(W, H, ms / 1000); } }; draw(60, 50); assert.ok(g.ROOM.ok, "the made-up card is used"); return { V, g, M, C, add, say, draw };
}
const stand = (g, S, a, b) => { g.OFF.focus = null; g.officeWalk(true); const [x, z] = S.F.at(a, b); Object.assign(g.OFF.walk, { x, z, yaw: S.th }); };

test("speed: the card's buttons say how long each list is without making it", () => {
  const { V, g, M, say, draw } = office({ many: 2, subs: 3 }), use = V.get("({ countOf, listOf, LISTS, LIST_IS })"); let n = 0;
  for (const [tool, input] of [["Read", { file_path: "/w/repo0/a.js" }], ["Edit", { file_path: "/w/repo0/b.js", old_string: "a", new_string: "b" }], ["Grep", { pattern: "x" }], ["Bash", { command: "npm test" }], ["Bash", { command: "git commit -m one" }], ["WebFetch", { url: "https://example.org" }]]) for (const who of [{}, { agent_id: "s0g1", agent_type: "Explore" }]) { const id = "u" + ++n; say("s0", "PreToolUse", { tool_name: tool, tool_input: input, tool_use_id: id, ...who }); if (n % 5) say("s0", "PostToolUse", { tool_name: tool, tool_input: input, tool_response: "", tool_use_id: id, ...who }); }
  draw(5); const S = g.sessions.get("s0").state, kinds = new Set([...Object.keys(use.LISTS), ...Object.keys(use.LIST_IS)]); let some = 0;
  for (const t of [M.wall, M.wall - 5.5]) for (const k of kinds) for (const o of [{}, { ag: "main" }, { ag: "s0g1" }, { tool: "Bash" }]) { const l = use.listOf(S, k, t, o).length; some += l; assert.equal(use.countOf(S, k, t, o), l, `${k} ${JSON.stringify(o)}`); } assert.ok(some > 20, "there was something to count");
});

test("speed: a picture of a full office is a dozen calls, also with many more sessions", () => {
  const few = office({ many: 2, subs: 2 }), lots = office({ many: 10, subs: 8 });
  for (const [o, name] of [[few, "few"], [lots, "lots"]]) { o.draw(120, 50); Object.assign(o.C.n, { draws: 0, programs: 0 }); o.draw(60); const d = o.C.n.draws / 60; assert.ok(d <= 25, `${name}: ${d} calls a picture`); assert.equal(o.C.n.programs, 0, "no shader is made while the office is shown"); }
});
test("speed: what stands still is laid down once; in a picture only what moves is made and sent", () => {
  const o = office({ many: 8, subs: 6 }), { g } = o; o.draw(200, 50); const F = o.V.get("furnish"); let made = 0; o.V.ctx.furnish = (...a) => { made++; return F(...a); }; let most = 0, lays = 0; const S = g.ROOM.send; g.ROOM.send = (...a) => { lays++; return S(...a); };
  Object.assign(o.C.n, { sent: 0 }); for (let i = 0; i < 60; i++) { o.draw(); most = Math.max(most, g.OFF.live.n); } const men = g.OFF.world.men.size, kb = o.C.n.sent / 60 / 1024;
  assert.ok(men >= 56, "everybody is there"); assert.equal(made, 0, "no room is furnished again"); assert.ok(lays / 60 < 4, `${lays / 60} pieces laid down a picture`); assert.ok(most / men < 5200, `${most / men} corners for each person`); assert.ok(kb / men < 50, `${kb / men} KB sent for each person`);
});
test("speed: a part of a room that says it looks the same does look the same", () => {
  const o = office({ many: 3, subs: 3 }), { g } = o, seen = new Map(); let same = 0, n = 0; const kinds = new Set();
  for (const [id, L] of Object.entries(g.OFIT.MOVE)) L.forEach((part, i) => { const [key, draw] = part; part[0] = (info, calm, f, now) => { const v = key(info, calm, f, now); if (v === null) return v; const m = g.shaper(); draw(m, f, info, now, calm); const d = m.d.slice(0, m.n * g.OV), at = [f.x, f.y, f.z, id, i, info.more].join(), was = seen.get(at); if (was && was.v === v) { assert.ok(was.d.length === d.length && was.d.every((x, j) => x === d[j] || Math.abs(x - d[j]) < 1e-3 || x !== x), `${id}, part ${i}: it changed and still says "${v}"`); same++; kinds.add(id); } seen.set(at, { v, d }); return v; }; });
  const tools = [["Read", { file_path: "/w/repo0/a.js" }], ["Grep", { pattern: "x" }], ["Bash", { command: "npm test" }], ["Edit", { file_path: "/w/repo0/b.js", old_string: "a", new_string: "b" }], ["Bash", { command: "git commit -m one" }], ["WebFetch", { url: "https://a.b/c" }], ["Read", { file_path: "/w/repo0/c.js" }]];
  for (let k = 0; k < 28; k++) { const id = "s" + k % 3, [tool_name, tool_input] = tools[k % tools.length], q = { tool_name, tool_input, tool_use_id: "c" + n++, ...(k % 2 ? { agent_id: id + "g" + k % 3 } : {}) }; o.say(id, "PreToolUse", q); o.draw(14, 90); o.say(id, "PostToolUse", { ...q, tool_response: {} }); if (k % 9 === 8) o.say(id, "Stop"); o.draw(6, 90); if (k === 12) stand(g, g.OFF.plan.suites[0], 0, .8); }
  assert.ok(same > 3000 && kinds.size >= 6, `${same} looks, ${[...kinds]}`);
});
test("speed: nothing that can be seen is ever taken for hidden, and most of a full building is hidden", () => {
  const { g } = office({ many: 1 }), P = g.officePlan([0, 1, 2, 3, 4, 5].map((n) => ({ id: "o" + n, wing: "w" + (n >> 1), k: n >> 1, n, desks: 3 + n, more: {} }))), all = g.officeWalls(P).filter((w) => w.y < 1 && !w.win && !w.part && !w.trim && w.lo <= 0 && w.hi >= g.OFFICE.high).map((w) => w.b); let R = 7, open = 0, shut = 0, boxes = 0; const rnd = () => (R = R * 48271 % 2147483647) / 2147483647;
  const cut = (a, b, [x0, z0, x1, z1]) => { let t0 = 0, t1 = 1; for (const [p, d, lo, hi] of [[a[0], b[0] - a[0], x0, x1], [a[1], b[1] - a[1], z0, z1]]) { if (Math.abs(d) < 1e-12) { if (p <= lo || p >= hi) return false; continue; } const u = (lo - p) / d, v = (hi - p) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); } return t1 > t0; };
  const rooms = P.suites.flatMap((q) => [q.open, ...q.rooms]); for (let i = 0; i < 60; i++) { const r = rooms[Math.floor(rnd() * rooms.length)], eye = r.f.at((rnd() - .5) * .8, .5 + rnd()), sight = g.officeSight(P, ...eye); if (all.some((b) => eye[0] > b[0] && eye[0] < b[2] && eye[1] > b[1] && eye[1] < b[3])) continue;
    for (const q of rooms) { const [x0, z0, x1, z1] = q.box, sees = sight.sees([x0, 0, z0], [x1, 0, z1]); boxes++; if (!sees) shut++; for (let k = 0; k < 6 && !sees; k++) { const p = [x0 + (x1 - x0) * rnd(), z0 + (z1 - z0) * rnd()]; if (!all.some((b) => cut(eye, p, b))) { open++; assert.fail(`${q.key} is seen from ${r.key} and called hidden`); } } } }
  assert.equal(open, 0); assert.ok(shut / boxes > .5, `${shut} of ${boxes} hidden`);
});
test("speed: a new office is made ready behind the picture, a few ms at a time, and takes its place whole", () => {
  const o = office({ many: 4 }), { g, M } = o; o.draw(100, 50); const was = g.OFF.plan; o.add("new", "/w/other"); M.cost = .4; let n = 0; while (g.OFF.plan === was && n < 4000) { const t = M.t; o.draw(); n++; assert.ok(g.OFF.plan === was ? !g.OFF.plan.by.has("new") : true); assert.ok(M.t - t < 700); } assert.ok(n > 3 && n < 4000, `after ${n} pictures`); assert.ok(g.OFF.plan.by.has("new")); M.cost = 0; o.draw(20); assert.ok([...g.OFF.world.men.values()].some((p) => p.sid === "new"), "and somebody comes to work in it");
});
test("speed: the pace holds on instead of jumping, and rests when nothing happens", () => {
  const { V } = office({ many: 1 }), pace = V.get("framePace"), pixels = V.get("pixelPace"), Q = { slow: false }, f = (cost, o = {}) => pace(Q, { rest: false, quiet: false, still: false, cost, ...o });
  assert.ok(f(3) <= 16); const slow = f(9.5); assert.ok(slow > 20); for (const c of [8.9, 9.1, 8, 7]) assert.equal(f(c), slow, "round the limit it stays"); assert.ok(f(5) <= 16); assert.equal(f(8.9), f(3)); assert.ok(f(3, { quiet: true }) >= 200); assert.ok(f(3, { still: true }) >= 30); assert.ok(f(3, { rest: true }) >= 500);
  const Z = { step: 0, mean: 0, how: 0, t: 0, back: 0 }; let steps = 0, at = 0; const run = (n, gap, cost) => { for (let i = 0; i < n; i++) { const s = pixels(Z, gap, cost, true); if (s !== at) { steps++; at = s; } } }; run(600, 16.7, 4); assert.equal(at, 0); run(200, 40, 5); assert.ok(at >= 1, "a slow card gets fewer pixels"); run(400, 40, 5); assert.equal(at, 2, "never fewer than the last step"); const k = steps; run(600, 24, 5); assert.equal(steps, k, "between the limits nothing changes"); run(3000, 16.7, 4); assert.ok(at < 2, "and they come back"); const Y = { step: 0, mean: 0, how: 0, t: 0, back: 0 }; for (let i = 0; i < 500; i++) pixels(Y, 40, 36, true); assert.equal(Y.step, 0, "when the code is what is slow, fewer pixels would not help");
});
test("speed: a browser that draws with software is known by its card's name, a real card never is", () => {
  const { V } = office({ many: 1 }), is = V.get("byHand"); for (const n of ["Google SwiftShader", "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)", "Microsoft Basic Render Driver"]) assert.ok(is(n), n); for (const n of ["NVIDIA GeForce RTX 3060", "Intel(R) UHD Graphics 630", "AMD Radeon Pro 5300M", "Apple GPU", "Apple M2", "", null]) assert.ok(!is(n), String(n));
});
test("speed: no sound is worked out in one go", () => {
  const { V, g } = office({ many: 1 }), bits = V.get("SOUND").bits; for (const name of g.SOUND.names) { const job = bits(name, 0, 24000); let n = 0, r; while (!(r = job.next()).done) n++; assert.ok(n >= Math.floor(r.value.length / 24000 * 1.8), `${name}: ${n} stops in ${(r.value.length / 24000).toFixed(1)} s`); }
});
test("speed: late events are fed again from a saved copy, in bites, and give what a full build gives", () => {
  const { V, M } = office({ many: 1, subs: 0 }), advance = V.get("advance"), mk = () => { const s = V.api.newSession("x"); s.root = "/w"; return s; }, ev = (i, back = 0) => ({ ts: 1.79e9 + i - back, event: { hook_event_name: i % 2 ? "PostToolUse" : "PreToolUse", session_id: "x", cwd: "/w", tool_name: "Read", tool_input: { file_path: "/w/f" + (i >> 1) % 40 }, tool_use_id: "t" + (i >> 1), tool_response: {} } }), a = mk(), b = mk();
  for (let i = 0; i < 3000; i++) a.events.push(ev(i)); advance(a); let most = 0, bites = 0; for (let k = 0; k < 10; k++) { a.events.push(ev(3000 + k * 2, 3), ev(3001 + k * 2, 3)); M.cost = 1; let S = null, n = 0; while (!S && n++ < 1000) { S = advance(a, M.t + 5); bites++; } M.cost = 0; most = Math.max(most, a.inc.since); }
  assert.ok(most <= 220, `${most} events fed again`); assert.ok(bites > 10, "stopped and went on"); b.events = a.events.slice(); const x = a.inc.b.view(), y = V.api.build(b); assert.equal(x.calls.length, y.calls.length); assert.equal(x.syn.size, y.syn.size); assert.equal(JSON.stringify([...x.syn].map(([k, s]) => [k, s.w, s.t]).sort()), JSON.stringify([...y.syn].map(([k, s]) => [k, s.w, s.t]).sort())); assert.equal(JSON.stringify([...x.syn.log].length <= 6 * 100 * 8), "true", "the log is cut");
});

// a page whose elements count what is written into them
function panels() {
  const els = {}, el = (id) => els[id] ||= (() => { const c = new Set(id === "v2" ? ["shut"] : []), e = { id, n: 0, style: { setProperty() {} }, dataset: id === "v2" ? { tab: "work" } : {}, hidden: false, textContent: "", value: "", children: { length: 0 }, scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 900, classList: { contains: (k) => c.has(k), add: (k) => c.add(k), remove: (k) => c.delete(k), toggle: (k, on = !c.has(k)) => { on ? c.add(k) : c.delete(k); return on; } }, setAttribute() {}, removeAttribute() {}, insertAdjacentHTML() { e.n++; }, addEventListener() {}, get innerHTML() { return e.html || ""; }, set innerHTML(v) { e.n++; e.html = v; } }; return e; })();
  const ids = ["v2", "v2rail", "heat", "tests", "alerts", "files", "prompts", "tokens", "winlimit", "costsplit", "latency", "report", "chatlist", "chatsec", "ticker", "goal"], o = office({ many: 2, subs: 2, byId: Object.fromEntries(ids.map((id) => [id, el(id)])) }), { V } = o;
  V.get('document.querySelectorAll = () => []; renderAgents = () => { __agents++; }; var __agents = 0; current = "s0"; state = sessions.get("s0").state'); const of = { work: ["heat", "tests", "alerts", "files"], cost: ["prompts", "tokens", "costsplit", "latency"], talk: ["chatlist", "ticker"], report: ["report"] }, count = () => Object.fromEntries(Object.entries(of).map(([k, l]) => { const n = l.reduce((a, id) => a + els[id].n, 0); for (const id of l) els[id].n = 0; return [k, n]; })); return { ...o, els, count, render: V.get("() => renderPanels()"), side: V.get("setSide"), tab: V.get("goTab"), agents: () => { const n = V.get("__agents"); V.get("__agents = 0"); return n; } };
}
test("speed: a panel is written only when it is seen, and opening one writes that one", () => {
  const p = panels(); p.count(); p.agents(); p.render(); assert.deepEqual(p.count(), { work: 0, cost: 0, talk: 0, report: 0 }, "shut: nothing"); assert.equal(p.agents(), 0);
  p.side(true); let n = p.count(); assert.ok(n.work > 0, "opened: its tab is there at once"); assert.equal(n.cost + n.talk + n.report, 0); assert.equal(p.agents(), 1); p.render(); p.render(); assert.deepEqual(p.count(), { work: 0, cost: 0, talk: 0, report: 0 }, "nothing new: nothing is written again");
  p.tab("cost"); n = p.count(); assert.ok(n.cost > 0 && !n.work && !n.talk && !n.report); p.tab("talk"); n = p.count(); assert.ok(n.talk > 0 && !n.work && !n.cost); p.tab("report"); n = p.count(); assert.ok(n.report > 0 && !n.work && !n.cost && !n.talk); p.side(false); p.render(); assert.deepEqual(p.count(), { work: 0, cost: 0, talk: 0, report: 0 });
});
test("speed: the row of a finished call is written once, one that runs or is unfolded always", () => {
  const { V } = office({ many: 1, subs: 0 }), row = V.get("callRow"), look = V.get("newLook"), S = V.get('sessions.get("s0").state'), x = { id: "1", ag: "main", tool: "Bash", what: "ls", start: 10, end: 12, keys: [] }, c = { S, s: V.get('sessions.get("s0")') }; const G = look(), q = { id: "c1", st: "ok", c: x };
  const a = row(c, q, 20, G, false); x.what = "not looked at"; assert.equal(row(c, q, 25, G, false), a); G.open.add("c1"); assert.notEqual(row(c, q, 25, G, false), a); G.open.clear(); assert.notEqual(row(c, { ...q, st: "bad" }, 25, G, false), a); const y = { ...x, end: null }; assert.notEqual(row(c, { id: "c2", st: "run", c: y }, 25, G, false), row(c, { id: "c2", st: "run", c: y }, 60, G, false));
});
test("speed: on a phone the building stands in what the panels' sheet leaves free", () => {
  const rect = (top, bottom) => ({ left: 0, right: 390, top, bottom, width: 390, height: bottom - top }), on = new Set(["shut"]), v2 = { style: {}, dataset: {}, classList: { contains: (k) => on.has(k), toggle() {}, add() {}, remove() {} }, setAttribute() {} }, side = { getBoundingClientRect: () => rect(236, 568) }, o = office({ many: 1, phone: true, byId: { v2, v2side: side } }); o.V.get("cv").getBoundingClientRect = () => rect(80, 568);
  o.draw(20, 50); const a = o.g.webBoxOf(); assert.ok(a.cy > 200); on.clear(); o.draw(60, 50); const b = o.g.webBoxOf(); assert.ok(b.cy + b.hh <= 156 && b.cy - b.hh >= 0, `from ${b.cy - b.hh} to ${b.cy + b.hh} of 156`); assert.ok(b.hh > 50); on.add("shut"); o.draw(60, 50); assert.equal(Math.round(o.g.webBoxOf().cy), Math.round(a.cy), "and comes back");
});
