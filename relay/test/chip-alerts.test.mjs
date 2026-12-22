// The chip view's alerts panel (slot `alerts` of relay/src/chip.html), run in a vm with a small DOM and a made-up relay and push manager.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

const src = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8").match(/<script>([\s\S]*)<\/script>/)[1];
const slot = src.slice(src.indexOf("// ---------- slot: alerts"), src.indexOf("// ---------- end of slot: alerts"));
const KEY = Buffer.alloc(65, 4).toString("base64url"), sleep = () => new Promise((ok) => setImmediate(ok)), rest = async () => { for (let i = 0; i < 30; i++) await sleep(); };
function el() { const on = {}; let html = "", input = null; return { on, removed: false, className: "", get innerHTML() { return html; }, set innerHTML(h) { html = h; this.draws = (this.draws || 0) + 1; input = /<input/.test(h) ? { value: "", tagName: "INPUT", closest: () => null, focus() {} } : null; }, querySelector: () => input, addEventListener: (k, f) => (on[k] = f), remove() { this.removed = true; } }; }
function page({ ua = "Mozilla Chrome", app = false, push = true, key = "k", perm = "default", ask = "granted", relay = {}, search = "", sub = null, live = true } = {}) {
  const P = { calls: [], log: [], shown: [], stored: {}, url: null, perm }, timers = [], json = (status, j) => ({ ok: status < 300, status, json: async () => j });
  const mk = (k) => ({ endpoint: "https://web.push.apple.com/a", options: { applicationServerKey: Buffer.from(k || KEY, "base64url") }, toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "p", auth: "a" } }; }, unsubscribe: async () => { P.log.push("unsubscribe"); P.sub = null; } }); P.sub = sub && mk(sub);
  const reg = { pushManager: { getSubscription: async () => P.sub, subscribe: async (o) => { P.log.push("subscribe"); assert.equal(o.userVisibleOnly, true); assert.equal(Buffer.from(o.applicationServerKey).toString("base64url"), KEY); return (P.sub = mk()); } } };
  P.nav = { userAgent: ua, standalone: app, platform: "", maxTouchPoints: 0, ...(push ? { serviceWorker: { register: async (u, o) => { P.log.push("register " + u + " " + o.scope); return reg; }, ready: Promise.resolve(reg) } } : {}) };
  const body = []; const ctx = vm.createContext({ console, URLSearchParams, Uint8Array, atob, Date, Promise, JSON, isSecureContext: true, navigator: P.nav, matchMedia: () => ({ matches: app }), ...(push ? { PushManager: 1, Notification: { get permission() { return P.perm; }, requestPermission: async () => { P.log.push("ask"); return (P.perm = ask); } } } : {}),
    location: { search, pathname: "/chip", reload: () => P.log.push("reload") }, history: { replaceState: (a, b, u) => (P.url = u) }, localStorage: { setItem: (k, v) => (P.stored[k] = v) }, setTimeout: (f) => timers.push(f),
    document: { activeElement: null, hidden: false, addEventListener() {}, createElement: () => el(), body: { append: (x) => body.push(x) } },
    fetch: async (u, o) => { P.calls.push([u, o.headers.Authorization, o.body ? JSON.parse(o.body) : null]); const a = u.slice(6), want = { wait: true, fails: true, limit: true, done: false }; if (o.headers.Authorization !== "Bearer k") return json(401, {}); const r = relay[a] || { key: [200, { key: KEY }], want: [200, { want: { ...want, ...(o.body ? JSON.parse(o.body).want : {}) } }], subscribe: [200, { want }], test: [200, { ok: true, status: 201 }], unsubscribe: [200, {}] }[a]; return json(...r); } });
  const pre = "let key = " + JSON.stringify(key) + ", MODS = [], live = " + live + ", pinned = false, cur = null, RP = null, sessions = new Map(), shown = []; const show = (id) => { cur = id; shown.push(id); }, esc = (s) => String(s).replace(/</g, '&lt;');";
  const api = vm.runInContext(pre + slot + ";({ MODS, sessions, shown, get pinned() { return pinned; } })", ctx); P.api = api; P.body = body; P.tick = () => { for (const f of timers.splice(0)) f(); };
  P.open = async () => { P.el = el(); api.MODS[0].panel.render(P.el); await rest(); api.MODS[0].panel.render(P.el); return P.el.innerHTML; };
  P.tap = async (what, k, e = P.el) => { const b = { dataset: { do: what, k }, closest: () => e }; e.on.click({ target: { closest: () => b } }); await rest(); return e.innerHTML; }; return P;
}

