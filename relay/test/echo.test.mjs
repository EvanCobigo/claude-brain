// The echoes (the ECHOES block of viewer.html): after a use, a similar way close by lights up faintly. It runs on real fibres only and is no call.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { genSession } from "./gen.mjs";
import { rng } from "./gen.mjs";

const D = load(), g = D.get("({ ECHO, echoKind, echoTips, echoWay, echoPick, stepEchoes })"), T = 1.7e9, e = (a, b, ts, n = 1) => ({ a, b, n, ts });
const at = { "f:a/1.js": [0, 0], "f:a/2.js": [.1, 0], "f:b/9.js": [5, 5], "d:a": [0, .1], "d:b": [5, 5.1], "sh:npm": [.05, .05], "sh:git": [.1, .1] }, where = (id) => at[id] || (id[0] === "@" ? [0, -1] : null);

test("echo: a way of the same kind, near what was used, that was really used itself", () => {
  const syn = [e("@c", "d:a", T + 9), e("d:a", "f:a/1.js", T + 9), e("d:a", "f:a/2.js", T + 1), e("@c", "d:b", T), e("d:b", "f:b/9.js", T), e("@c", "sh:git", T - 5)];
  for (let i = 0; i < 40; i++) { const r = rng(i + 1), q = g.echoPick(syn, new Set(), where, .4, () => r() * .999); assert.ok(q); assert.equal(q.ids.join(), "@c,d:a,f:a/2.js"); assert.equal(q.of, "f:a/1.js"); }
  assert.equal(g.echoPick(syn.filter((x) => x.b !== "f:a/2.js"), new Set(), where, .4, () => .5), null, "nothing similar near: nothing lights"); assert.equal(g.echoPick([], new Set(), where, .4, () => .5), null);
  assert.equal(g.echoPick([...syn.filter((x) => x.b !== "f:a/2.js"), e("d:a", "f:a/2.js", T, 0)], new Set(), where, .4, () => .5), null, "a file nobody used has no way of its own");
});
test("echo: in made-up sessions every step is a fibre that is there, and both ends are of one kind", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const s = D.api.newSession("e" + seed); s.root = "/r"; s.events = genSession(seed, 300, { files: 30, t0: T }).map(({ ts, event }) => ({ ts, event: { cwd: "/r", ...event, session_id: s.id } })); s.state = D.api.build(s); D.ctx.__S = s.state; D.get(`look = "web", deep = false`); D.get(`drawAny(__S, { x: 0, y: 0, w: 1080, h: 800 }, { compact: false, lit: 1, t: ${s.state.last + 30}, spin: 0 })`);
    const N = D.get("netState(__S, false)"), you = D.get("webIndex(__S)").you, has = new Set(N.syn.map((x) => x.a + "\n" + x.b)); let k = 0; const r = rng(seed), spot = (id) => id[0] === "@" ? [0, 0] : [Number(id.length % 7) / 20, 0];
    for (let i = 0; i < 60; i++) { const q = g.echoPick(N.syn, you, spot, .9, () => r() * .999); if (!q) continue; k++; for (let j = 1; j < q.ids.length; j++) assert.ok(has.has(q.ids[j - 1] + "\n" + q.ids[j]) || has.has(q.ids[j] + "\n" + q.ids[j - 1]), q.ids.join(" > ")); const end = q.ids[0][0] === "@" ? q.ids[q.ids.length - 1] : q.ids[0]; assert.equal(g.echoKind(end, you), g.echoKind(q.of, you)); assert.notEqual(end, q.of); }
    assert.ok(k > 0, "seed " + seed);
  }
});
test("echo: they keep coming at rest, more slowly than just after a use, and never pile up", () => {
  const run = (last) => { const E = {}; let made = 0, most = 0; for (let t = T; t < T + 300; t += .05) { const l = g.stepEchoes(E, t, last(t), () => (made++, { ids: ["@c", "d:a", "f:a/2.js"], of: "f:a/1.js" })); most = Math.max(most, l.length); } return { made, most }; }, busy = run((t) => t), rest = run(() => T - 1e5); assert.ok(busy.made > rest.made * 1.5, `${busy.made} ${rest.made}`); assert.ok(rest.made > 40, "at rest it still lives"); assert.ok(busy.most <= 8 && rest.most <= 4, `${busy.most} ${rest.most}`);
  const E = {}; g.stepEchoes(E, T, T, () => null); assert.equal(g.stepEchoes(E, T + 5000, T, () => null).length, 0, "after a jump of the clock it starts afresh");
});
test("echo: a card and reduced motion have none, and a session's state is not touched", () => {
  for (const [opt, calm, want] of [["{ compact: false", false, true], ["{ compact: true", false, false], ["{ compact: false", true, false]]) {
    const V = load(), s = V.api.newSession("c"); s.root = "/r"; s.events = genSession(3, 200, { files: 20, t0: T }).map(({ ts, event }) => ({ ts, event: { cwd: "/r", ...event, session_id: "c" } })); s.state = V.api.build(s); V.ctx.__S = s.state; V.get(`look = "web", deep = false`); if (calm) V.get(`Object.defineProperty(calmMotion, "matches", { value: true, configurable: true, writable: true })`);
    const was = JSON.stringify([s.state.calls.length, s.state.layers.sets[1].nodes.map((x) => [x.key, x.count, x.hist])]); let on = false; for (let i = 0; i < 200; i++) { V.get(`drawAny(__S, { x: 0, y: 0, w: 1080, h: 800 }, ${opt}, lit: 1, t: ${s.state.last + 5 + i * .1}, spin: 0 })`); on ||= !!V.get("netState(__S, " + /true/.test(opt) + ").echo?.list?.length"); } assert.equal(on, want, opt + calm); assert.equal(JSON.stringify([s.state.calls.length, s.state.layers.sets[1].nodes.map((x) => [x.key, x.count, x.hist])]), was);
  }
});
