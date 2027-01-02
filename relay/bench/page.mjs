import { fileURLToPath } from "node:url";
// Opens the viewer in the test browser on made-up sessions, on a clock of its own that is moved by hand, so that two versions of the page can be compared picture by picture.
import { spawn } from "node:child_process"; import { createRequire } from "node:module"; import { execSync } from "node:child_process"; import { data } from "./data.mjs";
const req = createRequire(import.meta.url), playwright = () => { try { return req("playwright"); } catch { return req(execSync("npm root -g").toString().trim() + "/playwright"); } };
export const T0 = 1.79e9;
export async function relay(kind, port, views = {}) {
  const p = spawn(process.execPath, [fileURLToPath(new URL("../dev-relay.mjs", import.meta.url)), port, ...Object.entries(views).map(([k, v]) => k + "=" + v)], { stdio: ["ignore", "pipe", "ignore"] }), base = "http://127.0.0.1:" + port; await new Promise((ok) => p.stdout.once("data", ok));
  const post = (rows) => fetch(base + "/event", { method: "POST", headers: { Authorization: "Bearer x", "Content-Type": "application/json" }, body: JSON.stringify(rows) }), D = data(kind, T0); for (let i = 0; i < D.rows.length; i += 4000) await post(D.rows.slice(i, i + 4000)); return { base, post, next: D.next, rows: D.rows.length, stop: () => p.kill() };
}
export const browser = () => playwright().chromium.launch({ args: ["--enable-precise-memory-info", "--js-flags=--expose-gc", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] });
// what runs in the page before its own script: the clock, the frames, and counters round what is asked of the graphics card
const inside = ({ T0, hand }) => {
  const real = performance.now.bind(performance); let v = 1000, q = [], rnd = 7; const B = window.__b = { real, draws: 0, tris: 0, sent: 0, made: 0, tex: 0, ids: 0, mute: false, live: false, at: 0 };   // live: the page's clock goes on while its code runs, as a real one does
 
  if (hand) { performance.now = () => B.live ? v + real() - B.at : v; const D = Date; Date.now = () => Math.round(T0 * 1000 + v - 1000); window.Date = new Proxy(D, { construct: (t, a) => a.length ? new t(...a) : new t(D.now()) }); window.requestAnimationFrame = (f) => (q.push(f), ++B.ids); Math.random = () => (rnd = (rnd * 48271) % 2147483647) / 2147483647; }
  const G = WebGL2RenderingContext.prototype, wrap = (k, f) => { const o = G[k]; G[k] = function (...a) { f(a, this); if (B.mute && k.startsWith("draw")) return; return o.apply(this, a); }; };   // mute: nothing is painted, only counted
  wrap("drawArrays", (a) => { B.draws++; B.tris += a[2] / 3; }); wrap("drawElements", (a) => { B.draws++; B.tris += a[1] / 3; }); if (G.drawArraysInstanced) wrap("drawArraysInstanced", (a) => { B.draws++; B.tris += a[2] / 3 * a[3]; }); const multi = G.getExtension; G.getExtension = function (k) { const x = multi.call(this, k); if (x && x.multiDrawArraysWEBGL && !x.__b) { x.__b = 1; const o = x.multiDrawArraysWEBGL.bind(x); x.multiDrawArraysWEBGL = (m, s, so, c, co, n) => { B.draws++; for (let i = 0; i < n; i++) B.tris += c[co + i] / 3; if (!B.mute) o(m, s, so, c, co, n); }; } return x; };
  wrap("bufferSubData", (a) => { B.sent += !a[2] ? 0 : a[4] ? a[4] * (a[2].BYTES_PER_ELEMENT || 1) : a[2].byteLength; }); wrap("bufferData", (a) => { B.made++; B.sent += a[1].byteLength || 0; }); wrap("texSubImage2D", () => { B.tex++; }); wrap("texImage2D", () => { B.tex++; });
  B.step = (dt = 1000 / 60) => { v += dt; const l = q; q = []; const a = B.at = real(); for (const f of l) f(v); const d = real() - a; B.at = real(); return d; };
  B.gpu = () => { const g = ROOM.canvas.getContext("webgl2"); if (!g) return 0; const a = real(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); return real() - a; };
  // frames one after the other: how long the code took, how long the card, and what was asked of it
  B.run = (n, dt, sync = true, each = null) => { const cpu = [], gpu = []; if (sync) B.gpu(); const s = { ...B }; for (let i = 0; i < n; i++) { if (each) each(i); cpu.push(B.step(dt)); gpu.push(sync ? B.gpu() : 0); } const st = (l) => { const o = l.slice().sort((a, b) => a - b); return { avg: l.reduce((a, x) => a + x, 0) / l.length, p95: o[Math.floor(o.length * .95)], worst: o.at(-1), med: o[o.length >> 1] }; }; return { cpu: st(cpu), gpu: st(gpu), draws: (B.draws - s.draws) / n, tris: (B.tris - s.tris) / n, sentKB: (B.sent - s.sent) / n / 1024, tex: (B.tex - s.tex) / n, buffers: (B.made - s.made) / n, l: cpu }; };
};
export async function open(b, url, { phone = false, W = phone ? 390 : 1440, H = phone ? 664 : 900, scale = 1, hand = true, look = "office", side = "0" } = {}) {
  const c = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, ...(phone ? { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" } : {}) }), p = await c.newPage(); p.errors = []; p.on("pageerror", (e) => p.errors.push(e.message)); await p.addInitScript(inside, { T0, hand }); await p.addInitScript(([l, s]) => { localStorage.setItem("cbKey", "x"); localStorage.setItem("cbLook", l); localStorage.setItem("cbSide", s); localStorage.setItem("cbSound", "0"); }, [look, side]); await p.goto(url);
  await p.waitForFunction((n) => typeof sessions !== "undefined" && sessions.size >= n && [...sessions.values()].every((s) => s.events && s.events.length && !s.note), url.includes("many") ? 12 : 1, { timeout: 30000, polling: 100 }); return p;
}
export const SCENES = {   // where one stands: run in the page
  above: () => { officeWalk(false); OFF.focus = null; }, office: () => { officeWalk(false); OFF.focus = OFF.plan.suites[0].id; }, hall: () => { OFF.focus = null; officeWalk(true); const S = OFF.plan.suites[0], [x, z] = S.F.at(0, -1); Object.assign(OFF.walk, { x, z, yaw: Math.PI / 2 * (S.F.x > 0 ? 1 : -1) }); }, inside: () => { OFF.focus = null; officeWalk(true); const S = OFF.plan.suites[0], [x, z] = S.F.at(0, .8); Object.assign(OFF.walk, { x, z, yaw: S.th }); },
  window: () => {
    OFF.focus = null;
    officeWalk(true);
    const L = OFF.plan.loop, edge = L.sides[1], f = loopFrame(L, edge.start + edge.length / 2, true);
    const [x,z] = f.at(0,-2.75);
    Object.assign(OFF.walk, { x, z, yaw: f.th, pitch: 0 });
  },
  library: () => { OFF.focus = null; officeWalk(true); const r = OFF.plan.rooms.get(OFF.plan.suites[0].id + "|library"), [x, , z] = r.f([0, 0, 1]), [u, , w] = r.f([0, 0, 2]); Object.assign(OFF.walk, { x, z, yaw: Math.atan2(u - x, w - z), pitch: 0 }); } };
// a picture of the page as it is now (the page's own frames stand still, so the browser is asked for it directly)
export async function shot(p) { p.cdp ||= await p.context().newCDPSession(p); return (await p.cdp.send("Page.captureScreenshot", { format: "png" })).data; }
// Every version draws all its points here: the clock of the bench is not that of a real card, and a page that saves points would look faster (and softer) than it is
export async function settle(p, scene, n = 40, dt = 50) { await p.evaluate(() => { if (typeof PIX !== "undefined") { pixelPace = () => 0; PIX.step = 0; } const m = __b.mute; __b.mute = true; for (let i = 0; i < 30 || i < 200 && !(OFF.plan && OFF.plan.suites.length); i++) __b.step(50); __b.mute = m; }); await p.evaluate(`(${SCENES[scene]})()`); await p.evaluate(([n, dt]) => { __b.mute = true; for (let i = 0; i < n; i++) __b.step(dt); __b.mute = false; __b.step(dt); }, [n, dt]); }
