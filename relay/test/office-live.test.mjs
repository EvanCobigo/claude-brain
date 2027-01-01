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
