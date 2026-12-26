// The memory view (the MEMORY block of viewer.html): its sums are those of the notes, and the notes' dollars are the viewer's own.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";
import { fresh, step } from "../src/memory.mjs";

process.env.TZ = "Europe/Berlin";
const V = load(), g = V.get("({ dayOf, dayAfter, memNote, memPick, memSum, memBars, memFiles, memDur, projOf, useUsd })"), at = (y, m, d, h = 12, mi = 0) => new Date(y, m - 1, d, h, mi).getTime() / 1000, near = (a, b, say) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${say ?? ""} ${a} ≠ ${b}`);
const noteOf = (evs, id = "s1") => { const N = fresh(id); for (const e of evs) step(N, e.ts, JSON.stringify({ ts: e.ts, event: { ...e.event, session_id: id } })); return JSON.parse(JSON.stringify(N.b)); };
const made = (id, root, ts, files, o = {}) => g.memNote({ ...fresh(id).b, root, first: ts - 60, last: ts, asked: [[ts - 60, o.goal || "work"]], files: Object.fromEntries(files.map((f) => [f, [1, 2, 1]])), use: [[Math.floor(ts / 3600), "claude-opus-4-6", 1e6, 0, 0, 0, 0]], ...o });

test("memory view: a note costs what the viewer says the session costs", () => {
  for (const seed of [3, 4, 5]) { const evs = genSession(seed, 800), s = V.api.newSession("s1"); s.events = evs.map((e) => ({ ...e })); const S = V.api.build(s), R = V.api.reportOf(S, S.last), n = g.memNote(noteOf(evs)); near(n.usd, R.usd, "dollars"); near(n.tokens, R.tokens); assert.equal(n.plus, R.plus); assert.equal(n.minus, R.minus); near([...n.days.values()].reduce((a, b) => a + b, 0), R.usd); }
});
test("memory view: days are calendar days, also when the clocks change", () => {
  const a = g.dayOf(at(2026, 3, 28, 23, 30)), b = g.dayAfter(a, 1), c = g.dayAfter(a, 2); assert.equal(b, g.dayOf(at(2026, 3, 29, 23, 30))); assert.equal(c, g.dayOf(at(2026, 3, 30, 0, 30))); assert.equal(c - b, 23 * 3600);
  const list = [28, 29, 30].map((d) => made("s" + d, "/r", at(2026, 3, d), [])), today = g.dayOf(at(2026, 3, 30)); for (const most of [100, 5]) { const first = g.dayAfter(today, -29), { step, bars } = g.memBars(list, first, today, most); assert.equal(step, most === 5 ? 7 : 1); if (step === 1) assert.equal(bars.length, 30); assert.equal(bars.reduce((x, y) => x + y.sessions, 0), 3); near(bars.reduce((x, y) => x + y.usd, 0), list.reduce((x, y) => x + y.usd, 0)); for (let i = 1; i < bars.length; i++) assert.equal(bars[i].from, bars[i - 1].to); assert.ok(bars[0].from <= first && bars.at(-1).to > today); }
});
test("memory view: search, project, file and days leave the right sessions, and the sums follow", () => {
  const list = [made("a", "/home/x/shop", at(2026, 5, 3), ["src/cart.js", "a.md"], { goal: "Fix the cart", commits: [[1, "abc1234", "cart fixed"]] }), made("b", "C:\\work\\shop\\", at(2026, 5, 2), ["src/cart.js"], { goal: "Speed", prs: [["o/r", 7, "Faster list", "merged"]] }), made("c", "/r/notes", at(2026, 4, 1), ["a.md"])], ids = (o) => g.memPick(list, o).map((n) => n.id).join("");
  assert.equal(g.projOf(list[1]), "shop"); assert.equal(ids({ project: "shop" }), "ab", "the same project on two machines"); assert.equal(ids({ q: "CART fix" }), "a"); assert.equal(ids({ q: "faster" }), "b"); assert.equal(ids({ q: "src/cart" }), "ab"); assert.equal(ids({ q: "nothing" }), "");
  assert.equal(ids({ from: g.dayOf(at(2026, 5, 2)), to: g.dayOf(at(2026, 5, 3)) }), "b"); assert.equal(ids({ file: "shop\na.md" }), "a"); assert.equal(ids(), "abc");
  const s = g.memSum(list); assert.deepEqual([s.sessions, s.commits, s.prs, s.files, s.tokens], [3, 1, 1, 3, 3e6]); near(g.memSum(list, g.dayOf(at(2026, 5, 3))).usd, list[0].usd);
  const f = g.memFiles(list); assert.equal(f.length, 1); assert.deepEqual([f[0].path, f[0].sessions, f[0].plus], ["src/cart.js", 2, 4]);
});
test("memory view: durations", () => assert.deepEqual([5, 61, 3599, 3600, 7260].map(g.memDur), ["5 s", "1 min", "59 min", "1 h 0 min", "2 h 1 min"]));
test("memory view: whatever a note holds is written as text, never as markup", () => {
  const v = load(), html = {}, get = v.ctx.document.getElementById; v.ctx.document.getElementById = (id) => { const el = get(id); return new Proxy(el, { set(o, k, h) { if (k === "innerHTML") html[id] = h; o[k] = h; return true; }, get: (o, k) => k === "querySelectorAll" ? () => [] : o[k] }); }; const x = '<img src=x onerror=alert(1)>"\'', n = { ...fresh(x).b, root: "/r/" + x.replace(/\//g, ""), last: Date.now() / 1000, asked: [[1, x]], branch: x, model: "claude-" + x, files: { [x]: [1, 1, 1] }, commits: [[1, x, x]], prs: [[x, 1, x, "open"], ["o/r", 2, x, "open"]], tools: { [x]: 1 }, use: [] };
  v.ctx.__n = [n, { ...n, session: "b" }]; v.get(`MEM.on = true; MEM.notes = __n.map(memNote); MEM.keep = 1e9; MEM.open = "b"; renderMemory()`); const all = Object.values(html).join(""); assert.ok(html.melist.includes("&lt;img")); assert.ok(!/<img/i.test(all)); assert.ok(html.mefiles.includes("&lt;img")); assert.ok(html.melist.includes('href="https://github.com/o/r/pull/2"')); assert.equal((all.match(/href=/g) || []).length, 1, "a link only to a repository with a proper name");
});
