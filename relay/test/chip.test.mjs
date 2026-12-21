// Tests of the chip view's logic (relay/src/chip.html): its script runs in a vm with a do-nothing DOM.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";

function load() {
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8");
  const src = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "offsetHeight" ? 40 : stub()), apply: () => stub(), set: () => true });
  const ctx = vm.createContext({ document: { getElementById: stub, createElement: stub, body: stub(), documentElement: stub(), activeElement: null }, location: { hash: "", search: "", pathname: "/chip" }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, addEventListener() {}, setTimeout() {}, setInterval() {}, requestAnimationFrame() {}, performance: { now: () => 0 },
    URLSearchParams, URL, Date, Math, console, fetch: async () => ({}) });
  const api = vm.runInContext(src + "\n;({ targets, route, packets, apply, newModel, price, DIST, CHIP, MODS, hitFiles, zoomAt, goInside, proj, depth, moveCam, cam, aim, setP, get inside() { return inside; }, get P() { return P; }, now: () => now, get M() { return M; }, set M(m) { M = m; } })", ctx);
  return api;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const C = load();
const pre = (tool_name, tool_input, extra = {}) => ({ ts: 1000, event: { hook_event_name: "PreToolUse", tool_name, tool_input, session_id: "s", cwd: "/r", ...extra } });

