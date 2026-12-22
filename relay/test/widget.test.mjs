// The iPhone widget (widget/claude-brain.js): its counting, its states, and what it does with the read key.
import test from "node:test";
import assert from "node:assert/strict";
import { run, texts } from "./widget-fakes.mjs";
import { load } from "./harness.mjs";

const URL0 = "https://relay.example.dev", T = 1_800_000_000, CACHE = "/lib/claude-brain-widget.json";
const ready = () => ({ "claude-brain.url": URL0, "claude-brain.key": "k1" });
const { api } = await run();
const play = (list, id = "s1") => { const c = api.newCache(URL0); for (const [ts, name, x] of list) api.step(c, { ts: T + ts, event: { hook_event_name: name, session_id: id, cwd: "/home/me/app", ...x } }); return c; };
const state = (list, at) => { const c = play(list); return api.stateOf(c.sessions.s1, T + at).id; };
const relay = (events, size = 1e9) => async (url) => { const q = new URL(url).searchParams, since = +q.get("since"), limit = Math.min(size, +q.get("limit")), page = events.slice(since, since + limit); return { status: 200, text: JSON.stringify({ events: page, next: since + page.length, more: page.length === limit }) }; };
const usage = (id, x) => ["Usage", { message_id: id, model: "claude-opus-5-5", input: 1000, output: 100, cache_read: 50_000, ...x }];

test("the price table is the viewer's", () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(api.PRICES), plain(load().get("PRICES")));
});

test("tokens, cost and context: per session, a repeated message counts once, a subagent leaves the context alone", () => {
  const c = play([[0, ...usage("a")], [1, ...usage("a")], [2, ...usage("b", { agent_id: "x", input: 9 })], [3, ...usage("c", { model: "<synthetic>" })]]), s = c.sessions.s1;
  assert.equal(s.tokens, 51_100 + 50_109); assert.equal(s.ctx, 51_000);
  assert.ok(Math.abs(s.cost - (1000 * 4 + 100 * 20 + 50_000 * .2 + 9 * 4 + 100 * 20 + 50_000 * .2) / 1e6) < 1e-12);
  assert.equal(api.windowOf(s), 200000); assert.equal(api.windowOf({ model: "claude-opus-5-5[1m]", peak: 0 }), 1e6); assert.equal(api.windowOf({ model: "x", peak: 200001 }), 1e6);
});

test("states: working, waiting, finished, quiet, ended, limit", () => {
  const go = [0, "UserPromptSubmit", {}], pre = (t, tool, x) => [t, "PreToolUse", { tool_name: tool, ...x }], post = (t, tool) => [t, "PostToolUse", { tool_name: tool }], ask = (t) => [t, "PermissionRequest", { tool_name: "Bash" }];
  assert.equal(state([go], 5), "working"); assert.equal(state([go], 3600), "quiet"); assert.equal(state([go, [9, "Stop"]], 10), "done"); assert.equal(state([go, [9, "SessionEnd"]], 10), "ended");
  assert.equal(state([go, pre(1, "AskUserQuestion")], 2), "waiting"); assert.equal(state([go, pre(1, "AskUserQuestion"), post(9, "AskUserQuestion")], 10), "working");
  assert.equal(state([go, pre(1, "Bash"), ask(2)], 5), "working", "an answered request is quick"); assert.equal(state([go, pre(1, "Bash"), ask(2)], 60), "waiting"); assert.equal(state([go, pre(1, "Bash"), ask(2), post(30, "Bash")], 60), "working");
  assert.equal(state([go, ask(2), [8, "Notification", { notification_type: "permission_prompt" }]], 9), "waiting"); assert.equal(state([go, [9, "Stop"], [70, "Notification", { notification_type: "idle_prompt" }]], 71), "done");
  assert.equal(state([go, [5, "Limit"]], 6), "limit"); assert.equal(state([go, [5, "Limit"], [9, ...usage("a")]], 10), "working");
  assert.equal(state([[9, "Stop"], go], 10), "done", "late events don't turn time back");
});

