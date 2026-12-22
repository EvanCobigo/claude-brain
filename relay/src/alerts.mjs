// Push alerts: when to tell the user that Claude needs them, and the relay's side of it (subscriptions, sending).
// The rules at the top are pure functions over events, tested by test/push.test.mjs. The class below keeps their state in the
// `push` table (store.mjs), because the Durable Object can be evicted between two events, and sends only from its alarm: an append
// just notes that something is due. Used by the worker and the dev relay.
import { b64u, encrypt, endpointOf, newVapid, post, receiverKeys, vapidToken } from "./webpush.mjs";

// ---------- when to alert (all times in seconds)
export const FRESH = 90;            // an event older than this when it arrives is history: it never alerts
export const LIMIT_FRESH = 15 * 60; // a usage limit is read from the transcript by the next hook that runs, so it is always late, and it lasts for hours
export const ASK_DELAY = 10;        // a question answered within this time makes no alert
export const PERM_DELAY = 20;       // a permission request by itself: no hook says "allowed", so the only sign is the tool's result, which may take minutes
export const NOTED_DELAY = 2;       // Claude Code's own "needs your permission" comes only once the prompt has waited about 6 seconds: this one is sure
export const DONE_DELAY = 5;        // a turn that goes on by itself right after Stop is not finished
export const MAX_SENT = 5, SENT_WINDOW = 600; // at most this many alerts of one session in this time
export const KINDS = { perm: ["wait", "Claude needs permission"], ask: ["wait", "Claude has a question for you"], fails: ["fails", "Three tool calls failed in a row"],
  limit: ["limit", "Usage limit reached"], done: ["done", "Claude finished its turn"], test: ["", "Test: alerts work"] };   // the switch it belongs to, and all the words a push ever holds
export const WANT = { wait: true, fails: true, limit: true, done: false };   // what a new device is told about

// One session's state. w: open waits {a agent, s signature of the call, i its id, q it is a question, t since, d due, o told};
// f: failures in a row per agent [n, told]; l: a usage limit is on since; e: the turn's end [ts, due]; p: kinds to send now;
// n: this session sends Claude Code's own permission notifications; r: when alerts were sent.
export const fresh = () => ({ w: [], f: {}, l: 0, e: null, p: [], n: 0, r: [] });
export const isEmpty = (st) => !st.w.length && !Object.keys(st.f).length && !st.l && !st.e && !st.p.length && !st.n && !st.r.length;
// Kept in memory only (losing it to an eviction costs accuracy in a race, nothing more): calls not yet finished, and what ended lately,
// since hooks run side by side and may arrive out of order.
export const scratch = () => ({ calls: [], ended: [], prompt: 0 });

