import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fresh, step } from "../src/memory.mjs";

const D = load();
const g = D.get("({ delegation, sessOf, take, officePlaces, officeSlots, officeList, officeState, ROOM_NAME, whoIs, termHtml, OFF, contextOf, usageSamples, windowAt, costText, noteUsd, aiName })");
const now = Date.now() / 1000;
function session(id, ai, model) {
  const s = g.sessOf(id), note = fresh(id);
  for (const [hook_event_name, fields] of [
    ["SessionStart", { source: "startup" }], ["UserPromptSubmit", { prompt: "Sort sample books" }],
    ["Usage", { input: 1000, output: 100, model, message_id: id }],
  ]) {
    const row = { ts: now, event: { session_id: id, cwd: "/sim/books", ai, hook_event_name, ...fields } };
    g.take(s, row);
    step(note, now, JSON.stringify(row));
  }
  s.state = D.api.build(s);
  return { s, d: g.officeState(s, now), note };
}

test("one repository, separate names, prices, context and limits, including before loading events", () => {
  const a = session("a", undefined, "claude-sonnet-4"), b = session("b", "chatgpt", "gpt-demo");
  const places = g.officePlaces(), list = g.officeList([a.s, b.s]);
  g.officeSlots(places, list);
  assert.equal(places.repos.length, 1);
  assert.equal(places.at.size, 2);
  g.OFF.offices = [a,b];
  for (const [{ s, d }, name] of [[a,"Claude"], [b,"ChatGPT"]]) {
    assert.equal(g.ROOM_NAME({ id: "boss" }, null, d), name.toUpperCase());
    assert.equal(g.whoIs(s.state, "main"), name);
    assert.equal(g.delegation(s.state, now).main.kind, name);
    const u = { sid: s.id, kind: "screen" };
    assert.match(g.termHtml({ first: u, u, back: [] }, now).bar, new RegExp(name.toUpperCase()));
    assert.equal(s.state.usage.get("main").tokens, 1100);
  }
  assert.equal(a.s.state.total, .0045);
  assert.equal(b.s.state.total, 0);
  assert.equal(g.costText(b.d, b.d.usd), "cost not known");
  assert.equal(g.contextOf(a.s.state).win, 200000);
  assert.equal(g.contextOf(b.s.state).win, null);
  assert.equal(g.windowAt(now), 1100);
  assert.equal(b.note.h.ai, "chatgpt");
  assert.equal(g.usageSamples({ note: b.note.h }).length, 0);
  assert.equal(g.noteUsd(b.note.b), 0);
});

test("unrecognized providers get a neutral label and no Claude estimates", () => {
  const { s, d } = session("c", "other", "mystery");
  assert.equal(g.aiName(d), "AI");
  assert.equal(g.costText(d, d.usd), "cost not known");
  assert.equal(g.usageSamples(s).length, 0);
});
