// Loads the viewer's script in a vm with a fake DOM, so its pure logic (relay/src/viewer.html, the CORE section and build()) can be tested.
import vm from "node:vm";
import fs from "node:fs";

function fake() {
  const t = { style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, hidden: false, dataset: {}, textContent: "", value: "", clientWidth: 900, clientHeight: 600 };
  return new Proxy(t, { get(o, k) { if (k in o) return o[k]; return typeof k === "string" ? (() => fake()) : undefined; }, set(o, k, v) { o[k] = v; return true; } });
}

// byId: elements that have to be more than a fake one: { id: element }
export function load({ phone = false, file = "../src/viewer.html", byId = {}, hash = "", more = {} } = {}) {
  const html = fs.readFileSync(new URL(file, import.meta.url), "utf8");
  const code = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const sandbox = {
    __CB_PHONE: phone, innerWidth: phone ? 390 : 1440, innerHeight: phone ? 664 : 900, TextEncoder, atob, console, Math, Date, BigInt,
    document: { getElementById: (id) => byId[id] || fake(), createElement: () => fake(), body: fake(), addEventListener() {} },
    window: { matchMedia: () => ({ matches: false }), devicePixelRatio: 1 },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash, pathname: "/", reload() {} }, history: { replaceState() {} },
    navigator: { userAgent: phone ? "iPhone" : "Desktop" },
    performance: { now: () => 0 }, requestAnimationFrame() {}, setTimeout() {}, setInterval() {}, fetch: async () => ({ ok: false }),
    ...more,
  };
  sandbox.window.window = sandbox.window;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx);
  const get = (expr) => vm.runInContext(expr, ctx);
  let api = null; try { api = get(`({ build, newSession, parseSeg, shSplit, flagsOf, fnNames, importsOf, isBuildCmd, buildOutputs, tcNames, testResults, commitOf, toolGroup, seedNode, stepNodes, nodePos, routeOf, SAT_GROUP, edgeGlow, isFileNode,
    timeline, reportOf, stallOf, latencyOf, costSplit, attentionOf, searchHits, summaryMd, replayFor, markQ, tickKind, idleBob, satGroup,
    get FILE_LOG_MAX() { return FILE_LOG_MAX; }, get STALL_SECS() { return STALL_SECS; }, get SLOW_SECS() { return SLOW_SECS; }, setCurT(v) { curT = v; },
    get TOOL_H() { return TOOL_H; }, get REPLY_RGB() { return REPLY_RGB; }, get USER() { return USER; }, get HOP_DELAY() { return HOP_DELAY; }, get HOP_TRAVEL() { return HOP_TRAVEL; }, get HOP() { return HOP; }, get TRAVEL() { return TRAVEL; }, get CAP_KIND() { return CAP_KIND; }, get TOOL_R() { return TOOL_R; }, get TOOL_SEP() { return TOOL_SEP; },
    get MAX_SATS() { return MAX_SATS; }, get IS_PHONE() { return IS_PHONE; }, get TOOL_Y() { return TOOL_Y; }, get FILE_Y() { return FILE_Y; } })`); } catch (e) { /* another version of the viewer (for comparing): no api */ }
  return { ctx, get, api };
}

// a session built from [ts, event] pairs
export function session(pairs, id = "s1") {
  const sess = get_(id); sess.events = pairs.map(([ts, event]) => ({ ts, event: { session_id: id, cwd: "/r", ...event } })); return sess;
}
let _new = null;
export function init(api) { _new = api.newSession; }
const get_ = (id) => _new(id);