test("the session that needs you comes first", () => {
  const c = play([[50, "UserPromptSubmit"]], "busy"); for (const [ts, k, x] of [[0, "UserPromptSubmit"], [1, "PreToolUse", { tool_name: "AskUserQuestion" }]]) api.step(c, { ts: T + ts, event: { hook_event_name: k, session_id: "asks", ...x } });
  assert.deepEqual([...api.listOf(c, T + 51)].map((s) => s.id), ["asks", "busy"]);
});

const EVENTS = Array.from({ length: 400 }, (_, i) => ({ seq: i + 1, ts: T + i, event: { session_id: "s1", cwd: "/r/app", hook_event_name: i ? "Usage" : "UserPromptSubmit", prompt: "SECRET WORDS", message_id: "m" + i, model: "claude-opus-5-5", output: 10 } }));
test("reads in pages, goes on where it ended, and keeps no words", async () => {
  const disk = {}, a = await run({ keychain: ready(), disk, fetcher: relay(EVENTS), now: T + 400 });
  assert.deepEqual(a.requests.map((r) => r.url.split("since=")[1]), ["0&limit=150", "150&limit=150", "300&limit=150"]);
  assert.equal(JSON.parse(disk[CACHE]).sessions.s1.tokens, 3990); assert.ok(!disk[CACHE].includes("SECRET")); assert.ok(!disk[CACHE].includes("k1"));
  const b = await run({ keychain: ready(), disk, fetcher: relay(EVENTS), now: T + 401 }); assert.equal(b.requests.length, 1); assert.equal(JSON.parse(disk[CACHE]).sessions.s1.tokens, 3990);
});

test("every size draws in every state, and shows no words or key", async () => {
  const cases = { none: [[], 200], one: [EVENTS, 200], refused: [EVENTS, 401], broken: [EVENTS, 500] };
  for (const family of ["small", "medium", "large", "extraLarge", "extraLargePortrait", "accessoryInline", "accessoryCircular", "accessoryRectangular"]) for (const [name, [events, status]] of Object.entries(cases)) {
    const r = await run({ family, keychain: ready(), now: T + 400, fetcher: async (u) => ({ ...(await relay(events)(u)), status }) }), all = texts(r.widget).join(" ");
    assert.ok(all.length > 0, family + " " + name); assert.ok(!/SECRET|k1|undefined|NaN|null/.test(all + r.widget.url), all);
    if (status !== 200) assert.match(all, /Key refused|Relay error 500/);
  }
});

test("offline keeps the last numbers and says so", async () => {
  const disk = {}; await run({ keychain: ready(), disk, fetcher: relay(EVENTS), now: T + 400 });
  const r = await run({ keychain: ready(), disk, now: T + 500, fetcher: async () => { throw new Error("offline"); } }), all = texts(r.widget).join(" "); assert.match(all, /Offline/); assert.match(all, /app/);
});

test("setup: a whole link works, http does not, and a saved key never goes to another address", async () => {
  assert.deepEqual({ ...api.parseRelay(" https://A.example.dev/chip#key=ab%2Bc ") }, { url: "https://a.example.dev", key: "ab+c" }); assert.deepEqual({ ...api.parseRelay("a.example.dev/#key=q") }, { url: "https://a.example.dev", key: "q" }); assert.equal(api.parseRelay("hello"), null); assert.equal(api.parseRelay("user@evil.dev"), null); assert.equal(api.parseRelay("http://a.example.dev"), null); assert.equal(api.parseRelay("https://user@evil.dev"), null);
  const keychain = {}; await run({ keychain, inWidget: false, answers: [{ button: 0, text: [URL0 + "/#key=zz", ""] }] }); assert.deepEqual(keychain, { "claude-brain.url": URL0, "claude-brain.key": "zz" });
  await run({ keychain, inWidget: false, answers: [{ button: 3 }, { button: 0, text: ["https://other.dev", ""] }] }); assert.equal(keychain["claude-brain.url"], URL0);
  const r = await run({}); assert.match(texts(r.widget).join(" "), /Set up/); assert.equal(r.requests.length, 0);
});
