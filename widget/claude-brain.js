// Variables used by Scriptable.
// icon-color: teal; icon-glyph: brain;
//
// claude-brain on the iPhone's Home and Lock Screen, run by the free Scriptable app. Setup is in README.md, "iPhone widget".
// It reads the relay with your read key, which is kept in the iPhone's Keychain: never write it into this file.
// It only reads. It keeps numbers, folder names and session ids on the phone, never the words of a prompt or a reply.

const KEYS = { url: "claude-brain.url", key: "claude-brain.key" };
const PRICES = [["fable-5-2",8,40,.2],["mythos-5-2",8,40,.2],["fable-5",10,50,1],["mythos-5",10,50,1],["opus-5-5",4,20,.2],["opus-5",5,25,.5],
  ["opus-4-8",5,25,.5],["opus-4-7",5,25,.5],["opus-4-6",5,25,.5],["opus-4-5",5,25,.5],["opus-4",15,75,1.5],["sonnet-5-5",2,10,.1],
  ["sonnet-5",2,10,.2],["sonnet",3,15,.3],["haiku-5-5",.1,.5,.01],["haiku-4-5",1,5,.1],["haiku",.8,4,.08]];   // same table as viewer.html, $ per 1M tokens: input, output, cache read
const PAGE = 150;             // events in one request: a widget has little memory
const WIDGET_SECS = 10;       // a widget that takes too long is stopped by iOS; the next run goes on where this one ended
const PERM_WAIT = 20;         // a permission request with no answer for this long waits for you (as in relay/src/alerts.mjs)
const QUIET = 30 * 60;        // a turn without events for this long: its machine has probably gone
const DAY = 86400;

// ---------- the numbers of each session, from the relay's events
const newCache = (url) => ({ v: 1, url, next: 0, caught: false, at: 0, sessions: {} });
const newSession = () => ({ root: "", first: 0, last: 0, tokens: 0, cost: 0, ctx: 0, peak: 0, model: "", seen: [], on: 0, off: 0, how: "", ended: 0, notes: false, limit: 0, waits: {}, subs: {} });
const price = (model) => { const m = String(model).toLowerCase(), p = PRICES.find((p) => m.includes(p[0])); return p ? p.slice(1) : [4, 20, .2]; };

function step(cache, { ts, event: e }) {
  if (!e || typeof e !== "object") return;
  const id = String(e.session_id || "default").slice(0, 100), s = cache.sessions[id] = cache.sessions[id] || newSession();
  const k = e.hook_event_name, ag = e.agent_id || "main", main = ag === "main", tool = e.tool_name || "?", call = ag + "|" + tool;
  s.first = s.first || ts; s.last = Math.max(s.last, ts); if (!s.root && e.cwd) s.root = String(e.cwd);
  const answered = (which) => { for (const w in s.waits) if (ts >= s.waits[w].t && which(w)) delete s.waits[w]; };
  if (k === "Usage") {
    if (e.message_id) { if (s.seen.includes(e.message_id)) return; s.seen.push(e.message_id); if (s.seen.length > 300) s.seen.shift(); }
    if (e.model === "<synthetic>") return;
    const [pi, po, pr] = price(e.model), w5 = e.cache_write_5m || 0, w1 = e.cache_write_1h || 0, rd = e.cache_read || 0, input = e.input || 0, output = e.output || 0;
    s.cost += (input * pi + output * po + w5 * pi * 1.25 + w1 * pi * 2 + rd * pr) / 1e6; s.tokens += input + output + w5 + w1 + rd;
    if (main) { s.ctx = input + w5 + w1 + rd; s.peak = Math.max(s.peak, s.ctx); if (e.model) s.model = e.model; }
    if (s.limit && ts > s.limit + 1) s.limit = 0;   // Claude answers again
  } else if (k === "UserPromptSubmit") {
    if (main) { s.on = Math.max(s.on, ts); answered((w) => w.startsWith("main|") || w === "?"); }
  } else if (k === "PreToolUse") {
    if (main) s.on = Math.max(s.on, ts);
    answered((w) => w === "?" || (w.startsWith(ag + "|") && ts > s.waits[w].t + 2));   // the agent went on
    if (tool === "AskUserQuestion") s.waits[call] = { t: ts, sure: true };
  } else if (k === "PermissionRequest") {
    if (!s.waits[call]) s.waits[call] = { t: ts, sure: tool === "AskUserQuestion" };
  } else if (k === "Notification") {
    const nt = e.notification_type || "", perm = nt === "permission_prompt" || (!nt && /permission/i.test(e.message || ""));
    if (!perm && !/^(elicitation_dialog|elicitation_url_dialog|agent_needs_input)$/.test(nt)) return;
    if (perm) s.notes = true;
    const open = Object.values(s.waits); if (open.length) for (const w of open) w.sure = true; else s.waits["?"] = { t: ts, sure: true };
  } else if (k === "PostToolUse" || k === "PostToolUseFailure" || k === "PermissionDenied") {
    answered((w) => w === call || w === "?");
  } else if (k === "SubagentStart") { if (!main) s.subs[ag] = ts;
  } else if (k === "SubagentStop") { delete s.subs[ag]; answered((w) => w.startsWith(ag + "|"));
  } else if (main && (k === "Stop" || k === "StopFailure" || k === "Interrupt" || k === "SessionEnd")) {
    if (ts >= s.off) { s.off = ts; s.how = k; }
    if (k === "SessionEnd") { s.ended = Math.max(s.ended, ts); s.subs = {}; }
    answered((w) => k === "SessionEnd" || w.startsWith("main|") || w === "?");
    if (k === "StopFailure" && e.error === "rate_limit") s.limit = ts;
  } else if (k === "Limit") s.limit = ts;
}

