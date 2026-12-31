import { fileURLToPath } from "node:url";
// What does it cost to open a menu, a panel, a list, a screen or a card in the office?  node bench/ui.mjs [file.html ...] [--kind=busy] [--scene=inside] [--phone=1] [--port=8970]
// For each: the moment it opens, a second and a half while it stands open and events keep coming, scrolling to its end, and the moment it closes. Every number is the slowest single frame in ms: the page's code and the browser's layout (forced, so that it counts), nothing painted.
import { browser, open, relay, settle, T0 } from "./page.mjs"; import path from "node:path";
const arg = (k, d) => (process.argv.find((a) => a.startsWith("--" + k + "=")) || "=" + d).split("=")[1], files = process.argv.slice(2).filter((a) => !a.startsWith("--")), kind = arg("kind", "busy"), phone = arg("phone", "0") === "1";
if (!files.length) files.push(fileURLToPath(new URL("../src/viewer.html", import.meta.url))); const tabs = {};
for (const [no, file] of files.entries()) {
  const R = await relay(kind, +arg("port", 8970) + no, { v: path.resolve(file) }), b = await browser(); try {
    const p = await open(b, `${R.base}/v${kind === "busy" ? "?many" : ""}`, { phone }); await settle(p, arg("scene", "inside"), 60); let n = 0;
    await p.evaluate(() => { __b.mute = __b.live = true; const B = __b, page = document.documentElement; B.lay = (f) => { const t = B.real(); B.at = t; f(); page.getBoundingClientRect(); for (const id of ["v2rail", "nodecard", "offpop"]) $(id).scrollHeight; return B.real() - t; }; B.frames = (n) => { let w = 0; for (let i = 0; i < n; i++) w = Math.max(w, B.lay(() => B.step(1000 / 60))); return w; };
      const use = (k) => { const S = [...OFF.rooms.values()].flatMap((q) => q.uses || []).filter((u) => u.kind === k); return S.find((u) => u.sid === current) || S[0]; }, man = () => [...OFF.world.men.values()].find((m) => m.sid === current && m.sub) || [...OFF.world.men.values()].find((m) => m.sid === current);
      const card = (l) => () => { const m = man(); officeGo(m.sid, m.id); if (OFF.walk) OFF.focus = m.sid; OFF.who = l ? null : OFF.who; if (l && OFF.walk) officeWalk(false), officeGo(current); officeCardShow(); if (l) menuClick({ dataset: { list: l }, getBoundingClientRect: () => cv.getBoundingClientRect() }, false); }, shutCard = () => { OFF.who = null; officeCardShow(); }, pop = (k) => () => officeUse(use(k));
      B.ui = { "nothing open": [() => {}, null, () => {}], "session menu": [() => { const l = [...$("session").options].map((o) => o.value), v = l[(l.indexOf(current) + 1) % l.length]; pick(v, true); officeGo(v); }, null, () => {}],
        ...Object.fromEntries([["work", "work"], ["cost", "cost"], ["talk", "talk"], ["report", "report"]].map(([k, v]) => ["panel " + k, [() => { goTab(v); setSide(true); }, "v2rail", () => setSide(false)]])),
        "tabs of the panel": [() => { setSide(true); for (const k of ["cost", "talk", "work"]) goTab(k); }, "v2rail", () => setSide(false)],
        "someone's card": [card(null), "nodecard", shutCard], "list of steps": [card("steps"), "nodecard", shutCard], "list of files": [card("files"), "nodecard", shutCard], "list of commands": [card("cmds"), "nodecard", shutCard], "computer screen": [pop("screen"), "offbody", () => officeShut()], "register": [pop("till"), "offbody", () => officeShut()], "searches": [pop("printer"), "offbody", () => officeShut()], "drawer": [pop("drawer"), "offbody", () => officeShut()], "tests": [pop("tests"), "offbody", () => officeShut()], "book": [pop("book"), "offbody", () => officeShut()] }; });
    const news = async () => { const at = T0 + await p.evaluate(() => (performance.now() - 1000) / 1000), ev = []; for (let i = 0; i < 6; i++) ev.push(...R.next(n++, at - 1 + i / 6)); await R.post(ev); return p.evaluate(async () => { const O1 = renderPanels; await O.news(); return __b.lay(() => { refreshSessions() || O1(); }); }); };
    for (const name of await p.evaluate(() => Object.keys(__b.ui))) {
      const q = {}, run = (f, a) => p.evaluate(f, a); await run(() => __b.frames(4));
      try { q.open = await run((k) => { const a = __b.lay(__b.ui[k][0]); return Math.max(a, __b.frames(6)); }, name); q.stays = 0; q.events = 0; for (let i = 0; i < 3; i++) { q.events = Math.max(q.events, await news()); q.stays = Math.max(q.stays, await run(() => __b.frames(20))); }
        q.scroll = await run((k) => { const E = __b.ui[k][1] && $(__b.ui[k][1]); if (!E) return 0; let w = 0; for (let i = 0; i <= 10; i++) w = Math.max(w, __b.lay(() => { E.scrollTop = E.scrollHeight * i / 10; }), __b.frames(1)); return w; }, name); q.close = await run((k) => { const a = __b.lay(__b.ui[k][2]); return Math.max(a, __b.frames(6)); }, name); } catch (e) { q.error = e.message.split("\n")[0].slice(0, 90); }
      const T = tabs[name] ||= {}; for (const k of ["open", "stays", "events", "scroll", "close"]) T[k + (files.length > 1 ? " " + (no + 1) : "")] = q[k] == null ? "-" : +q[k].toFixed(1); if (q.error) T.error = q.error;
    }
    if (p.errors.length) console.log(p.errors.slice(0, 3));
  } finally { await b.close(); R.stop(); }
}
console.log(files.map((f, i) => `${i + 1}: ${path.basename(f)}`).join("  ")); console.table(tabs);