function sigOf(tool, input) { // the same call in PreToolUse, PermissionRequest (which has no id) and its result
  if (tool === "AskUserQuestion") return tool + ":";
  let s = "", h = 2166136261; try { s = JSON.stringify(input) || ""; } catch { /* no input */ }
  for (let i = 0, n = Math.min(s.length, 20_000); i < n; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return tool + ":" + (h >>> 0).toString(36) + s.length.toString(36);
}
const push = (list, x, max) => { list.push(x); if (list.length > max) list.shift(); };
const NO = /doesn't want to (proceed|take this action)|user (rejected|denied|declined)|^permission to use .* (has been )?denied/i;   // you said no: not a failure of the tool

export const HOOKS = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied", "Notification", "Stop", "StopFailure", "SubagentStop", "SessionEnd", "Interrupt", "Limit", "Usage"];

// applies one event {ts, event} that arrived at `now`
export function step(st, x, { ts, event: e }, now) {
  const k = e.hook_event_name, ag = typeof e.agent_id === "string" && e.agent_id ? e.agent_id.slice(0, 80) : "main", tool = String(e.tool_name || "").slice(0, 100), id = typeof e.tool_use_id === "string" ? e.tool_use_id.slice(0, 100) : "";
  const isNew = now - ts <= FRESH, end = (which) => { st.w = st.w.filter((w) => !(ts >= w.t && which(w))); };
  const open = (s, i, q, delay) => { // the same wait is only opened once
    if (!isNew || st.w.some((w) => w.a === ag && w.s === s) || x.ended.some((c) => (c.turn ? ag === "main" && c.t > ts : c.t >= ts && c.a === ag && ((s && c.s === s) || (i && c.i === i))))) return;
    push(st.w, { a: ag, s, i, q: q ? 1 : 0, t: ts, d: delay ? now + delay : 0, o: 0 }, 20);
  };
  const limit = () => { if (st.l && ts - st.l < 6 * 3600) return; st.l = ts; st.e = null; if (now - ts <= LIMIT_FRESH) st.p.push("limit"); };   // the same limit is told once
  if (k === "PreToolUse") {
    const s = sigOf(tool, e.tool_input); push(x.calls, { a: ag, i: id, s, tool }, 40);
    end((w) => !w.s || (w.a === ag && ts > w.t + 2 && w.i !== id));   // the agent went on (calls made side by side start together)
    if (tool === "AskUserQuestion") open(s, id, true, ASK_DELAY);
    if (ag === "main" && st.e && ts >= st.e[0]) st.e = null;
  } else if (k === "PermissionRequest") {
    const s = sigOf(tool, e.tool_input), back = x.calls.filter((c) => c.a === ag).reverse(), c = back.find((c) => c.s === s) || back.find((c) => c.tool === tool);
    open(s, id || (c && c.i) || "", tool === "AskUserQuestion", tool === "AskUserQuestion" ? ASK_DELAY : st.n ? 0 : PERM_DELAY);
  } else if (k === "Notification") {
    const nt = e.notification_type || "", perm = nt === "permission_prompt" || (!nt && /permission/i.test(e.message || ""));
    if (!perm && !/^(elicitation_dialog|elicitation_url_dialog|agent_needs_input)$/.test(nt)) return;   // idle_prompt only says you have not typed for a while
    if (perm) st.n = 1; if (!isNew) return;
    const quiet = st.w.filter((w) => !w.o);
    if (quiet.length) for (const w of quiet) w.d = Math.min(w.d || Infinity, now + NOTED_DELAY);
    else if (!st.w.length && !x.ended.some((c) => c.t >= ts)) push(st.w, { a: ag, s: "", i: "", q: perm ? 0 : 1, t: ts, d: now + NOTED_DELAY, o: 0 }, 20);
  } else if (k === "PostToolUse" || k === "PostToolUseFailure" || k === "PermissionDenied") {
    if (id && k !== "PermissionDenied" && x.ended.some((c) => c.i === id && c.t === ts)) return;   // the hook sent it again because an answer got lost
    const s = sigOf(tool, e.tool_input); push(x.ended, { a: ag, i: id, s, t: ts }, 20); x.calls = x.calls.filter((c) => !(c.a === ag && (id ? c.i === id : c.s === s)));
    end((w) => !w.s || (w.a === ag && ((id && w.i === id) || w.s === s || (k === "PermissionDenied" && !w.i && w.s.startsWith(tool + ":")))));
    if (k === "PostToolUse") delete st.f[ag];
    else if (k === "PostToolUseFailure") {
      if (e.is_interrupt === true) { if (ag === "main") { end((w) => w.a === "main"); st.e = null; } }
      else if (!NO.test(String(e.error || e.tool_response?.error || "").slice(0, 300).split("\n")[0])) {
        const f = st.f[ag] = st.f[ag] || [0, 0]; f[0]++; if (f[0] >= 3 && !f[1] && isNew) { f[1] = 1; st.p.push("fails"); }
        const all = Object.keys(st.f); if (all.length > 30) delete st.f[all[0]];
      }
    }
  } else if (k === "UserPromptSubmit") {
    if (ag !== "main") return; x.prompt = Math.max(x.prompt, ts); push(x.ended, { a: ag, t: ts, turn: 1 }, 20);
    end((w) => w.a === "main" || !w.s); if (st.e && ts >= st.e[0]) st.e = null;
  } else if (k === "SubagentStop") { // never the end of your turn
    if (ag !== "main") { end((w) => w.a === ag); delete st.f[ag]; }
  } else if (k === "Stop" || k === "StopFailure" || k === "Interrupt" || k === "SessionEnd") {
    if (ag !== "main") return; push(x.ended, { a: ag, t: ts, turn: 1 }, 20);
    end((w) => k === "SessionEnd" || w.a === "main" || !w.s);
    if (k === "Stop") { if (isNew && x.prompt <= ts) st.e = [ts, now + DONE_DELAY]; }
    else if (k !== "SessionEnd") st.e = null;
    if (k === "StopFailure" && e.error === "rate_limit") limit();
  } else if (k === "Limit") limit();
  else if (k === "Usage" && st.l && ts > st.l + 1 && e.model !== "<synthetic>") st.l = 0;   // Claude answered again
}

// when this session next has something to send, or 0
export function nextDue(st) {
  if (st.p.length) return 1;
  let t = Infinity; for (const w of st.w) if (!w.o && w.d) t = Math.min(t, w.d); if (st.e) t = Math.min(t, st.e[1]);
  return t === Infinity ? 0 : t;
}
// The kinds to send now; marks them as told. `want`: the switches at least one device has on (a kind nobody wants doesn't count
// against the session's limit). Over the limit, a wait is put off, since you are still needed then; anything else is dropped.
export function take(st, now, want) {
  const out = []; st.r = st.r.filter((t) => t > now - SENT_WINDOW);
  const give = (kind) => { if (!want[KINDS[kind][0]]) return true; if (st.r.length >= MAX_SENT) return false; st.r.push(now); out.push(kind); return true; };
  for (const kind of new Set(st.p)) give(kind); st.p = [];
  const due = st.w.filter((w) => !w.o && w.d && w.d <= now);
  if (due.length) { if (give(due[0].q ? "ask" : "perm")) for (const w of due) { w.o = 1; w.d = 0; } else for (const w of due) w.d = st.r[0] + SENT_WINDOW + 1; }
  if (st.e && st.e[1] <= now) { give("done"); st.e = null; }
  return out;
}

// ---------- the relay's side
export const MAX_SUBS = 8, MAX_BODY = 4096;
const DAY = 86400, KEEP = 7 * DAY, SENDS_A_RUN = 16;   // a run may make 50 requests on the free plan: 16 sends, each tried up to 3 times
// Who runs this server, as the push services want it in the token: Apple only asks for a URL or a mailto address. Not the relay's own
// address: a workers.dev host holds the account's name. So a neutral one; PUSH_SUBJECT (wrangler.toml) can put a real contact there.
export const SUBJECT = "https://example.com/claude-brain";
const RELEVANT = new RegExp(`"hook_event_name":"(${HOOKS.join("|")})"`), SESSION = /^[\w.:-]{1,100}$/;

export class Alerts {
  // kv: get/put/del/list (store.mjs); setAlarm(ms): run() must be called then; fetcher, now and sleep are replaced by the tests
  constructor({ kv, setAlarm, fetcher = (...a) => fetch(...a), now = () => Date.now() / 1000, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), subject }) {
    Object.assign(this, { kv, setAlarm, fetcher, now, sleep }); this.subject = /^(https:\/\/|mailto:)[^\s<>]+$/.test(subject || "") ? subject : SUBJECT;
    this.live = new Map(); this.tokens = new Map(); this.tested = new Map();
  }
  subs() { return this.list ??= this.kv.get("subs") || []; }
  saveSubs(list) { this.kv.put("subs", list); this.list = list; }   // stored first: if that fails, memory doesn't run ahead
  dues() { return this.due ??= this.kv.get("due") || {}; }

  // Called after the events are stored. It never throws, sends nothing, and without a subscribed device it does nothing at all.
  // Normal events (a tool that works) change no stored state, so they cost no write.
  append(rows) {
    try {
      if (!this.subs().length) return;
      const now = this.now(), by = new Map();
      for (const r of rows) { // older ones could neither alert nor answer a wait that still counts
        if (r.ts < now - LIMIT_FRESH || !RELEVANT.test(r.body)) continue;
        if (!by.has(r.session)) by.set(r.session, []); by.get(r.session).push(r);
      }
      for (const [session, list] of by) {
        const s = this.load(session); list.sort((a, b) => a.ts - b.ts);
        for (const r of list) try { step(s.st, s.x, JSON.parse(r.body), now); } catch { /* an event of an odd shape */ }
        this.save(session, s);
      }
      if (by.size) this.wake();
    } catch (err) { this.forget(); console.error("alerts:", err?.name); }   // no message: it could hold a part of an event
  }
  forget() { this.live.clear(); this.list = this.due = this.at = undefined; }   // read again from storage
  load(session) {
    let s = this.live.get(session);
    if (!s) { const old = this.kv.get("s:" + session); s = { st: { ...fresh(), ...(old?.st || {}) }, x: scratch() }; s.saved = old ? JSON.stringify(s.st) : ""; if (this.live.size >= 100) this.live.delete(this.live.keys().next().value); this.live.set(session, s); }
    return s;
  }
  save(session, s) {
    const text = isEmpty(s.st) ? "" : JSON.stringify(s.st), dues = this.dues(), t = nextDue(s.st);
    if (text !== s.saved) { if (text) this.kv.put("s:" + session, { u: this.now(), st: s.st }); else this.kv.del("s:" + session); s.saved = text; }
    if ((dues[session] || 0) !== t) { if (t) dues[session] = t; else delete dues[session]; this.kv.put("due", dues); }
  }
  wake() { // one alarm, at the earliest time anything is due
    const t = Math.min(...Object.values(this.dues())); if (t === Infinity || this.at === t) return;
    this.at = t; this.setAlarm(Math.max(Date.now(), Math.ceil(t * 1000)));
  }

  // The alarm. What is taken is stored as told before it is sent, so an alarm that runs twice never tells twice.
  async run() {
    this.at = undefined; const now = this.now(), dues = this.dues(), subs = this.subs(), jobs = [];
    if (now - (this.kv.get("swept") || 0) > DAY) { this.kv.put("swept", now); for (const [k, v] of this.kv.list("s:")) if (!(v?.u > now - KEEP)) { this.kv.del(k); this.live.delete(k.slice(2)); } }
    const want = {}; for (const s of subs) for (const k in WANT) if (s.want[k]) want[k] = true;
    for (const [session, t] of Object.entries(dues).sort((a, b) => a[1] - b[1])) {
      if (t > now || jobs.length * subs.length >= SENDS_A_RUN - subs.length) break;   // the rest at the next alarm
      const s = this.load(session), kinds = take(s.st, now, want); this.save(session, s);
      for (const kind of kinds) {
        if (kind === "limit") { if (now - (this.kv.get("limit") || 0) < 1800) continue; this.kv.put("limit", now); }   // it is the account's: all sessions hit the same one
        jobs.push([kind, session]);
      }
    }
    this.wake();
    await Promise.all(jobs.flatMap(([kind, session]) => subs.filter((s) => s.want[KINDS[kind][0]]).map((s) => this.send(s, kind, session, 3))));
  }

  async vapid() { // the relay's key pair, made once and kept in storage; only `pub` ever leaves this class
    const old = this.kv.get("vapid"); if (old) return old;
    return this.making ??= newVapid().then((v) => { const first = this.kv.get("vapid"); if (!first) this.kv.put("vapid", v); return first || v; }).finally(() => { this.making = null; });
  }
  async token(aud) { // Apple wants a token used for at least an hour, so it is stored; it holds for 12 hours and is replaced after 11
    const now = this.now(), good = (t) => t && t.exp > now + 3600 && t.sub === this.subject, stored = this.kv.get("jwt:" + aud); if (good(stored)) return stored.t;
    if (!this.tokens.has(aud)) this.tokens.set(aud, (async () => { // several devices of one service share the token being made
      const exp = now + 12 * 3600, t = await vapidToken((await this.vapid()).jwk, aud, this.subject, exp); this.kv.put("jwt:" + aud, { t, exp, sub: this.subject }); return t;
    })().finally(() => this.tokens.delete(aud)));
    return this.tokens.get(aud);
  }
  async send(sub, kind, session, tries = 1) {
    try {
      // everything a push holds: fixed words, the kind, and the session's id for the link
      const s = SESSION.test(session) ? session : "", body = await encrypt(JSON.stringify({ t: KINDS[kind][1], k: kind, s }), sub, { size: 200 }), { pub } = await this.vapid();
      const topic = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(kind + "|" + s))).slice(0, 32);   // a newer one replaces one not yet delivered
      let r; for (let i = 0; i < tries; i++) {
        if (i) await this.sleep(i * i * 2000);
        r = await post(this.fetcher, sub, { body, pub, topic, token: await this.token(new URL(sub.endpoint).origin), urgency: kind === "done" ? "normal" : "high" });
        if (r.status !== 0 && r.status !== 429 && r.status < 500) break;
      }
      if (r.status === 404 || r.status === 410) this.saveSubs(this.subs().filter((x) => x.id !== sub.id));   // the device is gone
      else if (r.status < 200 || r.status > 299) console.error("alerts: push service said", r.status, r.reason);
      return r;
    } catch (err) { console.error("alerts:", err?.name); return { status: 0, reason: "Failed" }; }
  }

  // The endpoints under /push/, called after the read key was checked: {status, data}
  async request(action, text) {
    const no = (status, error) => ({ status, data: { error } });
    if (action === "key") return { status: 200, data: { key: (await this.vapid()).pub } };
    let b; try { b = JSON.parse(text); } catch { return no(400, "bad json"); }
    if (!b || typeof b !== "object") return no(400, "bad json");
    const endpoint = endpointOf(b.endpoint); if (!endpoint) return no(400, "not a known push service");
    let want = null; if (b.want !== undefined) { if (!b.want || typeof b.want !== "object") return no(400, "bad want"); want = {}; for (const k in WANT) if (typeof b.want[k] === "boolean") want[k] = b.want[k]; }
    const id = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint))).slice(0, 22);
    if (action === "subscribe") {
      const keys = await receiverKeys(b.keys || {}); if (!keys) return no(400, "bad keys");
      const all = this.subs(), old = all.find((s) => s.id === id), rest = all.filter((s) => s.id !== id).sort((a, b) => b.seen - a.seen).slice(0, MAX_SUBS - 1);   // the device not seen for longest makes room
      const sub = { id, endpoint, ...keys, want: { ...WANT, ...old?.want, ...want }, seen: this.now() };
      if (!all.length) { for (const [k] of this.kv.list("s:")) this.kv.del(k); this.kv.put("due", {}); this.forget(); }   // nothing was followed while no device listened
      this.saveSubs([...rest, sub]); return { status: 200, data: { want: sub.want } };
    }
    const sub = this.subs().find((s) => s.id === id);
    if (action === "unsubscribe") { if (sub) this.saveSubs(this.subs().filter((s) => s !== sub)); return { status: 200, data: { ok: true } }; }
    if (!sub) return no(404, "unknown device");
    if (action === "want") { // with `want` it changes the switches, without it just tells them
      if (want || this.now() - sub.seen > DAY) { const s = { ...sub, want: { ...sub.want, ...want }, seen: this.now() }; this.saveSubs(this.subs().map((x) => (x.id === id ? s : x))); return { status: 200, data: { want: s.want } }; }
      return { status: 200, data: { want: sub.want } };
    }
    if (action === "test") {
      if (this.now() - (this.tested.get(id) || 0) < 3) return no(429, "wait a few seconds"); this.tested.set(id, this.now());
      const r = await this.send(sub, "test", ""); return { status: 200, data: { ok: r.status >= 200 && r.status < 300, status: r.status, reason: r.reason } };
    }
    return no(404, "not found");
  }
}
export const ACTIONS = { key: "GET", subscribe: "POST", unsubscribe: "POST", want: "POST", test: "POST" };