// what a session does now; `rank` puts the one that needs you first
function stateOf(s, now) {
  const wait = Object.values(s.waits).filter((w) => w.sure || (!s.notes && now - w.t > PERM_WAIT)).sort((a, b) => a.t - b.t)[0];
  if (s.ended && s.ended >= s.on) return { id: "ended", text: "Ended", rank: 0, since: s.ended };
  if (now - s.last > DAY) return { id: "quiet", text: "Quiet", rank: 0, since: s.last };
  if (wait) return { id: "waiting", text: "Needs you", rank: 3, since: wait.t };
  if (s.limit) return { id: "limit", text: "Limit hit", rank: 2, since: s.limit };
  if (s.on > s.off) return now - s.last > QUIET ? { id: "quiet", text: "Quiet", rank: 0, since: s.last } : { id: "working", text: "Working", rank: 2, since: s.on };
  if (s.how === "StopFailure") return { id: "failed", text: "Stopped", rank: 1, since: s.off };
  return s.off ? { id: "done", text: s.how === "Interrupt" ? "Interrupted" : "Finished", rank: 1, since: s.off } : { id: "quiet", text: "Quiet", rank: 0, since: s.last };
}
const windowOf = (s) => (/\[1m\]$/i.test(s.model) || s.peak > 200000 ? 1e6 : 200000);
function listOf(cache, now) {
  return Object.entries(cache.sessions).map(([id, s]) => {
    const full = s.root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "session"; const name = full.length > 24 ? full.slice(0, 23) + "…" : full;
    return { id, name, tokens: s.tokens, cost: s.cost, ctx: s.ctx ? Math.min(1, s.ctx / windowOf(s)) : null, model: s.model, agents: Object.keys(s.subs).length, last: s.last, state: stateOf(s, now) };
  }).sort((a, b) => b.state.rank - a.state.rank || b.last - a.last);
}
function prune(cache, now) { // the relay keeps 7 days too
  for (const [id, s] of Object.entries(cache.sessions)) { if (now - s.last > 7 * DAY) delete cache.sessions[id]; else if (now - s.last > DAY) s.seen = s.seen.slice(-20); }
}

// ---------- the relay
const files = FileManager.local(), cachePath = files.joinPath(files.libraryDirectory(), "claude-brain-widget.json");
function loadCache(url) {
  try { const c = JSON.parse(files.readString(cachePath)); if (c.v === 1 && c.url === url) return c; } catch (err) { /* none yet */ }
  return newCache(url);
}
const saveCache = (cache) => files.writeString(cachePath, JSON.stringify(cache));

