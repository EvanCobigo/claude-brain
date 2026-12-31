import { fileURLToPath } from "node:url";
// Alerts: Web Push encryption against the RFC's own example, the rules of when to alert, and the relay's side with a made-up push
// service (nothing here goes over the network). Uses node:sqlite behind the same exec() as a Durable Object where it can.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import vm from "node:vm";
import http from "node:http";
import { spawn } from "node:child_process";
import { register } from "node:module";
import { b64u, encrypt, endpointOf, newVapid, post, receiverKeys, unb64u, vapidToken } from "../src/webpush.mjs";
import * as al from "../src/alerts.mjs";
import * as db from "../src/store.mjs";
import { appFile, MANIFEST, SW } from "../src/sw.mjs";
import { cspFor } from "../src/csp.mjs";

const sqlite = await import("node:sqlite").catch(() => null), T0 = 1_800_000_000, S = crypto.webcrypto.subtle;
const dec = new TextDecoder(), enc = new TextEncoder();

// ---------- encryption
const RFC = { text: "When I grow up, I want to be a watermelon", as: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", asD: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  ua: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", uaD: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94", auth: "BTBZMqHH6r4Tts7J_aSIgg", salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN" };
const jwk = (pub, d) => { const p = unb64u(pub); return { kty: "EC", crv: "P-256", x: b64u(p.slice(1, 33)), y: b64u(p.slice(33)), ...(d ? { d } : {}) }; };
const ecdh = (pub, d) => S.importKey("jwk", jwk(pub, d), { name: "ECDH", namedCurve: "P-256" }, true, d ? ["deriveBits"] : []);
// what a browser does with a push, written apart from the sender with node's own functions
function open(body, uaPub, uaD, auth) {
  body = Buffer.from(body); const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), as = body.subarray(21, 21 + body[20]), data = body.subarray(21 + body[20]); assert.equal(rs, 4096); assert.ok(body.length <= 4096);
  const e = crypto.createECDH("prime256v1"); e.setPrivateKey(Buffer.from(uaD, "base64url")); const h = (salt, ikm, info, n) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, n));
  const ikm = h(Buffer.from(auth, "base64url"), e.computeSecret(as), Buffer.concat([Buffer.from("WebPush: info\0"), Buffer.from(uaPub, "base64url"), as]), 32);
  const d = crypto.createDecipheriv("aes-128-gcm", h(salt, ikm, "Content-Encoding: aes128gcm\0", 16), h(salt, ikm, "Content-Encoding: nonce\0", 12)); d.setAuthTag(data.subarray(-16));
  const out = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); let n = out.length - 1; while (out[n] === 0) n--; assert.equal(out[n], 2); return out.subarray(0, n).toString();
}
const device = () => { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return { pub: e.getPublicKey("base64url"), d: Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32).toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") }; };

test("encryption: the example of RFC 8291, byte for byte", async () => {
  const pair = { publicKey: await ecdh(RFC.as), privateKey: await ecdh(RFC.as, RFC.asD) };
  assert.equal(b64u(await encrypt(RFC.text, { p256dh: RFC.ua, auth: RFC.auth }, { pair, salt: unb64u(RFC.salt) })), RFC.body);
  assert.equal(open(unb64u(RFC.body), RFC.ua, RFC.uaD, RFC.auth), RFC.text, "and the test's own receiver reads it");
});
test("encryption: the receiver reads it back; padded texts have one length; new keys and salt every time; too long is refused", async () => {
  const d = device(), keys = { p256dh: d.pub, auth: d.auth }, a = await encrypt("é🧠 short", keys, { size: 200 }), b = await encrypt("a longer text than that", keys, { size: 200 });
  assert.equal(open(a, d.pub, d.d, d.auth), "é🧠 short"); assert.equal(open(b, d.pub, d.d, d.auth), "a longer text than that"); assert.equal(a.length, b.length);
  assert.notEqual(b64u(a.slice(0, 86)), b64u((await encrypt("é🧠 short", keys)).slice(0, 86))); await assert.rejects(encrypt("x".repeat(4000), keys)); assert.equal((await encrypt("x".repeat(3976), keys)).length, 4079);
});
test("VAPID: a signed token the push service can check, without the private key in the public part", async () => {
  const v = await newVapid(), t = await vapidToken(v.jwk, "https://web.push.apple.com", al.SUBJECT, T0 + 60.7), [h, p, sig] = t.split(".");
  assert.deepEqual(JSON.parse(dec.decode(unb64u(h))), { typ: "JWT", alg: "ES256" }); assert.deepEqual(JSON.parse(dec.decode(unb64u(p))), { aud: "https://web.push.apple.com", exp: T0 + 60, sub: al.SUBJECT });
  const key = await S.importKey("raw", unb64u(v.pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]); assert.ok(await S.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64u(sig), enc.encode(h + "." + p))); assert.equal(unb64u(v.pub).length, 65);
});
test("only known push services over https are accepted, whatever the endpoint is dressed up as", () => {
  for (const u of ["https://web.push.apple.com/QOabc", "https://api.push.apple.com/x", "https://fcm.googleapis.com/fcm/send/a:b", "https://jmt17.google.com/fcm/send/a", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=BQ%3d", "https://WEB.push.apple.com:443/x"]) assert.ok(endpointOf(u), u);
  for (const u of ["http://web.push.apple.com/x", "https://evilpush.apple.com/x", "https://push.apple.com/x", "https://web.push.apple.com.evil.com/x", "https://evil.com/web.push.apple.com", "https://web.push.apple.com@evil.com/x", "https://user@web.push.apple.com/x", "https://web.push.apple.com:8443/x", "https://evil.com#.push.apple.com/x", "https://evil.com\\.push.apple.com/x", "https://web.push.apple.com./x", "https://a.fcm.googleapis.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x", "https://web.push.apple.com", "https://web.push.apple.com/#x", "file:///x", "", null, 5, {}, "https://web.push.apple.com/" + "x".repeat(1500)]) assert.equal(endpointOf(u), null, String(u));
});
test("receiver keys: right length, base64url, a point on the curve", async () => {
  const d = device(), bad = Buffer.from(d.pub, "base64url"); bad[40] ^= 1; assert.deepEqual(await receiverKeys({ p256dh: d.pub, auth: d.auth }), { p256dh: d.pub, auth: d.auth });
  for (const k of [{}, { p256dh: d.pub }, { p256dh: d.pub, auth: "AAAA" }, { p256dh: d.pub.slice(4), auth: d.auth }, { p256dh: b64u(bad), auth: d.auth }, { p256dh: d.pub, auth: "!!" }, { p256dh: 5, auth: [] }]) assert.equal(await receiverKeys(k), null);
});

// ---------- when to alert
const ALL = { wait: true, fails: true, limit: true, done: true };
// events as [seconds, kind, more, seconds it arrives late]; returns [kind, second] of all alerts, with the alarm at the exact time
function play(list, { want = ALL, until = 3000 } = {}) {
  let st = al.fresh(), x = al.scratch(); const out = [], fire = (to) => { for (let d; (d = al.nextDue(st)) && d <= to;) { const at = Math.max(d, last); for (const k of al.take(st, at, want)) out.push([k, Math.round(at - T0)]); last = at; } }; let last = T0;
  for (const [t, kind, more = {}, late = 0] of [...list].sort((a, b) => a[0] + (a[3] || 0) - b[0] - (b[3] || 0))) { const arrive = T0 + t + late; fire(arrive); last = Math.max(last, arrive); al.step(st, x, { ts: T0 + t, event: { hook_event_name: kind, session_id: "s", ...more } }, arrive); st = JSON.parse(JSON.stringify(st)); }
  fire(T0 + until); return out;
}
const B = (command, id, more) => ({ tool_name: "Bash", tool_input: { command }, ...(id ? { tool_use_id: id } : {}), ...more }), NOTE = { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }, Q = (id) => ({ tool_name: "AskUserQuestion", tool_input: { questions: [] }, tool_use_id: id });

test("a permission: told once Claude Code says the prompt is still open, once per wait", () => {
  assert.deepEqual(play([[0, "PreToolUse", B("a", "1")], [0, "PermissionRequest", B("a")], [6, "Notification", NOTE]]), [["perm", 8]]);
  assert.deepEqual(play([[0, "PreToolUse", B("a", "1")], [0, "PermissionRequest", B("a")], [6, "Notification", NOTE], [70, "Notification", NOTE], [130, "Notification", { notification_type: "idle_prompt", message: "Claude is waiting for your input" }]]), [["perm", 8]]);
  assert.deepEqual(play([[0, "PermissionRequest", B("a")]]), [["perm", 20]], "without that notification: later, by itself"); assert.deepEqual(play([[6, "Notification", { message: "Claude needs your permission to use Bash" }]]), [["perm", 8]], "or only the notification");
  assert.deepEqual(play([[0, "PermissionRequest", B("a")], [6, "Notification", NOTE], [30, "PostToolUse", B("a", "1")], [40, "PermissionRequest", B("a")], [46, "Notification", NOTE]]), [["perm", 8], ["perm", 48]], "the next wait is a new one");
});
test("a permission answered in time is not told; nor is a long command you allowed at once", () => {
  assert.deepEqual(play([[0, "PreToolUse", B("a", "1")], [0, "PermissionRequest", B("a")], [4, "PostToolUse", B("a", "1")]]), []);
  assert.deepEqual(play([[0, "PermissionRequest", B("a")], [7, "PostToolUse", B("a", "1")], [6, "Notification", NOTE, .5]]), [], "answered just after the notification");
  assert.deepEqual(play([[0, "PermissionRequest", B("x")], [6, "Notification", NOTE], [20, "PostToolUse", B("x")], [100, "PermissionRequest", B("cargo test")], [400, "PostToolUse", B("cargo test")]]), [["perm", 8]], "this session does send notifications: none came, so it was allowed");
  for (const end of [["PermissionDenied", B("a", "1")], ["PostToolUseFailure", B("a", "1", { error: "The user doesn't want to proceed with this tool use." })], ["UserPromptSubmit", {}], ["Interrupt", {}], ["SessionEnd", {}], ["Stop", {}]]) assert.deepEqual(play([[0, "PermissionRequest", B("a")], [5, ...end]], { want: { ...ALL, done: false } }), [], end[0]);
  assert.deepEqual(play([[0, "PreToolUse", B("a", "1")], [0, "PermissionRequest", B("a")], [5, "PreToolUse", B("b", "2")]]), [], "said no, and Claude went on with something else");
});
test("other work going on does not hide a wait: calls side by side, other agents", () => {
  const w = [[0, "PreToolUse", B("a", "1")], [0.1, "PreToolUse", { tool_name: "Read", tool_input: { file_path: "x" }, tool_use_id: "2" }], [0.1, "PermissionRequest", B("a")]];
  assert.deepEqual(play([...w, [1, "PostToolUse", { tool_name: "Read", tool_input: { file_path: "x" }, tool_use_id: "2" }], [3, "PostToolUse", B("z", "9", { agent_id: "ag1" })], [4, "PreToolUse", B("y", "8", { agent_id: "ag1" })], [6, "Notification", NOTE]]), [["perm", 8]]);
  assert.deepEqual(play([[0, "PermissionRequest", B("a", "", { agent_id: "ag1" })], [1, "UserPromptSubmit"], [2, "Stop"], [6, "Notification", NOTE]], { want: { ...ALL, done: false } }), [["perm", 8]], "a subagent waits, whatever the main turn does");
  assert.deepEqual(play([[0, "PermissionRequest", B("a", "", { agent_id: "ag1" })], [2, "SubagentStop", { agent_id: "ag1" }]]), []);
});
test("events out of order: the answer arrives before the request", () => {
  assert.deepEqual(play([[0, "PermissionRequest", B("a"), 5], [2, "PostToolUse", B("a", "1")]]), []); assert.deepEqual(play([[0, "PreToolUse", Q("q"), 5], [2, "PostToolUse", Q("q")]]), []); assert.deepEqual(play([[0, "PermissionRequest", B("a"), 5], [2, "UserPromptSubmit"]]), []);
});
test("a question: once after 10 seconds, also when a permission request comes with it", () => {
  assert.deepEqual(play([[0, "PreToolUse", Q("q")], [0.2, "PermissionRequest", { ...Q(), tool_use_id: undefined }], [6, "Notification", NOTE], [90, "PostToolUse", Q("q")]]), [["ask", 8]]);
  assert.deepEqual(play([[0, "PreToolUse", Q("q")]]), [["ask", 10]]); assert.deepEqual(play([[0, "PreToolUse", Q("q")], [9, "PostToolUse", Q("q")]]), []);
});
test("three failures in a row of one agent, once per streak; no's and interrupts don't count", () => {
  const f = (t, id, more) => [t, "PostToolUseFailure", B("x" + id, id, { error: "exit code 1", ...more })], ok = (t, more) => [t, "PostToolUse", B("ok", "ok" + t, more)];
  assert.deepEqual(play([f(1, "1"), f(2, "2"), f(3, "3"), f(4, "4"), f(5, "5")]), [["fails", 3]]); assert.deepEqual(play([f(1, "1"), f(2, "2"), ok(3), f(4, "3"), f(5, "4")]), []);
  assert.deepEqual(play([f(1, "1"), f(2, "2"), f(3, "3"), ok(4), f(5, "4"), f(6, "5"), f(7, "6")]), [["fails", 3], ["fails", 7]]);
  assert.deepEqual(play([f(1, "1"), f(2, "2", { agent_id: "a" }), f(3, "3"), f(4, "4", { agent_id: "a" })]), [], "two agents, two each");
  assert.deepEqual(play([f(1, "1"), f(2, "2"), f(3, "3", { is_interrupt: true }), f(4, "4", { error: "The user doesn't want to proceed with this tool use." })]), []);
  assert.deepEqual(play([f(1, "1"), f(2, "2"), f(3, "3", { error: "cat: /root/x: Permission denied" })]), [["fails", 3]], "a file's permission is a failure like any other"); assert.deepEqual(play([f(1, "1"), f(2, "2"), f(2, "2")]), [], "the same event sent twice");
});
test("the turn's end: only the main one, only if it stays ended, and only if wanted", () => {
  assert.deepEqual(play([[0, "Stop"]]), [["done", 5]]); assert.deepEqual(play([[0, "Stop"]], { want: al.WANT }), [], "off by default");
  assert.deepEqual(play([[0, "SubagentStop", { agent_id: "a" }], [1, "SubagentStop"], [2, "Stop", { agent_id: "a" }]]), []); assert.deepEqual(play([[0, "Stop"], [2, "PreToolUse", B("a", "1")], [30, "Stop"]]), [["done", 35]], "a stop hook sent Claude on");
  assert.deepEqual(play([[0, "Stop"], [1, "SessionEnd"]]), [["done", 5]]); assert.deepEqual(play([[0, "Stop", {}, 4], [1, "UserPromptSubmit"]]), [], "a stop that arrives after the next prompt"); assert.deepEqual(play([[0, "Stop"], [3, "Interrupt"]]), []);
});
test("a usage limit: once, until Claude answers again; late is fine, very old is not", () => {
  const L = (t, late) => [t, "Limit", { text: "limit reached" }, late], U = (t, model = "m") => [t, "Usage", { model, input: 1 }];
  assert.deepEqual(play([L(0, 61), U(0, "<synthetic>"), L(300), L(900)]), [["limit", 61]]); assert.deepEqual(play([L(0), U(100), L(200)]), [["limit", 0], ["limit", 200]]); assert.deepEqual(play([L(0, 1000)]), []);
  assert.deepEqual(play([[0, "StopFailure", { error: "rate_limit" }], L(0.4, 5)]), [["limit", 0]]); assert.deepEqual(play([[0, "StopFailure", { error: "server_error" }]]), []);
});
test("old events never alert, but they count: late ones, a first bulk upload", () => {
  assert.deepEqual(play([[0, "PermissionRequest", B("a"), 120], [6, "Notification", NOTE, 120], [7, "PreToolUse", Q("q"), 120], [8, "Stop", {}, 120], ...[1, 2, 3].map((i) => [i, "PostToolUseFailure", B("x" + i, "x" + i, { error: "e" }), 200])]), []);
  assert.deepEqual(play([...[1, 2, 3].map((i) => [i, "PostToolUseFailure", B("x" + i, "x" + i, { error: "e" }), 200]), [210, "PostToolUseFailure", B("y", "y", { error: "e" })]]), [["fails", 210]]);
});
test("at most five alerts per session in ten minutes; a wait is put off while it lasts, the rest dropped", () => {
  const list = []; for (let i = 0; i < 8; i++) list.push([i * 40, "PreToolUse", Q("q" + i)], [i * 40 + 30, "PostToolUse", Q("q" + i)]);
  assert.equal(play(list).length, 5); assert.deepEqual(play([...list, [330, "PreToolUse", Q("last")]]).slice(5), [["ask", 611]]); assert.equal(play([...list, [330, "Stop"]]).length, 5);
  assert.equal(play(list, { want: { ...ALL, wait: false } }).length, 0); assert.equal(play([...list, [330, "Stop"]], { want: { done: true } }).length, 1, "kinds nobody wants don't use it up");
});
test("odd events do no harm", () => { for (const e of [{}, { hook_event_name: "PreToolUse" }, { hook_event_name: "Notification", message: {} }, { hook_event_name: "PostToolUseFailure", error: { a: 1 }, tool_name: 5, agent_id: {} }, { hook_event_name: "PermissionRequest", tool_input: null }, { hook_event_name: "Stop", agent_id: 7 }]) al.step(al.fresh(), al.scratch(), { ts: T0, event: e }, T0); });

// ---------- the relay's side
function memory() { const d = new sqlite.DatabaseSync(":memory:"), log = []; return { d, log, exec(q, ...b) { log.push(q); const st = d.prepare(q); if (/^\s*SELECT/i.test(q)) { const r = st.all(...b).map((r) => ({ ...r })); return { toArray: () => r, [Symbol.iterator]: () => r[Symbol.iterator]() }; } st.run(...b); return { toArray: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() }; } }; }
function relay({ answer = () => new Response(null, { status: 201 }) } = {}) {
  const sql = sqlite ? memory() : null; if (sql) db.init(sql); const kv = sql ? db.sqlKv(sql) : db.memoryKv(), R = { sql, kv, t: Date.now() / 1000, sent: [], alarm: null, slept: 0, devices: new Map() };
  const make = () => new al.Alerts({ kv, now: () => R.t, sleep: async (ms) => { R.slept += ms; }, setAlarm: (ms) => { R.alarm = ms; }, fetcher: async (url, o) => { const d = R.devices.get(url); R.sent.push({ url, o, ...(d ? { d, msg: JSON.parse(open(o.body, d.pub, d.d, d.auth)) } : {}) }); return answer(url, R.sent.length); } });
  R.a = make(); R.evict = () => { R.a = make(); };
  R.req = (action, body) => R.a.request(action, body === undefined ? "" : JSON.stringify(body));
  R.add = async (n = 1, want) => { const d = device(), endpoint = "https://web.push.apple.com/Q" + n; R.devices.set(endpoint, d); const r = await R.req("subscribe", { endpoint, keys: { p256dh: d.pub, auth: d.auth }, ...(want ? { want } : {}) }); assert.equal(r.status, 200); return endpoint; };
  R.post = (session, ...evs) => { const rows = db.rowsFrom(evs.map(([k, more, ago = 0]) => ({ ts: R.t - ago, event: { hook_event_name: k, session_id: session, ...more } })), R.t); R.a.append(rows); };
  R.go = async (secs) => { const to = R.t + secs; for (let i = 0; R.alarm != null && R.alarm / 1000 <= to && i < 50; i++) { R.t = Math.max(R.t, R.alarm / 1000); R.alarm = null; await R.a.run(); } R.t = to; };
  R.kinds = () => R.sent.map((s) => s.msg.k); return R;
}
test("relay: a wait is sent to every device, with generic words and the session's id only, properly signed", async () => {
  const R = relay(); await R.add(1); await R.add(2); const secret = "rm -rf /home/me/secret-project"; R.post("ses-1", ["UserPromptSubmit", { prompt: secret }], ["PreToolUse", B(secret, "1")], ["PermissionRequest", B(secret)]); assert.equal(R.sent.length, 0, "an append sends nothing"); await R.go(30);
  assert.equal(R.sent.length, 2); assert.deepEqual(R.sent.map((s) => s.msg), Array(2).fill({ t: "Claude needs permission", k: "perm", s: "ses-1" }));
  const { o } = R.sent[0], h = o.headers; assert.equal(o.method, "POST"); assert.equal(o.redirect, "manual"); assert.ok(o.signal); assert.equal(h["Content-Encoding"], "aes128gcm"); assert.ok(+h.TTL > 0); assert.equal(h.Urgency, "high"); assert.match(h.Topic, /^[\w-]{1,32}$/);
  const [, t, k] = h.Authorization.match(/^vapid t=(\S+), k=(\S+)$/), claims = JSON.parse(dec.decode(unb64u(t.split(".")[1]))); assert.equal(claims.aud, "https://web.push.apple.com"); assert.ok(claims.exp - R.t < 86400 && claims.exp > R.t); assert.equal(k, (await R.req("key")).data.key); assert.match(claims.sub, /^https:/);
  assert.equal(R.sent[1].o.headers.Authorization, h.Authorization, "one token for all"); assert.ok(!JSON.stringify([h, o.url]).includes("ses-1"));
});
test("relay: state, keys and token survive an eviction; an alarm run twice tells once", async () => {
  const R = relay(); await R.add(); const { key } = (await R.req("key")).data; R.post("s", ["PreToolUse", Q("q")]); R.evict(); await R.go(5); R.evict(); await R.a.run(); assert.equal(R.sent.length, 0); await R.go(20); assert.deepEqual(R.kinds(), ["ask"]); await R.a.run(); R.evict(); await R.a.run(); assert.equal(R.sent.length, 1);
  R.post("s", ["PostToolUse", Q("q")]); R.evict(); R.post("s", ["PreToolUse", Q("q2")]); await R.go(20); assert.equal(R.sent.length, 2); assert.equal(R.sent[0].o.headers.Authorization, R.sent[1].o.headers.Authorization); assert.equal((await R.req("key")).data.key, key);
  R.post("s", ["PostToolUse", Q("q2")]); R.post("s", ["PreToolUse", Q("q3")]); R.evict(); R.post("s", ["PostToolUse", Q("q3")]); await R.go(60); assert.equal(R.sent.length, 2, "answered, after an eviction");
});
test("relay: an eviction does not put off an alarm already set", async () => { const R = relay(); await R.add(); R.post("a", ["PreToolUse", Q("q")]); const at = R.alarm; R.t += 3; R.evict(); R.post("b", ["PreToolUse", Q("q")]); assert.equal(R.alarm, at); await R.go(30); assert.deepEqual(R.sent.map((s) => s.msg.s), ["a", "b"]); });
test("relay: switches per device; a limit is told once for all sessions", async () => {
  const R = relay(), one = await R.add(1), two = await R.add(2, { wait: false, done: true, junk: true, fails: "x" }); assert.deepEqual((await R.req("want", { endpoint: two })).data.want, { wait: false, fails: true, limit: true, done: true });
  R.post("s", ["PreToolUse", Q("q")]); await R.go(20); R.post("s", ["PostToolUse", Q("q")], ["Stop"]); await R.go(20); assert.deepEqual(R.sent.map((s) => [s.url, s.msg.k]), [[one, "ask"], [two, "done"]]);
  assert.equal((await R.req("want", { endpoint: one, want: { limit: false } })).data.want.limit, false); R.sent.length = 0; for (const s of ["s", "t", "u"]) R.post(s, ["Limit", {}]); await R.go(5); assert.deepEqual(R.sent.map((s) => [s.url, s.msg.k]), [[two, "limit"]]);
  await R.req("unsubscribe", { endpoint: two }); assert.equal((await R.req("want", { endpoint: two })).status, 404); assert.equal((await R.req("unsubscribe", { endpoint: two })).status, 200);
});
test("relay: gone devices are removed, busy services tried again, others left alone, redirects not followed", async () => {
  for (const [code, tries, left] of [[404, 1, 0], [410, 1, 0], [429, 3, 1], [503, 3, 1], [403, 1, 1], [400, 1, 1], [302, 1, 1], [201, 1, 1]]) {
    const R = relay({ answer: () => new Response(null, { status: code, headers: code === 302 ? { Location: "https://evil.com/" } : {} }) }), log = console.error; console.error = () => {}; await R.add(); R.post("s", ["PreToolUse", Q("q")]); await R.go(20); console.error = log;
    assert.equal(R.sent.length, tries, code + " tries"); assert.equal(R.a.subs().length, left, code + " left");
  }
  const R = relay({ answer: (u, n) => { if (n < 3) throw new Error("net"); return new Response(null, { status: 201 }); } }); await R.add(); R.post("s", ["PreToolUse", Q("q")]); await R.go(20); assert.equal(R.sent.length, 3);
});
test("relay: a stored endpoint that is not a push service is still never called", async () => { let n = 0; assert.deepEqual(await post(async () => { n++; }, { endpoint: "https://evil.com/x" }, {}), { status: 0, reason: "NotAllowed" }); assert.equal(n, 0); });
test("relay: bad requests, and at most eight devices: the one not seen longest makes room", async () => {
  const R = relay(), d = device(), keys = { p256dh: d.pub, auth: d.auth }, endpoint = "https://web.push.apple.com/x"; assert.equal((await R.a.request("subscribe", "{no")).status, 400);
  for (const b of [null, 5, [], {}, { endpoint }, { endpoint, keys: { p256dh: "x", auth: "y" } }, { endpoint: "https://evil.com/x", keys }, { endpoint, keys, want: 5 }, { endpoint, keys: null }]) assert.equal((await R.req("subscribe", b)).status, 400, JSON.stringify(b));
  for (let i = 0; i < 10; i++) { R.t++; await R.add(i); } assert.equal(R.a.subs().length, al.MAX_SUBS); assert.ok(!R.a.subs().some((s) => /Q[01]$/.test(s.endpoint))); await R.add(9); assert.equal(R.a.subs().length, al.MAX_SUBS, "again is not one more"); assert.equal((await R.req("nope", { endpoint: "https://web.push.apple.com/Q9" })).status, 404);
});
test("relay: a test is sent to that device only, says what the service answered, and not twice at once", async () => {
  const R = relay(), one = await R.add(1); await R.add(2); assert.deepEqual((await R.req("test", { endpoint: one })).data, { ok: true, status: 201, reason: "" }); assert.deepEqual(R.sent.map((s) => [s.url, s.msg]), [[one, { t: "Test: alerts work", k: "test", s: "" }]]); assert.equal((await R.req("test", { endpoint: one })).status, 429);
  const E = relay({ answer: () => new Response('{"reason":"BadJwtToken"}', { status: 403 }) }), log = console.error; console.error = () => {}; const u = await E.add(); assert.deepEqual((await E.req("test", { endpoint: u })).data, { ok: false, status: 403, reason: "BadJwtToken" }); console.error = log;
});
test("relay: one key pair even when asked twice at once, and no answer or log ever holds the private key or another device's address", async () => {
  const R = relay(), log = console.error, out = []; console.error = (...a) => out.push(a.join(" ")); const [a, b] = await Promise.all([R.req("key"), R.req("key")]); assert.equal(a.data.key, b.data.key); const { d } = R.kv.get("vapid").jwk; assert.ok(d);
  const one = await R.add(1), two = await R.add(2); out.push(JSON.stringify([a, await R.req("want", { endpoint: one }), await R.req("test", { endpoint: one }), await R.req("unsubscribe", { endpoint: one })])); console.error = log; assert.ok(!out.join().includes(d)); assert.ok(!out.join().includes(two));
});
test("append: with no device it reads and writes nothing; normal work writes nothing; broken storage does not throw", { skip: sqlite ? false : "needs node:sqlite" }, async () => {
  const R = relay(); R.a.append([]); R.a.subs(); R.sql.log.length = 0; R.post("s", ["PreToolUse", Q("q")]); assert.deepEqual(R.sql.log, []); await R.add(); R.post("s", ["PreToolUse", B("a", "1")]); R.sql.log.length = 0;
  for (let i = 0; i < 50; i++) R.post("s", ["PreToolUse", B("a" + i, "i" + i)], ["PostToolUse", B("a" + i, "i" + i)], ["Usage", { model: "m" }], ["Typed", { text: "PreToolUse" }]); assert.deepEqual(R.sql.log, []);
  R.post("s", ["PreToolUse", Q("q")]); assert.ok(R.sql.log.length <= 4 && !R.sql.log.some((q) => /\bevents\b/.test(q)), R.sql.log.join("; "));
  const plan = R.sql.d.prepare("EXPLAIN QUERY PLAN SELECT v FROM push WHERE k = ?").all("x")[0].detail; assert.match(plan, /SEARCH/);
  const log = console.error; console.error = () => {}; const put = R.kv.put; R.kv.put = () => { throw new Error("full"); }; R.post("s", ["PostToolUse", Q("q")]); R.kv.put = put; console.error = log; R.post("s", ["PostToolUse", Q("q")]); await R.go(30); assert.equal(R.sent.length, 0, "and it recovers");
});
test("relay: stale state is swept, and following starts afresh with the first device", async () => {
  const R = relay(), e = await R.add(); R.post("old", ["PostToolUseFailure", B("x", "1", { error: "e" })]); assert.equal(R.kv.list("s:").length, 1); R.t += 8 * 86400; R.post("new", ["PreToolUse", Q("q")]); await R.go(20); assert.deepEqual(R.kv.list("s:").map((x) => x[0]), ["s:new"]);
  await R.req("unsubscribe", { endpoint: e }); R.post("new", ["PostToolUse", Q("q")]); await R.add(3); assert.equal(R.kv.list("s:").length, 0);
});

// ---------- the worker and the dev relay
const hooks = `export async function resolve(s, c, next) { return s === "cloudflare:workers" ? { url: "stub:cloudflare", shortCircuit: true } : next(s, c); }
export async function load(u, c, next) {
  if (u === "stub:cloudflare") return { format: "module", shortCircuit: true, source: "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }" };
  if (u.endsWith(".html")) return { format: "module", shortCircuit: true, source: "export default " + JSON.stringify((await import("node:fs")).readFileSync(new URL(u), "utf8")) };
  if (u.endsWith("/worker.js")) return { format: "module", shortCircuit: true, source: (await import("node:fs")).readFileSync(new URL(u), "utf8") }; return next(u, c); }`;
test("worker: /push/ needs the read key, bodies are small, the alarm sends, and a push that fails never fails an append", { skip: sqlite ? false : "needs node:sqlite" }, async () => {
  register("data:text/javascript," + encodeURIComponent(hooks)); S.timingSafeEqual ??= (a, b) => crypto.timingSafeEqual(a, b);
  const { default: w, Store } = await import("../src/worker.js"), sql = memory(), alarms = [], store = new Store({ storage: { sql, setAlarm: async (ms) => { alarms.push(ms); throw new Error("no"); } } }, {}), env = { POST_KEY: "p", READ_KEY: "r", STORE: { idFromName: (n) => n, get: () => store } }, sent = []; store.alerts.fetcher = async (u, o) => { sent.push(u); return new Response(null, { status: 410 }); };
  const go = (path, key, body, o = {}, e = env) => w.fetch(new Request("https://x" + path, { ...(body !== undefined ? { method: "POST", body } : {}), ...o, headers: { ...(key ? { Authorization: "Bearer " + key } : {}), ...o.headers } }), e), d = device(), sub = JSON.stringify({ endpoint: "https://web.push.apple.com/a", keys: { p256dh: d.pub, auth: d.auth } });
  for (const a of ["key", "subscribe", "unsubscribe", "want", "test", "nope"]) for (const k of ["", "p", "x"]) assert.equal((await go("/push/" + a, k, a === "key" ? undefined : sub)).status, 401); assert.equal((await go("/push/key", "r", undefined, {}, { ...env, READ_KEY: "" })).status, 401);
  for (const [p, b] of [["/push/nope", sub], ["/push/subscribe", undefined], ["/push/key", sub], ["/push/constructor", sub]]) assert.equal((await go(p, "r", b)).status, 404, p);
  assert.equal((await go("/push/subscribe", "r", "x".repeat(4097))).status, 413); const key = await go("/push/key", "r"); assert.equal(key.headers.get("cache-control"), "no-store"); assert.deepEqual(Object.keys(await key.json()), ["key"]); assert.equal((await go("/push/subscribe", "r", sub)).status, 200);
  const ask = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", ...Q("q") }); assert.deepEqual(await (await go("/event", "p", ask)).json(), { stored: 1 }); assert.equal(alarms.length, 1); assert.ok(alarms[0] > Date.now() + 8000); assert.equal(sent.length, 0);
  store.alerts.now = () => Date.now() / 1000 + 30; await store.alarm(); assert.deepEqual(sent, ["https://web.push.apple.com/a"]); assert.equal((await go("/push/want", "r", sub)).status, 404, "gone: removed");
  const all = await (await go("/events", "r")).text(); assert.ok(!all.includes(store.alerts.kv.get("vapid").jwk.d)); store.alerts.run = async () => { throw new Error("x"); }; const log = console.error; console.error = () => {}; await store.alarm(); console.error = log;
  for (const p of ["/chip.webmanifest", "/chip-sw.js", "/chip-icon-180.png"]) assert.equal((await go(p)).status, 200);
  assert.match((await go("/chip")).headers.get("content-security-policy"), /worker-src 'self'/); assert.doesNotMatch((await go("/")).headers.get("content-security-policy"), /worker-src/);
});
test("dev relay: the same endpoints; a push goes to the local receiver", async (t) => {
  const got = [], sink = http.createServer((q, s) => { const c = []; q.on("data", (x) => c.push(x)); q.on("end", () => { got.push([q.headers["x-endpoint"], Buffer.concat(c)]); s.writeHead(201); s.end(); }); }); await new Promise((ok) => sink.listen(0, "127.0.0.1", ok));
  const port = 21000 + (process.pid * 7) % 30000, base = `http://127.0.0.1:${port}`, p = spawn(process.execPath, [fileURLToPath(new URL("../dev-relay.mjs", import.meta.url)), String(port)], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, PUSH_SINK: `http://127.0.0.1:${sink.address().port}` } });
  t.after(() => { p.kill(); sink.close(); }); await new Promise((ok, no) => { p.stdout.once("data", ok); p.once("exit", () => no(new Error("the dev relay did not start"))); });
  const call = (a, body, key = "x") => fetch(base + "/push/" + a, { method: body ? "POST" : "GET", headers: key ? { Authorization: "Bearer " + key } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }), d = device(), endpoint = "https://web.push.apple.com/dev";
  assert.equal((await call("key", null, "")).status, 401); assert.equal(unb64u((await (await call("key")).json()).key).length, 65); assert.equal((await call("subscribe", { endpoint, keys: { p256dh: d.pub, auth: d.auth } })).status, 200); assert.equal((await call("subscribe", { a: "x".repeat(5000) })).status, 413);
  assert.deepEqual(await (await call("test", { endpoint })).json(), { ok: true, status: 201, reason: "" }); await fetch(base + "/event", { method: "POST", body: JSON.stringify([1, 2, 3].map((i) => ({ hook_event_name: "PostToolUseFailure", session_id: "s", ...B("x" + i, "x" + i) }))) }); for (let i = 0; got.length < 2 && i < 40; i++) await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual(got.map(([u, b]) => [u, JSON.parse(open(b, d.pub, d.d, d.auth)).k]), [[endpoint, "test"], [endpoint, "fails"]]); assert.equal((await fetch(base + "/chip-sw.js")).headers.get("content-security-policy"), "default-src 'none'"); assert.equal((await fetch(base + "/chip.webmanifest")).status, 200);
});

