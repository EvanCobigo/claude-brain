// The simulator (/#v=office&sim): the same run for the same seed, a person for every running agent, and no relay.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const D = load(), g = D.get("({ simEvents, SIMR, simStart, simStep, simStop, simCounts, officeWorld, officePlaces, officeSlots, officeState, officeDesks, officeMore, officePlan, officeStep, officeList, sessOf, sessions, delegation })");
let clock = 1_800_000_000; D.ctx.Date = class extends Date { constructor(...a) { super(...(a.length ? a : [clock * 1000])); } static now() { return clock * 1000; } };

test("sim: the same seed gives the same events", () => {
  for (const p of [5, 16, 60, 200]) assert.equal(JSON.stringify(g.simEvents(p, 7)), JSON.stringify(g.simEvents(p, 7)));
  assert.notEqual(JSON.stringify(g.simEvents(16, 7)), JSON.stringify(g.simEvents(16, 8)));
  const l = g.simEvents(200, 3), k = (e) => e.event.hook_event_name, starts = l.filter((e) => k(e) === "SubagentStart").length, failed = l.filter((e) => k(e) === "PostToolUseFailure").length;
  assert.equal(starts, 200); assert.ok(failed > 0 && failed < 30, String(failed)); assert.equal(k(l.at(-1)), "Stop"); assert.match(l[1].event.prompt, /ultracode/);
  let run = 0, most = 0; for (const e of l) { run += k(e) === "SubagentStart" ? 1 : k(e) === "SubagentStop" ? -1 : 0; most = Math.max(most, run); } assert.equal(most, 64); assert.equal(run, 0);
});

// plays a preset as the page does, the office with it
function play(preset, secs, speed = 1) {
  g.sessions.clear(); Object.assign(g.SIMR, { preset, speed, seed: 1, on: false, paused: false, id: null }); g.simStart();
  const W = g.officeWorld(), M = g.officePlaces(), most = new Map(), gone = new Map(), step = .1; let P = null, sig = "";
  for (let i = 0; i * step < secs; i++) {
    clock += step; g.simStep(); const s = g.sessions.get(g.SIMR.id); s.state = D.api.build(s); const t = clock;
    const list = g.officeList([...g.sessions.values()]); g.officeSlots(M, list);
    const offices = list.map((s) => { const d = g.officeState(s, t); return { d, ...M.at.get(s.id), desks: g.officeDesks(d.crew) }; });
    const plan = offices.map((o) => { let q = most.get(o.d.id); if (!q) most.set(o.d.id, q = { desks: 0, more: {} }); q.desks = Math.max(q.desks, o.desks.n); for (const [a, v] of Object.entries(g.officeMore(o.d.info, o.d.crew.length))) q.more[a] = Math.max(q.more[a] || 0, v); return { id: o.d.id, site: o.site, wing: o.wing, desks: q.desks, more: q.more }; });
    const now = JSON.stringify(plan); if (now !== sig) { sig = now; P = g.officePlan(plan); }
    g.officeStep(W, P, offices, t, 100 + i * step, step, false);
    const men = new Set([...W.men.values()].filter((p) => p.sid === g.SIMR.id && p.role === "sub").map((p) => p.id));
    for (const [id, a] of g.SIMR.agents) { if (a.how !== "running" || men.has(id)) { gone.delete(id); continue; } if (!gone.has(id)) gone.set(id, t); assert.ok(t - gone.get(id) < 20, `nobody for ${id} after ${(i * step).toFixed(0)} s`); }
  }
  return W;
}
for (const p of [16, 60]) test(`sim: in the ${p} preset every running agent has a person in the office`, () => {
  play(p, 25); assert.ok(g.simCounts().running >= 8, JSON.stringify(g.simCounts()));
});

test("sim: after Stop no agent is running", () => {
  play(60, 25); assert.ok(g.simCounts().running > 0); g.simStop();
  const s = g.sessions.get(g.SIMR.id), S = D.api.build(s); assert.equal(g.simCounts().running, 0); assert.equal(s.events.at(-1).event.hook_event_name, "Stop");
  assert.deepEqual([...g.delegation(S, clock).at.values()].filter((q) => !q.main && !q.over && q.state !== "queued").map((q) => q.id), []);
});

test("sim: simulation mode makes no relay requests and keeps nothing", async () => {
  const asked = [], kept = [], P = load();
  P.ctx.fetch = async (u) => { asked.push(u); return { ok: false }; }; P.ctx.localStorage.setItem = (k) => kept.push(k);
  P.get(`SIM = true; poll(); learnCeiling(); wake()`);
  await assert.rejects(P.get(`GET("/sessions")`)); await assert.rejects(P.get(`GET("/memory")`));
  P.get(`simStart(); simStop()`);
  assert.deepEqual(asked, []); assert.ok(!kept.includes("cbCeil") && !kept.includes("cbKey"), String(kept));
  // and opened by its address: no key, no gate, no request
  const el = () => new Proxy({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, clientWidth: 900, clientHeight: 600 }, { get: (o, k) => k in o ? o[k] : typeof k === "string" ? () => el() : undefined, set: (o, k, v) => { o[k] = v; return true; } });
  const document = { getElementById: el, createElement: el, querySelectorAll: () => [], body: el(), addEventListener() {} };
  const B = load({ hash: "#v=office&sim", more: { document, fetch: P.ctx.fetch, addEventListener() {} } });
  assert.equal(B.get("SIM && key === ''"), true); assert.deepEqual(asked, []);
});
