// The look of the office (OFFICE UI in the styles of viewer.html, "its form" in its script): it stays in the office, everything can be read, a computer is a terminal, and a terminal reaches every list the card has.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { load } from "./harness.mjs";

const HTML = fs.readFileSync(new URL("../src/viewer.html", import.meta.url), "utf8"), CSS = HTML.slice(HTML.indexOf("/* ==== OFFICE UI ===="), HTML.indexOf("/* ==== END OFFICE UI ===="));
const D = load(), g = D.get("({ OFF, sessions, LISTS, POP_FORM, USE_SOUND, popForm, popParts, TERM_KEYS, termKeys, termAt, termHtml, termKey, useHtml, listHtml, newLook, officeState, officeDesks, numOf })"), T0 = Date.now() / 1000 - 600;
const el = D.ctx.document.getElementById; D.ctx.document.getElementById = (id) => Object.assign(el(id), { querySelectorAll: () => [] });   // the popup's page is looked through for a button
let n = 0; const SECRET = "words nobody may read", ev = (ts, hook_event_name, more = {}) => ({ ts: T0 + ts, event: { hook_event_name, session_id: "s1", cwd: "/w/shop", ...more } });
const call = (ts, tool_name, tool_input, ag, resp = {}) => { const e = { tool_name, tool_input, tool_use_id: "u" + ++n, ...(ag ? { agent_id: ag, agent_type: "Explore" } : {}) }; return [ev(ts, "PreToolUse", e), ev(ts + .5, "PostToolUse", { ...e, tool_response: resp })]; };
const s = D.api.newSession("s1"); s.root = "/w/shop"; s.events = [ev(0, "SessionStart"), ev(1, "UserPromptSubmit", { prompt: "fix the <b>cart</b>" }), ...call(5, "Read", { file_path: "/w/shop/src/cart.js" }, null, { file: { content: SECRET } }), ...call(7, "Bash", { command: "npm test" }, null, { stdout: "Tests: 3 passed, 3 total" }), ...call(9, "Bash", { command: "npm test" }, null, { stdout: "Tests: 1 failed, 2 passed, 3 total" }), ev(20, "SubagentStart", { agent_id: "a1", agent_type: "Explore" }), ...call(22, "Read", { file_path: "/w/shop/src/tax.js" }, "a1")];
s.state = D.api.build(s); s.last = Date.now() / 1000 - 5; s.usd = 1.2; g.sessions.set("s1", s); const t = T0 + 60, S = s.state, d = Object.assign(g.officeState(s, t), { no: 1 }), desks = g.officeDesks(d.crew); g.OFF.offices = [{ d, desks }];
const at = desks.get("a1"); g.OFF.plan = { rooms: new Map([["den", { id: "desk", i: at }], ["boss", { id: "boss", i: 0 }]]), by: new Map(), houses: [] };
const pop = (first, ...further) => { const l = [first, ...further]; return { first, u: l[l.length - 1], back: l.slice(0, -1).map((u) => ({ u, G: g.newLook(), top: 0 })), G: g.newLook() }; }, boss = { kind: "screen", i: 0, sid: "s1", room: "boss" }, sub = { ...boss, room: "den" };