// ---------- the app's files
test("manifest, service worker and icons: headers, sizes, and no key or address in them", async () => {
  const m = JSON.parse(appFile("/chip.webmanifest").body); assert.equal(m.start_url, "/chip"); assert.equal(m.display, "standalone"); assert.deepEqual(m, JSON.parse(JSON.stringify(MANIFEST))); assert.ok(!/key|session|workers\.dev/i.test(JSON.stringify(m) + "")); assert.equal(appFile("/chip.webmanifest").headers["Content-Type"], "application/manifest+json");
  for (const p of [...m.icons.map((i) => i.src), "/chip-icon-180.png"]) { const f = appFile(p), b = Buffer.from(f.body), n = +p.match(/\d+/)[0]; assert.equal(b.toString("latin1", 1, 4), "PNG"); assert.equal(b.readUInt32BE(16), n); assert.equal(b.readUInt32BE(20), n); assert.ok(b.length < 10_000); assert.equal(f.headers["Content-Type"], "image/png"); }
  const sw = appFile("/chip-sw.js"); assert.match(sw.headers["Content-Type"], /^text\/javascript/); assert.equal(sw.headers["Content-Security-Policy"], "default-src 'none'"); for (const p of ["/chip-icon-7.png", "/chip-icon-constructor.png", "/x"]) assert.equal(appFile(p), null);
  assert.ok(!/fetch|caches|localStorage|Authorization|importScripts/.test(SW)); assert.match(await cspFor("<script>navigator.serviceWorker.register('/x')</script>"), /; worker-src 'self'$/); assert.doesNotMatch(await cspFor("<script>1</script>"), /worker-src/);
});
test("service worker: always shows something; a tap goes to the session, in an open page or a new one", async () => {
  const on = {}, shown = [], opened = [], posted = []; let list = []; const self = { addEventListener: (k, f) => (on[k] = f), skipWaiting() {}, registration: { showNotification: async (t, o) => shown.push([t, o]) }, clients: { matchAll: async () => list, openWindow: async (u) => opened.push(u) } };
  vm.runInNewContext(SW, { self, URL, encodeURIComponent, String }); const ev = async (k, e) => { let p; on[k]({ ...e, waitUntil: (x) => (p = x) }); await p; }, tap = (s) => ev("notificationclick", { notification: { close() {}, data: { s } } });
  await ev("push", { data: { json: () => ({ t: "Claude needs permission", k: "perm", s: "abcdef-123" }) } }); await ev("push", { data: null }); await ev("push", { data: { json: () => ({ t: 5, s: "../../x?<b>" }) } });
  assert.deepEqual(shown.map((x) => x[1].body), ["Claude needs permission · session abcdef", "Claude needs you", "Claude needs you"]); assert.equal(shown[0][1].tag, "perm|abcdef-123");
  await tap("abcdef-123"); await tap(""); assert.deepEqual(opened, ["/chip?session=abcdef-123", "/chip"]); list = [{ url: "https://x/other" }, { url: "https://x/chip", focus: async () => {}, postMessage: (m) => posted.push(m.session) }]; await tap("s2"); assert.deepEqual(posted, ["s2"]); assert.equal(opened.length, 2);
  list = [{ url: "https://x/chip", focus: async () => { throw new Error("no"); } }]; await tap("s3"); assert.equal(opened[2], "/chip?session=s3");
});
