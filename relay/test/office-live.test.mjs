import test from "node:test";
import assert from "node:assert/strict";
import { office } from "./office-card.mjs";

function live(subs = 0) {
  const o = office({ many: 1, subs });
  Object.assign(o.V.get("officeOptions"), { fissures: 0, breakChance: 0 });
  const men = () => [...o.g.OFF.world.men.values()];
  const end = id => {
    o.say(id, "SessionEnd", { reason: "other" });
    o.g.sessions.get(id).ended = o.M.wall - 5;
  };
  return { ...o, men, end, run: seconds => o.draw(seconds * 10, 100) };
}

test("late arrivals unpack at their own desks after the live rebuild", () => {
  const { run, say, men } = live();
  run(60);
  for (let i = 0; i < 12; i++) {
    say("s0", "SubagentStart", { agent_id: "late" + i, agent_type: "Explore" });
    run(2);
  }
  run(156);
  assert.equal(men().filter(p => p.role === "sub" && p.there && p.at?.r?.id === "desk" && !p.carry).length, 12);
});

test("departures leave the tray free for the next prompt", () => {
  const { run, end, men, add } = live(12);
  run(200);
  end("s0");
  run(5);
  add("next", "/w/repo0", 0);
  run(60);
  assert.ok(men().some(p => p.sid === "next" && p.boss && p.there && p.at?.r?.id === "boss"));
  run(170);
  assert.equal(men().filter(p => p.sid === "s0").length, 0);
});

test("a full shift leaves through the hatch before closing", () => {
  const { run, end, men, g, V } = live(15);
  const onDeck = V.get("onDeck");
  run(90);
  const count = men().length, gone = new Set();
  assert.ok(count >= 25);
  end("s0");
  for (let i = 0; i < 2390 && men().length; i++) {
    run(.1);
    const trap = g.OFF.world.trap;
    if (trap?.open > .5) {
      gone.add(trap.key);
      assert.ok(!men().some(p => p.key !== trap.key && onDeck(g.OFF.plan, p)));
    }
  }
  assert.equal(gone.size, count, JSON.stringify(men().slice(0, 3).map(p => [p.key, p.at?.wait, p.slot, p.blocked, p.leg, p.there])));
  assert.equal(men().length, 0);
});