test("office ui: the look stays in the office, and the tokens of the page are not touched", () => {
  assert.ok(CSS.length > 2000); const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{/g, "").replace(/@keyframes \w+ \{ [^}]*\} \}/g, ""); let k = 0;
  const parts = (x) => { const out = []; let deep = 0, was = 0; for (let i = 0; i < x.length; i++) { if (x[i] === "(") deep++; else if (x[i] === ")") deep--; else if (x[i] === "," && !deep) { out.push(x.slice(was, i)); was = i + 1; } } return [...out, x.slice(was)]; };
  for (const m of rules.matchAll(/([^{}]+)\{[^{}]*\}/g)) for (const q of parts(m[1])) { k++; assert.match(q.trim(), /^:is\(#v2\.office #nodecard, #off(pop|body)\)|^#v2\.office|^#off(pop|bar|line|body|keys|close)|^\.gauge/, q); } assert.ok(k > 60); assert.ok(!/url\(|@import/.test(CSS), "nothing from the network"); assert.ok(!CSS.includes(":root"));
});
test("office ui: every ink can be read on its ground, and nothing is smaller than 11px", () => {
  const L = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; }, ratio = (a, b) => (Math.max(L(a), L(b)) + .05) / (Math.min(L(a), L(b)) + .05);
  for (const name of ["enamel", "paper", "phosphor"]) { const v = Object.fromEntries([...CSS.match(new RegExp(`/\\* ${name} \\*/([^}]*)\\}`))[1].matchAll(/--(\w+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]])); for (const ink of ["text", "hot", "mid", "dim", "red", "c", "t", "f", "y"]) for (const ground of ["bg", "panel", "raise"]) assert.ok(ratio(v[ink], v[ground]) >= 4.5, `${name}: ${ink} on ${ground} ${ratio(v[ink], v[ground]).toFixed(2)}`); assert.ok(ratio(v.hot, v.bg) >= 4.5, "a pressed button"); }
  for (const m of CSS.matchAll(/font-size:([\d.]+)px/g)) assert.ok(+m[1] >= 11); for (const m of HTML.matchAll(/style="[^"]*font-size:([\d.]+)px/g)) assert.ok(+m[1] >= 11, m[0]);
});
test("office ui: the one thing that blinks is slower than once a second, and still with reduced motion", () => {
  const l = [...CSS.matchAll(/animation:(\w+) ([\d.]+)s/g)]; assert.deepEqual(l.map((m) => m[1]), ["glassLight","trace","offcaret"]); assert.ok(+l[0][2] >= 4 && +l[2][2] >= 2); assert.match(HTML, /@media \(prefers-reduced-motion:reduce\) \{ \* \{ animation:none !important/);
});
test("office ui: each thing opens in its own form; a computer is a terminal and stays one", () => {
  for (const k of [...Object.keys(g.USE_SOUND), "pile"]) assert.ok(g.POP_FORM[k], k); const list = { ...boss, kind: "list", k: "files" }, book = { ...boss, kind: "book", i: 0 };
  assert.equal(g.popForm(pop(boss, list, book)), "term"); assert.equal(g.popForm(pop({ ...boss, kind: "till" }, list)), "roll", "a list keeps the form it was opened in"); assert.equal(g.popForm(pop({ ...boss, kind: "till" }, list, book)), "book"); for (const f of new Set(Object.values(g.POP_FORM))) if (f !== "slip") assert.ok(CSS.includes(`[data-form="${f}"]`), f);
});
test("office ui: a terminal has a key for every list of the card, with its true number", () => {
  const keys = g.TERM_KEYS.map((q) => q[1]).filter(Boolean); assert.deepEqual([...keys].sort(), Object.keys(g.LISTS).filter((k) => k !== "tool").sort(), "nothing the card can do is missing"); assert.equal(new Set(g.TERM_KEYS.map((q) => q[0])).size, g.TERM_KEYS.length);
  const h = g.termHtml(pop(boss), t); assert.match(h.keys, /data-key="tests"[^>]*><kbd>4<\/kbd><span>tests<\/span><i>2<\/i>/); assert.match(h.keys, /data-key="" aria-pressed="true" class="on"/); assert.match(h.keys, /data-esc="1"><kbd>Esc<\/kbd><span>off/); assert.match(h.line, /&gt; status/); assert.match(h.bar, /TERMINAL OF 1 CLAUDE/); assert.equal((h.keys.match(/<button/g) || []).length, g.TERM_KEYS.length + 1);
  const f = g.termHtml(pop(boss, { ...boss, kind: "list", k: "files" }), t); assert.match(f.keys, /data-key="files" aria-pressed="true"/); assert.match(f.line, /&gt; files/); assert.match(f.keys, /<span>back/);
  const deep = g.termHtml(pop(boss, { ...boss, kind: "list", k: "files" }, { ...boss, kind: "book", i: 0 }), t); assert.ok(!deep.keys.includes('aria-pressed="true"'), "further in no key is down"); assert.match(deep.line, /&gt; show cart\.js/);
});
test("office ui: a subagent's computer shows only what is that subagent's", () => {
  const h = g.termHtml(pop(sub), t); assert.match(h.bar, /TERMINAL OF AGENT 1/); assert.ok(!h.keys.includes('data-key="agents"')); assert.match(h.keys, /data-key="files"[^>]*><kbd>2<\/kbd><span>files<\/span><i>1</); assert.match(h.keys, /data-key="steps"[^>]*><kbd>0<\/kbd><span>steps<\/span><i>1</); const p = g.useHtml({ ...sub, kind: "list", k: "files", ag: "a1" }, t); assert.ok(p.includes("tax.js") && !p.includes("cart.js"));
});
test("office ui: number keys turn the pages, never further than one step from the first", () => {
  g.OFF.pop = pop(boss); assert.equal(g.termKey("2"), true); assert.equal(g.OFF.pop.u.k, "files"); assert.equal(g.OFF.pop.back.length, 1); g.termKey("4"); assert.equal(g.OFF.pop.u.k, "tests"); assert.equal(g.OFF.pop.back.length, 1); g.OFF.pop.back.push({ u: g.OFF.pop.u, G: g.newLook(), top: 0 }); g.OFF.pop.u = { ...boss, kind: "book", i: 0 }; g.termKey("1"); assert.equal(g.OFF.pop.u.kind, "screen"); assert.equal(g.OFF.pop.back.length, 0);
  assert.equal(g.termKey("x"), false); g.OFF.pop = pop({ ...boss, kind: "till" }); assert.equal(g.termKey("2"), false, "a register has no keys"); g.OFF.pop = null; assert.equal(g.termKey("2"), false);
});
test("office ui: words are made safe, and no content of a file stands there", () => {
  d.project = "<i>shop</i>"; const h = Object.values(g.termHtml(pop(boss), t)).join(""); assert.ok(!h.includes("<i>shop") && h.includes("&lt;i&gt;shop")); assert.ok(!h.includes(SECRET) && !h.includes("<b>cart")); d.project = "shop";
});
test("office ui: a test's lamp is green only when it passed", () => {
  const h = g.listHtml({ o: g.OFF.offices[0], d, s, S }, "tests", t, g.newLook()), l = g.popParts(h).filter((x) => x.startsWith('<div class="it')); assert.equal(l.length, 2); assert.match(l[0], /^<div class="it bad"/); assert.match(l[1], /^<div class="it ok"/);
});
test("terminal grid keeps the actions and page shortcuts without placing buttons above the legend",()=>{
  const {termRows,gridMove}=D.get("({termRows,gridMove})");
  for(const first of [boss,sub]) {
    const p=g.OFF.pop=pop(first);
    for(const [key,k] of g.termKeys(first===sub? "a1":null)){
      assert.ok(g.termKey(key)); assert.equal(p.u.k||"",k);
      const html=g.useHtml(p.u,t,p.G), rows=termRows(html,32);
      assert.ok(rows.every(r=>r.text.length<=30));
      for(const [,action] of html.matchAll(/<button[^>]*data-(\w+)=/g))
        assert.ok(rows.some(r=>r.act?.[action]!=null),action);
      const grid={rows,i:0,top:0,height:6};
      while(grid.i<rows.length-1) {
        const prev=grid.i; gridMove(grid,1);
        assert.ok(grid.i>prev && grid.i<grid.top+6);
        assert.ok(rows.slice(prev+1,grid.i).every(r=>!r.act));
      }
    }
  }
  g.OFF.pop=null;
});
test("PBR follows the saved preference and defaults off on iPhone",()=>{
  const pref=D.get("pbrDefault");
  assert.equal(pref(null,"Mozilla iPhone OS"),false);
  assert.equal(pref(null,"Linux x86_64"),true);
  assert.equal(pref("0","Linux"),false);
  assert.equal(pref("1","iPhone"),true);
});
test("phosphor terminal aligns short labels and uses one reverse-video selection",()=>{
  const rows=D.get("termRows")('<div><span>goal</span><span>example</span></div><div><span>tool</span><span>Read</span></div>',50);
  assert.equal(rows[0].text.indexOf("example"),rows[1].text.indexOf("Read"));
  assert.match(CSS,/\.selected \{ color:#002d1c; background:#31f891/);
});