// Reads what is new since the last run. The place reached and the numbers are saved together after each page, so a run that is cut off loses nothing.
async function sync(cache, key, secs, onPage) {
  const end = Date.now() + secs * 1000;
  do {
    const r = new Request(`${cache.url}/events?since=${cache.next}&limit=${PAGE}`);
    r.headers = { Authorization: "Bearer " + key }; r.timeoutInterval = 8;
    r.onRedirect = () => null;   // the key goes to the relay only
    const text = await r.loadString(), status = r.response.statusCode;
    if (status === 401) return "Key refused";
    if (status !== 200) return "Relay error " + status;
    const page = JSON.parse(text);
    for (const row of page.events) step(cache, row);
    cache.next = page.next; cache.caught = !page.more; cache.at = Date.now() / 1000;
    prune(cache, cache.at); saveCache(cache);
    if (onPage) onPage(page);
  } while (!cache.caught && Date.now() < end);
  return "";
}

// ---------- words and colours
const COL = { bg: "#0b0f14", ink: "#eef3f7", dim: "#94a1ad", track: "#26303a", working: "#33d6a6", waiting: "#6f9dff", limit: "#ff9d4d", failed: "#ff7a6b", done: "#94a1ad", quiet: "#94a1ad", ended: "#94a1ad" };
const ICON = { working: "play.circle.fill", waiting: "hand.raised.fill", limit: "exclamationmark.triangle.fill", failed: "xmark.circle.fill", done: "checkmark.circle.fill", quiet: "moon.fill", ended: "stop.circle.fill" };
const short = (n) => (n >= 999.5e6 ? (n / 1e9).toFixed(1) + "B" : n >= 999500 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(Math.round(n)));
const money = (n) => "$" + (n >= 100 ? Math.round(n) : n.toFixed(2));
const percent = (x) => (x === null ? "—" : Math.round(x * 100) + "%");
const modelName = (m) => { const p = String(m).toLowerCase().match(/(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d)(?!\d))?/); return p ? p[1][0].toUpperCase() + p[1].slice(1) + " " + p[2] + (p[3] ? "." + p[3] : "") : ""; };
const agentsText = (n) => (n ? `${n} agent${n === 1 ? "" : "s"}` : "");

// ---------- drawing
const color = (name) => new Color(COL[name]);
function words(box, text, size, { col = "ink", bold = false, scale = .7 } = {}) {
  const t = box.addText(text); t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size); t.textColor = color(col); t.lineLimit = 1; t.minimumScaleFactor = scale; return t;
}
function row(box, gap = 5) { const r = box.addStack(); r.centerAlignContent(); r.spacing = gap; return r; }
function icon(box, state, size, tint = COL[state]) {
  const i = box.addImage(SFSymbol.named(ICON[state]).image); i.imageSize = new Size(size, size); if (tint) i.tintColor = new Color(tint); return i;
}
function when(box, ts, size, live) { const d = box.addDate(new Date(ts * 1000)); if (live) d.applyRelativeStyle(); else d.applyTimeStyle(); d.font = Font.systemFont(size); d.textColor = color("dim"); d.lineLimit = 1; d.minimumScaleFactor = .7; return d; }
function bar(box, share, w) { // a picture as wide as its place: iPhones differ in the size of a widget
  const h = 6, d = new DrawContext(); d.size = new Size(w, h); d.opaque = false; d.respectScreenScale = true;
  const part = (len, col) => { const p = new Path(); p.addRoundedRect(new Rect(0, 0, len, h), h / 2, h / 2); d.addPath(p); d.setFillColor(new Color(col)); d.fillPath(); };
  part(w, COL.track); if (share) part(Math.max(h, w * share), share >= .8 ? COL.limit : COL.working);
  box.addImage(d.getImage());
}
const chipUrl = (url, id) => `${url}/chip${id ? "?session=" + encodeURIComponent(id) : ""}`;