test("Read and Edit go straight to a file block, no tool block", () => {
  assert.deepEqual(plain(C.targets({ tool_name: "Read", tool_input: { file_path: "/r/src/a.rs" } }, "/r").map((t) => [t.d, t.key, t.op])), [["files", "f:/r/src/a.rs", "read"]]);
  assert.equal(C.targets({ tool_name: "Edit", tool_input: { file_path: "/r/b.rs" } }, "/r")[0].op, "write");
});
test("a command names its tool block, flags and the files on its line", () => {
  const t = C.targets({ tool_name: "Bash", tool_input: { command: "sed -i s/a/b/ src/x.rs && cargo test --quiet" } }, "/r");
  assert.deepEqual(plain(t.map((x) => [x.d, x.label, x.op])), [["shell", "sed", "tool"], ["files", "x.rs", "write"], ["shell", "cargo", "tool"]]);
  assert.deepEqual(plain([...t[2].flags]), ["--quiet"]);
  assert.equal(t[1].key, "f:/r/src/x.rs");
  assert.equal(C.targets({ tool_name: "Bash", tool_input: { command: "cat README.md" } }, "/r")[1].op, "read");
});
test("search, web, connectors, skills and you-tools find their districts", () => {
  assert.equal(C.targets({ tool_name: "Grep", tool_input: { pattern: "x" } })[0].d, "search");
  assert.equal(C.targets({ tool_name: "WebFetch", tool_input: { url: "https://docs.rs/a" } })[0].label, "docs.rs");
  assert.equal(C.targets({ tool_name: "mcp__github__get_issue", tool_input: {} })[0].label, "get_issue");
  assert.equal(C.targets({ tool_name: "Skill", tool_input: { skill: "simplify" } })[0].d, "skill");
  assert.equal(C.targets({ tool_name: "TodoWrite", tool_input: { todos: [] } })[0].d, "you");
  assert.equal(C.targets({ tool_name: "Task", tool_input: {} }).length, 0);
});
test("routes are right-angled with 45° chamfers and end on the target", () => {
  const b = { u: .5, v: .3 }, r = C.route(C.CHIP, b, 0, true), last = r[r.length - 1];
  assert.deepEqual(plain(last), [.5, .3]);
  for (let i = 1; i < r.length; i++) { const du = Math.abs(r[i][0] - r[i - 1][0]), dv = Math.abs(r[i][1] - r[i - 1][1]); assert.ok(du < 1e-9 || dv < 1e-9 || Math.abs(du - dv) < 1e-9, "axis or 45°"); }
  assert.ok(Math.abs(r[0][0]) >= .14 - 1e-9 || Math.abs(r[0][1]) >= .14 - 1e-9, "leaves from the chip's edge");
});
test("phrase packets hold 2 to 5 words", () => {
  const p = C.packets("one two three four five six seven eight nine ten eleven twelve");
  assert.equal(p.reduce((a, b) => a + b, 0), 12); for (const n of p.slice(0, -1)) assert.ok(n >= 2 && n <= 5);
});
test("counts are per session and usage is deduplicated by message id", () => {
  C.M = C.newModel("s");
  const u = { ts: 1, event: { hook_event_name: "Usage", message_id: "m1", model: "claude-opus-5-5", input: 1000, output: 1000, cache_read: 9000 } };
  C.apply(u, false); C.apply(u, false);
  assert.equal(C.M.tokens, 11000);
  assert.ok(Math.abs(C.M.cost - (1000 * 4 + 1000 * 20 + 9000 * .2) / 1e6) < 1e-12);
  assert.equal(C.M.ctx, 10000);
  assert.equal(C.M.cache[0].share, .9);
});
test("blocks keep their last five actions, uses and read/write counts; a failure burns the block", () => {
  C.M = C.newModel("s");
  for (let i = 0; i < 7; i++) C.apply(pre("Read", { file_path: "/r/a.rs" }, { tool_use_id: "t" + i }), false);
  C.apply(pre("Edit", { file_path: "/r/a.rs" }, { tool_use_id: "e" }), false);
  const b = C.M.blocks.get("f:/r/a.rs");
  assert.equal(b.uses, 8); assert.equal(b.reads, 7); assert.equal(b.writes, 1); assert.equal(b.hist.length, 5);
  C.apply({ ts: 1001, event: { hook_event_name: "PostToolUseFailure", tool_use_id: "e", error: "boom" } }, false);
  assert.equal(b.burn, 1001);
});
test("subagents get their own small chip; prompts and replies go to the transcript", () => {
  C.M = C.newModel("s");
  C.apply({ ts: 1, event: { hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "Explore" } }, false);
  C.apply(pre("Grep", { pattern: "x" }, { agent_id: "a1" }), false);
  C.apply({ ts: 2, event: { hook_event_name: "SubagentStop", agent_id: "a1" } }, false);
  const s = C.M.subs.get("a1"); assert.equal(s.kind, "Explore"); assert.equal(s.done, 2); assert.ok(s.hist.some((h) => /Grep/.test(h[1])));
  C.apply({ ts: 3, event: { hook_event_name: "UserPromptSubmit", prompt: "hi there" } }, false);
  C.apply({ ts: 4, event: { hook_event_name: "Typed", text: "hello back" } }, false);
  assert.deepEqual(plain(C.M.log.map((m) => m.who)), ["you", "cl"]);
});
test("a district past its cap drops its least recently used block", () => {
  C.M = C.newModel("s");
  const cap = C.DIST.mcp.cells.length;
  for (let i = 0; i <= cap; i++) C.apply({ ts: 10 + i, event: { hook_event_name: "PreToolUse", tool_name: "mcp__x__t" + i, tool_input: {} } }, false);
  const mcp = [...C.M.blocks.values()].filter((b) => b.d.id === "mcp");
  assert.equal(mcp.length, C.DIST.mcp.cells.length); assert.ok(!C.M.blocks.has("t:mcp:mcp__x__t0"));
});
test("the chip page runs under the relay's hash-based CSP: one inline script, no inline handlers, no src scripts", async () => {
  const { inlineScripts, cspFor } = await import("../src/csp.mjs");
  const html = fs.readFileSync(new URL("../src/chip.html", import.meta.url), "utf8");
  assert.equal(inlineScripts(html).length, 1);
  assert.ok(!/<script[^>]*\bsrc=/i.test(html));
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<script>[\s\S]*<\/script>/, "")), "no inline event handler attributes");
  assert.ok(!/\son[a-z]+=["']/i.test(inlineScripts(html)[0].match(/`[^`]*`/g)?.join("") || ""), "no handlers in generated HTML");
  assert.match(await cspFor(html), /script-src 'sha256-[A-Za-z0-9+/=]+'/);
});
