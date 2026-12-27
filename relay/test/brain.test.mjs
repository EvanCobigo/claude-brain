// The brain: its shape, where cells stand, which way axons take, and that nothing of its surface is ever painted over a connection (relay/src/viewer.html, BRAIN PICTURE).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { init, load, session } from "./harness.mjs";

const D = load(), P = load({ phone: true }); init(D.api);
const get = (V, e) => V.get(e), plain = (x) => JSON.parse(JSON.stringify(x)), pre = (ts, tool_name, tool_input, tool_use_id) => [ts, { hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id }];
const day = (n, folders = 9) => { const e = []; for (let i = 0; i < n; i++) { const t = 100 + i * .5; e.push(pre(t, "Read", { file_path: `/r/src/m${i % folders}/f${i}.rs` }, "r" + i), pre(t + .1, "Bash", { command: ["cargo build", "git log", "rg foo", "cargo test", "curl https://a.io/x"][i % 5] }, "b" + i), pre(t + .2, "Edit", { file_path: `/r/lib/g${i % 23}.rs`, old_string: "a", new_string: "b" }, "e" + i), pre(t + .3, "Skill", { skill: "s" + i % 6 }, "s" + i)); } return e; };
// truly inside the mesh: a line from the point crosses the surface an odd number of times (the coarse table of depths is too rough in the thin stem)
const within = (V, [x, y, z]) => { const M = V.get("shapeOf()"), v = M.v, t = M.t; for (const [o, n] of Object.values(M.parts)) { let c = 0; for (let i = o; i < o + n; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, d = t[i + 2] * 3, x1 = v[a] - x, y1 = v[a + 1] - y, x2 = v[b] - x, y2 = v[b + 1] - y, x3 = v[d] - x, y3 = v[d + 1] - y, u = x2 * y3 - x3 * y2, w = x3 * y1 - x1 * y3, q = x1 * y2 - x2 * y1; if ((u > 0) !== (w > 0) || (w > 0) !== (q > 0)) continue; const m = u + w + q; if (m && (v[a + 2] * u + v[b + 2] * w + v[d + 2] * q) / m > z) c++; } if (c % 2) return true; } return false; };
const draw = (V, S, t = 400) => { V.ctx.__S = S; V.get(`look = "brain"`); V.get(`stepAny(__S, ${t}); drawAny(__S, { x: 0, y: 0, w: 1000, h: 700 }, { lit: 1, t: ${t}, spin: 0 })`); return S.phys.net; };
const deep = (V, p) => { V.ctx.__p = p; return V.get("CELLS.deep(__p)"); };

