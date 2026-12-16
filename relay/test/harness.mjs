// Loads the viewer's script in a vm with a fake DOM, so its pure logic (relay/src/viewer.html, the CORE section and build()) can be tested.
import vm from "node:vm";
import fs from "node:fs";

function fake() {
  const t = { style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, hidden: false, dataset: {}, textContent: "", value: "", clientWidth: 900, clientHeight: 600 };
  return new Proxy(t, { get(o, k) { if (k in o) return o[k]; return typeof k === "string" ? (() => fake()) : undefined; }, set(o, k, v) { o[k] = v; return true; } });
}

export function load({ phone = false } = {}) {
  const html = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8");
  const code = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const sandbox = {
    __CB_PHONE: phone, TextEncoder, console, Math, Date, BigInt,
    document: { getElementById: () => fake(), createElement: () => fake(), body: fake(), addEventListener() {} },
    window: { matchMedia: () => ({ matches: false }), devicePixelRatio: 1 },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash: "", pathname: "/", reload() {} }, history: { replaceState() {} },
    navigator: { userAgent: phone ? "iPhone" : "Desktop" },
    performance: { now: () => 0 }, requestAnimationFrame() {}, setTimeout() {}, setInterval() {}, fetch: async () => ({ ok: false }),
  };
  sandbox.window.window = sandbox.window;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx);
  const get = (expr) => vm.runInContext(expr, ctx);
  return { ctx, get, api: get(`({ build, newSession, visOf, hopSchedule, hopSecs, hopLeg, shSplit, shTokens, parseSeg, flagsOf, pkgsOf, serversOf, fnNames, tcNames, testResults, commitOf, placeIn, stepGravity, newLayers,
    bandOf, groupOf, kindOf, satKey, capFor, toolGroup, buildGrid, gridNearest, lineVis, get VIS_GHOST() { return VIS_GHOST; }, get TOOL_R() { return TOOL_R; }, get MIN_SEP_TOOL() { return MIN_SEP_TOOL; }, get HOP_DELAY() { return HOP_DELAY; }, get HOP_TRAVEL() { return HOP_TRAVEL; }, get VIS_SECS() { return VIS_SECS; }, get VIS_FADE() { return VIS_FADE; }, get SCAR_SECS() { return SCAR_SECS; },
    get MIN_SEP() { return MIN_SEP; }, get MAX_SATS() { return MAX_SATS; }, get LAYER_Y() { return LAYER_Y; }, get IS_PHONE() { return IS_PHONE; } })`) };
}

// a session built from [ts, event] pairs
export function session(pairs, id = "s1") {
  const sess = get_(id); sess.events = pairs.map(([ts, event]) => ({ ts, event: { session_id: id, cwd: "/r", ...event } })); return sess;
}
let _new = null;
export function init(api) { _new = api.newSession; }
const get_ = (id) => _new(id);