test("the states in plain words: not supported, Home Screen first, no key, wrong key, blocked, off, unreachable", async () => {
  assert.match(await page({ push: false }).open(), /Not supported here/); const home = await page({ push: false, ua: "iPhone" }).open(); assert.match(home, /Add to Home Screen first[\s\S]*Tap Share[\s\S]*read key there once/); assert.match(await page({ push: false, ua: "iPhone", app: true }).open(), /Not supported here/);
  assert.match(await page({ key: "" }).open(), /Read key needed[\s\S]*type="password"/); assert.match(await page({ key: "", app: true }).open(), /own storage/); assert.match(await page({ key: "", app: true, push: false }).open(), /own storage/, "an app that can't have alerts still needs its key"); assert.match(await page({ key: "bad" }).open(), /Wrong read key/); assert.match(await page({ perm: "denied" }).open(), /Blocked/);
  const p = page(); assert.match(await p.open(), /Alerts are off/); assert.deepEqual(p.log, ["register /chip-sw.js /chip"], "opening the panel asks for nothing"); assert.match(await page({ relay: { key: [500, {}] } }).open(), /could not be reached/);
});
test("a tap turns them on: permission first, then the subscription; switches, a test, and off", async () => {
  const p = page(); await p.open(); const h = await p.tap("on"); assert.deepEqual(p.log.slice(1), ["ask", "subscribe"]); assert.match(h, /Alerts are on/); assert.equal(h.match(/role="switch"/g).length, 4); assert.match(h, /aria-checked="false" data-do="flip" data-k="done"/);
  assert.deepEqual(p.calls.at(-1), ["/push/subscribe", "Bearer k", { endpoint: "https://web.push.apple.com/a", keys: { p256dh: "p", auth: "a" } }]);
  assert.match(await p.tap("flip", "done"), /aria-checked="true" data-do="flip" data-k="done"/); assert.deepEqual(p.calls.at(-1)[2].want, { done: true }); assert.match(await p.tap("test"), /Sent\./); assert.match(await p.tap("off"), /Alerts are off/); assert.equal(p.log.at(-1), "unsubscribe");
  const n = p.el.draws; p.api.MODS[0].panel.render(p.el); assert.equal(p.el.draws, n, "nothing is redrawn while nothing changes");
});
test("said no, closed the question, refused by the relay, a failed test", async () => {
  let p = page({ ask: "denied" }); await p.open(); assert.match(await p.tap("on"), /Blocked/); p = page({ ask: "default" }); await p.open(); assert.match(await p.tap("on"), /Alerts are off/); assert.ok(!p.log.includes("subscribe"));
  p = page({ relay: { subscribe: [400, { error: "not a known push service" }] } }); await p.open(); assert.match(await p.tap("on"), /doesn't know this browser/);
  p = page({ perm: "granted", sub: KEY, relay: { test: [200, { ok: false, status: 403, reason: "BadJwtToken" }] } }); assert.match(await p.open(), /Alerts are on/); assert.match(await p.tap("test"), /answered 403 \(BadJwtToken\)/);
});
test("a device the relay lost, or a relay set up anew: said so, and turned on again with a new subscription", async () => {
  for (const o of [{ relay: { want: [404, {}] }, sub: KEY }, { sub: Buffer.alloc(65, 5).toString("base64url") }]) { const p = page({ perm: "granted", ...o }); assert.match(await p.open(), /turn on again/); await p.tap("on"); assert.deepEqual(p.log.slice(-3), ["ask", "unsubscribe", "subscribe"]); assert.match(p.el.innerHTML, /Alerts are on/); }
});
test("an app without a key asks for it at its start, checks it before keeping it, and never shows or sends it elsewhere", async () => {
  const p = page({ key: "", app: true }); p.tick(); await rest(); const k = p.body[0]; assert.match(k.innerHTML, /Read key needed/); k.querySelector().value = "wrong"; await p.tap("key", "", k); assert.match(k.innerHTML, /not the read key/); assert.deepEqual(p.stored, {});
  k.querySelector().value = " k "; await p.tap("key", "", k); assert.deepEqual(p.stored, { cbKey: "k" }); assert.equal(p.log.at(-1), "reload"); assert.ok(!k.innerHTML.includes("wrong") && !p.calls.some((c) => c[0].includes("?") || c[2]));
  const q = page({ key: "" }); q.tick(); assert.equal(q.body.length, 0, "a browser just shows the demo");
});
test("a tapped alert opens its session once its events are here; the address is cleaned; a page already open goes there too", async () => {
  const p = page({ search: "?session=s-1&speed=2" }); p.tick(); assert.equal(p.url, "/chip?speed=2"); assert.deepEqual([...p.api.shown], []); p.api.sessions.set("s-1", {}); p.tick(); assert.deepEqual([...p.api.shown], ["s-1"]); assert.equal(p.api.pinned, true);
  p.api.sessions.set("s2", {}); p.nav.serviceWorker.onmessage({ data: { session: "s2" } }); p.nav.serviceWorker.onmessage({ data: { session: "<b>" } }); p.nav.serviceWorker.onmessage({ data: null }); assert.deepEqual([...p.api.shown], ["s-1", "s2"]);
});
