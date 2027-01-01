import assert from "node:assert/strict";
import { load } from "./harness.mjs";

// a graphics card that paints nothing and counts everything
function card() {
  const n = { draws: 0, sent: 0, made: 0, programs: 0, tex: 0 }, names = new Map(), multi = { multiDrawArraysWEBGL() { n.draws++; } };
  let target = null;
  const gl = new Proxy({}, { get(_, k) {
    if (typeof k !== "string") return undefined; if (/^[A-Z][A-Z0-9_]*$/.test(k)) { if (!names.has(k)) names.set(k, names.size + 1); return names.get(k); }
    if (/^draw(Arrays|Elements)/.test(k)) return () => { n.draws++; }; if (k === "getExtension") return (x) => x === "WEBGL_multi_draw" ? multi : null; if (k === "getParameter") return () => 4; if (k === "checkFramebufferStatus") return () => gl.FRAMEBUFFER_COMPLETE; if (k === "isContextLost") return () => false;
    if (k === "bindFramebuffer") return (at, f) => { if (at !== gl.READ_FRAMEBUFFER) target = f; };
    if (k === "blitFramebuffer") return () => { if (!target) n.present?.(); };
    if (k === "bufferSubData") return (t, at, d, from, long) => { n.sent += long ? long * (d.BYTES_PER_ELEMENT || 1) : d.byteLength; }; if (k === "bufferData") return (t, d) => { n.made++; n.sent += d.byteLength || 0; }; if (/^tex(Sub)?Image2D$/.test(k)) return () => { n.tex++; }; if (k === "linkProgram") return () => { n.programs++; }; if (k === "getInternalformatParameter") return () => [4]; if (/InfoLog$/.test(k)) return () => ""; return () => ({});
  } });
  return { n, el: { style: {}, hidden: true, width: 0, height: 0, getContext: (k) => k === "webgl2" ? gl : null, addEventListener() {} } };
}
// a page with `many` sessions, each with `subs` subagents at work, and a clock of its own
export function office({ many = 3, subs = 3, phone = false, byId = {} } = {}) {
  const C = card(), M = { t: 1000, wall: 1.79e9, cost: 0 }, V = load({ phone, byId: { room: C.el, ...byId } }), g = V.get("({ OFF, OFFICE, ROOM, OFIT, OV, sessions, drawOffice, officeWalk, officePlan, officeWalls, officeSight, officeReady, shaper, SOUND, whole, webBoxOf: () => webBox })");
  V.ctx.performance.now = () => M.t += M.cost; V.ctx.Date = class extends Date { constructor(...a) { super(...(a.length ? a : [M.wall * 1000])); } static now() { return M.wall * 1000; } }; V.ctx.pick = () => {}; V.get("console = { ...console, warn() {} }");
  const add = (id, root, count = subs) => { const s = V.api.newSession(id); s.root = root; s.n = 0; g.sessions.set(id, s); say(id, "SessionStart"); say(id, "UserPromptSubmit", { prompt: "fix the cart" }); for (let i = 0; i < count; i++) say(id, "SubagentStart", { agent_id: id + "g" + i, agent_type: "Explore" }); return s; };
  const say = (id, hook_event_name, more = {}, back = 0) => { const s = g.sessions.get(id); s.events.push({ ts: M.wall - 5 - back, event: { hook_event_name, session_id: id, cwd: s.root, ...more } }); s.state = V.get("advance")(s); s.last = s.state.last; };
  for (let i = 0; i < many; i++) add("s" + i, "/w/repo" + (i >> 1));
  const [W, H] = phone ? [390, 488] : [900, 600], draw = (n = 1, ms = 1000 / 60) => { for (let i = 0; i < n; i++) { M.t += ms; M.wall += ms / 1000; g.drawOffice(W, H, ms / 1000); } }; draw(60, 50); assert.ok(g.ROOM.ok, "the made-up card is used"); return { V, g, M, C, add, say, draw };
}