function message(title, text) {
  const w = new ListWidget(); w.backgroundColor = color("bg"); words(w, title, 17, { bold: true }); w.addSpacer(4);
  const t = words(w, text, 13, { col: "dim" }); t.lineLimit = 4; return w;
}
function head(w, s, size) {
  const r = row(w); icon(r, s.state.id, size); words(r, s.state.text, size, { bold: true, col: s.state.id === "done" || s.state.id === "quiet" || s.state.id === "ended" ? "ink" : s.state.id }); return r;
}
function contextLine(w, s, width) {
  const r = row(w); words(r, "Context", 13, { col: "dim" }); r.addSpacer(); words(r, percent(s.ctx), 13, { bold: true }); w.addSpacer(4); bar(w, s.ctx, width);
}
function foot(w, s, note, at) { // how long you have been waited for, else when the numbers were read: iOS may refresh late
  const r = row(w, 4); if (note) words(r, note, 12, { col: "limit" });
  else if (s.state.id === "waiting") { words(r, "Waiting", 12, { col: "dim" }); when(r, s.state.since, 12, true); }
  else { words(r, "As of", 12, { col: "dim" }); when(r, at, 12, false); }
  return r;
}
function small(s, note, at) {
  const w = new ListWidget(); head(w, s, 17); w.addSpacer(2); words(w, s.name, 13, { col: "dim" });
  w.addSpacer(); contextLine(w, s, 126); w.addSpacer(8);
  const r = row(w); words(r, money(s.cost), 15, { bold: true }); r.addSpacer(); words(r, short(s.tokens), 13, { col: "dim" });
  w.addSpacer(4); foot(w, s, note, at); return w;
}
function wide(list, note, url, family, at) {
  const w = new ListWidget(), gap = (n) => (family === "large" ? w.addSpacer(n) : w.addSpacer()), s = list[0], top = row(w), left = top.addStack(); left.layoutVertically(); head(left, s, 20); left.addSpacer(2); words(left, s.name, 13, { col: "dim" });
  top.addSpacer(); const right = top.addStack(); right.layoutVertically();
  const r1 = right.addStack(); r1.addSpacer(); words(r1, money(s.cost), 20, { bold: true }); right.addSpacer(2);
  const r2 = right.addStack(); r2.addSpacer(); words(r2, short(s.tokens) + " tokens", 13, { col: "dim" });
  gap(14); contextLine(w, s, 300); gap(10);
  const f = foot(w, s, note, at); f.addSpacer(); words(f, [agentsText(s.agents), modelName(s.model)].filter(Boolean).join(" · "), 12, { col: "dim" });
  if (family !== "large") return w;
  w.addSpacer(16); words(w, "Other sessions", 13, { bold: true }); const rest = list.slice(1, 5);
  if (!rest.length) { w.addSpacer(6); words(w, "None in the last 7 days", 13, { col: "dim" }); }
  for (const o of rest) {
    w.addSpacer(9); const r = row(w, 8); r.url = chipUrl(url, o.id); icon(r, o.state.id, 15);
    const names = r.addStack(); names.layoutVertically(); words(names, o.name, 14); words(names, `${o.state.text} · context ${percent(o.ctx)}`, 12, { col: "dim" });
    r.addSpacer(); words(r, money(o.cost), 14);
  }
  w.addSpacer(); return w;
}
function lock(s, note, family) { // iOS gives these its own colours
  const w = new ListWidget(), text = (t, size, bold) => { const x = w.addText(t); x.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size); x.lineLimit = 1; x.minimumScaleFactor = .7; return x; };
  if (family === "accessoryInline") text(`Claude: ${note || s.state.text}`, 14);
  else if (family === "accessoryCircular") { w.addAccessoryWidgetBackground = true; const r = w.addStack(); r.addSpacer(); icon(r, s.state.id, 18, "#ffffff"); r.addSpacer(); text(percent(s.ctx), 13, true).centerAlignText(); }
  else { text(`Claude: ${s.state.text}`, 15, true); text(s.name, 14); text(note || `${percent(s.ctx)} context · ${money(s.cost)}`, 13); }
  return w;
}
function build(cache, problem, family, now) {
  const list = listOf(cache, now), s = list[0], home = !String(family).startsWith("accessory");
  const note = problem || (cache.caught ? "" : "Catching up");
  let w;
  if (!s) w = home ? message(note || "No sessions", problem ? "Open Scriptable and run this script." : note ? "Open Scriptable once to finish faster." : "Start Claude Code and it shows up here.") : (() => { const x = new ListWidget(); x.addText(note || "Claude: no sessions"); return x; })();
  else w = !home ? lock(s, note, family) : family === "small" ? small(s, note, cache.at) : wide(list, note, cache.url, family === "medium" ? "medium" : "large", cache.at);
  if (home) { w.backgroundColor = color("bg"); w.setPadding(16, 16, 14, 16); }
  w.url = problem === "Key refused" ? URLScheme.forRunningScript() : chipUrl(cache.url, s && s.id);
  w.refreshAfterDate = new Date((now + (s && s.state.rank >= 2 ? 5 : 15) * 60) * 1000);   // the earliest time: iOS decides
  return w;
}