test("the shape: a whole brain from few bytes, and a point is known to be inside or outside", () => {
  const M = get(D, "shapeOf()"); assert.ok(M.v.length / 3 > 15000 && M.t.length / 3 > 30000); for (const v of M.v) assert.ok(Math.abs(v) < 1.2); for (const i of M.t) assert.ok(i * 3 < M.v.length); for (const s of M.s) assert.ok(s >= 0 && s <= 1);
  assert.ok(deep(D, [0, 0, 0]) > .2); assert.ok(deep(D, [1.09, .8, .7]) < 0); assert.ok(M.lines.length > 5);
});
test("every cell stands inside the brain, on a desktop and on a phone, and every connection stays inside", () => {
  for (const V of [D, P]) { const S = V.api.build(session(day(300), "in")), N = draw(V, S); assert.ok(N.at.size > 300); for (const [k, q] of N.at) if (!k.startsWith("@z")) assert.ok(deep(V, [q.tx, q.ty, q.tz]) > .02 || within(V, [q.tx + 1e-5, q.ty + 1e-5, q.tz]), `${k} ${[q.tx, q.ty, q.tz]}`);
    V.ctx.__N = N; const out = V.get(`(() => { const B = brainCells(webIndex(__S), __N, 1), bad = []; for (const e of __N.syn) { const x = brainAxon(B, e.a, e.b, 1); if (!x) { bad.push("none " + e.a + e.b); continue; } for (const v of x.trace) if (CELLS.deep(v) < .005) bad.push([e.a + ">" + e.b, v]); const d = CELLS.len(CELLS.sub(x.p[5], x.b.at)); if (d < x.b.R || d > x.b.R * 3 + .02) bad.push("gap " + d); } return bad; })()`); assert.deepEqual(plain(out).filter((q) => typeof q === "string" || !within(V, q[1])), []); }
});
test("what stands stays: more files and tools never move a cell or an axon that is there", () => {
  const e = day(60), sess = session(e, "stay"), S = D.api.build(sess), N = draw(D, S), at = () => new Map([...N.at].map(([k, q]) => [k, [q.tx, q.ty, q.tz].join()])), paths = () => { D.ctx.__N = N; D.ctx.__S = S; return new Map(D.get(`(() => { const B = brainCells(webIndex(__S), __N, 1); return __N.syn.map((e) => [e.a + ">" + e.b, brainAxon(B, e.a, e.b, 1).p.flat().map((v) => v.toFixed(5)).join()]); })()`)); };
  const a = at(), p = paths(); for (const [ts, ev] of [pre(300, "Read", { file_path: "/r/src/m0/new.rs" }, "n1"), pre(301, "Bash", { command: "make all" }, "n2"), pre(302, "Read", { file_path: "/r/other/x.rs" }, "n3")]) sess.events.push({ ts, event: { session_id: "stay", cwd: "/r", ...ev } });
  const S2 = D.api.build(sess); S2.phys = S.phys; draw(D, S2); const b = at(); assert.ok(b.size > a.size); for (const [k, v] of a) assert.equal(b.get(k), v, k); D.ctx.__S = S2; const q = paths(); for (const [k, v] of p) assert.equal(q.get(k), v, k);
});
test("the files of a folder stand by it, and no two cells in one place", () => {
  const S = D.api.build(session(day(400, 5), "near")), N = draw(D, S), pts = [...N.at].filter(([k]) => k[0] !== "@").map(([k, q]) => [k, q.tx, q.ty, q.tz]); let same = 0; for (let i = 0; i < pts.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(pts[i][1] - pts[j][1], pts[i][2] - pts[j][2], pts[i][3] - pts[j][3]) < .003) same++; assert.equal(same, 0);
});
test("a cell keeps its own branches, thinner at every fork; an axon ends in more bulbs the more it is used", () => {
  const T = D.get("CELLS.tree('f:a.rs', 'file', 3)"); assert.equal(D.get("CELLS.tree('f:a.rs', 'file', 3)"), T); assert.notDeepEqual(plain(T.tips), plain(D.get("CELLS.tree('f:b.rs', 'file', 3)").tips)); for (let i = 0; i < T.data.length; i += 20) assert.ok(T.data[i + 7] <= T.data[i + 3] + 1e-6, "never thicker further out"); for (const p of T.tips) assert.ok(Math.hypot(...p) < 1.8); for (const v of T.data) assert.ok(Number.isFinite(v));
  const S = D.api.build(session([pre(100, "Read", { file_path: "/r/a/one.rs" }, "1"), ...Array.from({ length: 9 }, (_, i) => pre(101 + i, "Read", { file_path: "/r/b/two.rs" }, "b" + i))], "use")), N = draw(D, S, 120); D.ctx.__N = N; const [one, two] = D.get(`(() => { const B = brainCells(webIndex(__S), __N, 1), f = (n) => __N.syn.find((e) => e.b.endsWith(n)); return ["one.rs", "two.rs"].map((n) => { const e = f(n), x = brainAxon(B, e.a, e.b, 1); return [x.twigs.length, x.r]; }); })()`); assert.ok(two[0] > one[0] && two[1] > one[1]);
});
test("the engraving is cut in small steps, so the page never stands still for it", () => {
  const r = P.get(`(() => { const g = engrave(shapeOf(), .0125); let n = 0, q; do { q = g.next(); n++; } while (!q.done); return [n, q.value.lines, q.value.pt.length, q.value.points]; })()`); assert.ok(r[0] > 40, r[0] + " steps"); assert.ok(r[1] > 2000); assert.equal(r[2], r[3] * 8);
});
test("connections come first: the surface is painted before the cells, the cells before the connections, and only its far side", () => {
  const html = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), i = html.indexOf("function paint()"), code = html.slice(i, html.indexOf("function end()", i)), order = ["use(P.wall)", "use(P.line)", "use(P.rim)", "use(P.cell)", "use(P.body)", "use(P.axon)", "use(P.light)"].map((k) => { assert.equal(code.split(k).length, 2, k + " once"); return code.indexOf(k); });
  assert.deepEqual(order, order.slice().sort((a, b) => a - b)); assert.match(code, /depthFunc\(gl\.GREATER\)/); assert.match(code, /cullFace\(gl\.FRONT\)/); assert.match(html, /smoothstep\(\.75,1\.25,K\.w\)\)/, "a connection at work lies in front of the idle ones"); assert.match(html, /Copyright \(C\) 1993-2009 Louis Collins/);
});
test("without WebGL the brain is drawn flat, with the same cells to tap", () => {
  const S = D.api.build(session(day(40), "flat")); draw(D, S); assert.equal(D.get("PIC.ok"), false); assert.equal(D.get("PIC.hidden"), true); const hits = new Set(D.get("nodeHits").map((h) => h[3] ? h[3].key : "@" + h[5])); for (const n of S.layers.sets[1].nodes) assert.ok(hits.has(n.key), n.key); assert.ok(hits.has("@main"));
});
test("opened early or late, before or after a look at another view: the same brain", () => {
  const e = day(150), t = 400, where = (N) => new Map([...N.at].filter(([k]) => !k.startsWith("@z")).map(([k, q]) => [k, [q.tx, q.ty, q.tz]])), all = where(draw(D, D.api.build(session(e, "once")), t)), sess = session([], "bits"); let N, S;
  for (let i = 0; i < 12; i++) { sess.events.push(...session(e.slice(e.length * i / 12, e.length * (i + 1) / 12), "bits").events); const p = S && S.phys; S = D.api.build(sess); if (p) S.phys = p; N = draw(D, S, 100 + 25 * i); } const bits = where(N); assert.equal(bits.size, all.size);
  let far = 0; for (const [k, v] of all) { const w = bits.get(k); assert.ok(w, k); if (Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) > .03) far++; } assert.ok(far < all.size * .1, `${far} of ${all.size} stand elsewhere`);
});
test("a crowd only takes a cell's finest branches, one cell after another", () => {
  const [a, b, n] = D.get(`(() => { const f = (T) => T.segs.map((s) => s.d.map((v) => v.toFixed(6)).join()), ids = Array.from({ length: 200 }, (_, i) => "f:x" + i + ".rs"), rich = (m) => ids.map((k) => CELLS.richOf(k, "file", m)); let most = 0; for (let m = 30; m < 400; m++) { const p = rich(m), q = rich(m + 1); most = Math.max(most, p.filter((v, i) => v !== q[i]).length); } return [f(CELLS.tree("f:a.rs", "file", 4)), f(CELLS.tree("f:a.rs", "file", 3)), most]; })()`);
  assert.ok(b.length < a.length); for (const s of b) assert.ok(a.includes(s)); assert.ok(n < 14, `${n} of 200 at once`);
});
test("what has gone takes its connections along", () => {
  const S = D.api.build(session([pre(100, "Read", { file_path: "/r/a/one.rs" }, "1"), pre(101, "Read", { file_path: "/r/a/two.rs" }, "2"), pre(103, "Bash", { command: "rm a/two.rs" }, "3")], "gone")); let N = draw(D, S, 102); assert.ok(N.syn.some((e) => e.b.endsWith("two.rs"))); for (let i = 0; i < 90; i++) N = draw(D, S, 103 + i / 9); assert.equal(N.at.get("f:a/two.rs")?.ta ?? 0, 0);
});