// ---------- in the app: setup, and a look at each size
function parseRelay(text) { // the address, or the whole link with #key=
  let s = String(text).trim(); if (/^[\w-]+(\.[\w-]+)+(:\d+)?([\/?#]|$)/.test(s)) s = "https://" + s;   // typed without https://
  const m = s.match(/^(https:\/\/[^\s\/?#@]+)(?:[\/?][^#]*)?(?:#(?:(?:.*&)?key=([^&\s]+).*)?)?$/i); if (!m) return null;
  let key = m[2] || ""; try { key = decodeURIComponent(key); } catch (err) { /* as it is */ } return { url: m[1].toLowerCase(), key };
}
const read = (k) => (Keychain.contains(k) ? Keychain.get(k) : "");
async function setup() {
  const a = new Alert(); a.title = "claude-brain"; a.message = "Your relay's address and read key. Both stay in this iPhone's Keychain.";
  a.addTextField("https://claude-brain-relay….workers.dev", read(KEYS.url)); a.addSecureTextField("Read key", ""); a.addAction("Save"); a.addCancelAction("Cancel");
  if ((await a.presentAlert()) !== 0) return false;
  const got = parseRelay(a.textFieldValue(0)), key = a.textFieldValue(1).trim() || (got && got.key) || (got && got.url === read(KEYS.url) ? read(KEYS.key) : "");   // a saved key is never sent to another address
  if (!got) { await tell("Not saved", "The first field needs your relay's address, like https://claude-brain-relay.NAME.workers.dev"); return false; }
  if (!key) { await tell("Not saved", "The address is fine, but the read key is missing. It is the READ_KEY you set for the relay."); return false; }
  Keychain.set(KEYS.url, got.url); Keychain.set(KEYS.key, key); return true;
}
async function tell(title, text) { const a = new Alert(); a.title = title; a.message = text; a.addAction("OK"); await a.presentAlert(); }

async function main() {
  const inWidget = config.runsInWidget || config.runsInAccessoryWidget;
  if (!inWidget && !(read(KEYS.url) && read(KEYS.key)) && !(await setup())) return;
  const url = read(KEYS.url), key = read(KEYS.key);
  if (!url || !key) { Script.setWidget(message("Set up claude-brain", "Open Scriptable and run this script.")); return; }
  const cache = loadCache(url); let problem = "";
  try { problem = await sync(cache, key, inWidget ? WIDGET_SECS : 300, inWidget ? null : (p) => console.log(`read up to event ${p.next}`)); }
  catch (err) { problem = "Offline"; }   // the last numbers stay
  const now = Date.now() / 1000;
  if (inWidget) { Script.setWidget(build(cache, problem, config.widgetFamily, now)); return; }
  const a = new Alert(); a.title = problem || "Connected"; a.message = problem ? "The widget shows the last numbers it has." : `${Object.keys(cache.sessions).length} sessions in the last 7 days. Now add a Scriptable widget to your Home Screen and choose this script.`;
  for (const t of ["Preview small", "Preview medium", "Preview large", "Change address or key"]) a.addAction(t); a.addCancelAction("Close");
  const pick = await a.presentSheet();
  if (pick === 0) await build(cache, problem, "small", now).presentSmall();
  else if (pick === 1) await build(cache, problem, "medium", now).presentMedium();
  else if (pick === 2) await build(cache, problem, "large", now).presentLarge();
  else if (pick === 3 && (await setup())) await tell("Saved", "Run the script again to connect.");
}
await main();
Script.complete();
