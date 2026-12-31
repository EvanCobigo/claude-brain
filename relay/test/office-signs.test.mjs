import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";
import { fights } from "./mesh.mjs";

const D = load();
const g = D.get("({ OFFICE, OFF, officeOptions, officePlan, officeShell, officeSigns, officeGuide, loopDelta, officeLift, liftAt, officeWorld, officeWalkStep, liftProgress, shaper, wallBounds, frameAt })");
const stride = 12;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

function building(count) {
  const homes = Array.from({ length: count }, (_, i) => ({
    key: `project-${i}`, name: `Project ${i} with a long descriptive name`, at: [i],
  }));
  const sessions = homes.flatMap(({ key }, i) => Array.from({ length: i < 2 ? 2 : 1 }, (_, k) => ({
    id: `${key}-${k}`, repo: key, k, n: i * 2 + k, desks: 2, more: {},
  })));
  return g.officePlan(sessions, homes);
}

for (const count of [1, 2, 4, 8, 12]) test(`signs for ${count} projects`, () => {
  const P = building(count), { directory, arrows } = g.officeGuide(P);
  assert.equal(directory.length, count);
  assert.equal(new Set(directory.map(row => row.project)).size, count);
  for (const dir of [-1, 1]) {
    const entries = directory.filter(row => row.dir === dir);
    assert.ok(entries.every((row, i) => !i || row.dist >= entries[i - 1].dist));
  }
  const check = row => {
    const { at, dir, to } = row, length = P.loop.length;
    const forward = (to - at + length) % length;
    close(dir === 1 ? forward : length - forward, Math.min(forward, length - forward));
    if (row.kind === "office") {
      const suites = P.suites.filter(S => S.site.repo === row.project);
      assert.ok(suites.some(S => S.door === to));
      close(row.dist, Math.min(...suites.map(S => Math.abs(g.loopDelta(P.loop, at, S.door)))));
    } else assert.equal(to, P.loop.lobby);
  };
  directory.forEach(check);
  assert.equal(arrows.length, 6);
  for (const { rows } of arrows) {
    assert.ok(rows.length <= 4);
    assert.equal(rows.at(-1).kind, "lobby");
    assert.ok(rows.slice(0, -1).every(row => row.dir === -rows.at(-1).dir));
    rows.forEach(check);
  }

  const by = new Map(P.suites.map((S, no) => [S.id, {
    no, project: S.site.name, branch: "feature/really-long-branch-name-that-must-be-shortened", start: 1.7e9, goal: "Look",
  }]));
  g.officeShell(g.shaper(), P);
  const said = [], occupied = [];
  g.officeSigns(g.shaper(), P, { by, desks: new Map(), said, occupied }, false);
  const wayfinding = said.filter(q => q.textSize);
  assert.ok(wayfinding.some(q => q.t.includes("…")));
  for (const { t, textSize } of wayfinding) {
    assert.ok(textSize.every(size => size >= .10), t);
  }
  const { fixed, decor } = occupied[0];
  assert.ok(decor.length > 0);
  const near = (a, b) => a.bounds.every(([lo, hi], i) =>
    Math.max(lo - b.bounds[i][1], b.bounds[i][0] - hi) < .30 - 1e-8);
  for (const item of wayfinding) {
    const itemBounds = g.wallBounds(g.frameAt(item.x, 0, item.z, item.face), item.w, item.h, item.y);
    for (const obstacle of fixed.filter(q => q.kind !== "sign")) {
      assert.ok(!near({ bounds: itemBounds }, obstacle), `${item.t} meets a ${obstacle.kind}`);
    }
    if (item.routes.some(row => row.kind === "lobby")) {
      const lines = item.t.split("   ");
      item.routes.forEach((row, i) => assert.ok(lines[i].startsWith(row.dir === 1 ? "→" : "←")));
    }
  }
  for (const [i, item] of decor.entries()) {
    for (const other of [...fixed, ...decor.slice(0, i)]) {
      assert.ok(!near(item, other), `${item.kind} meets ${other.kind}`);
    }
  }
});

test("the cabin and shaft have no overlapping faces at 50 heights and three door positions", () => {
  const P = building(1), shell = g.shaper(), W = g.officeWorld(), L = g.liftAt(W, P.house.key);
  g.officeShell(shell, P);
  const shaft = [];
  for (let i = 0; i < shell.n * stride; i += 3 * stride) {
    const x = [0, 1, 2].map(j => shell.d[i + j * stride]);
    const z = [0, 1, 2].map(j => shell.d[i + j * stride + 2]);
    if (Math.min(...x) > 1.2 || Math.max(...x) < -1.2 ||
      Math.min(...z) > P.core[3] + .2 || Math.max(...z) < P.core[3] - 2.3) continue;
    shaft.push(...shell.d.subarray(i, i + 3 * stride));
  }
  W.top = P.house.key;
  g.OFF.cut = 1;
  for (let i = 0; i < 50; i++) for (const d of [0, .5, 1]) {
    const y = i / 49;
    Object.assign(L, { y, d0: d, d1: d, phase: "go", to: 1 });
    const now = g.shaper();
    g.officeLift(now, P, W, P.house);
    const corners = new Float32Array(shaft.length + now.n * stride);
    corners.set(shaft);
    corners.set(now.d.subarray(0, now.n * stride), shaft.length);
    // All cabin skin triangles face inward, including the two side walls.
    for (let j = 0; j < now.n * stride; j += 3 * stride) {
      const v = now.d.subarray(j, j + 3 * stride);
      if (v[9] !== 22 || Math.max(v[1], v[13], v[25]) - Math.min(v[1], v[13], v[25]) < 2 ||
        Math.abs(Math.abs(v[0]) - .84) >= 1e-5 ||
        Math.abs(v[0] - v[12]) >= 1e-5 || Math.abs(v[0] - v[24]) >= 1e-5 ||
        Math.abs(v[4]) > .1 || Math.abs(v[5]) > .1) continue;
      const handedness = (v[13] - v[1]) * (v[26] - v[2]) - (v[14] - v[2]) * (v[25] - v[1]);
      assert.ok(handedness * v[0] < 0, "side wall faces the rider");
    }
    const overlap = fights({ d: corners, n: corners.length / stride }, { skip: k => k === 2 || k === 13 });
    assert.equal(overlap.length, 0, `height ${y}, doors ${d} ${JSON.stringify(overlap[0])}`);
  }
});

test("a rider and the cabin light stay steady over adjacent steps", () => {
  const P = building(1), W = g.officeWorld(), L = g.liftAt(W, P.house.key);
  const [x, z] = P.up.f.at(.15, .8);
  g.OFF.world = W;
  g.OFF.cut = 1;
  g.OFF.walk = { x, z, yaw: P.up.f.th, up: false, y: 0, vx: 0, vz: 0, gone: 0 };
  W.top = P.house.key;
  let colors;
  for (let i = 0; i <= 100; i++) {
    L.y = g.liftProgress(i / 100);
    L.phase = i === 100 ? "top" : "go";
    const previous = g.OFF.walk.y;
    g.officeWalkStep(P, .04, i * .04);
    close(g.OFF.walk.x, x);
    close(g.OFF.walk.z, z);
    close(g.OFF.walk.y, L.y * g.OFFICE.up);
    assert.ok(Math.abs(g.OFF.walk.y - previous) < .06);
    assert.equal(g.OFF.walk.up, i === 100);
    const mesh = g.shaper(), next = [];
    g.officeLift(mesh, P, W, P.house);
    for (let j = 0; j < mesh.n * stride; j += stride) {
      if (mesh.d[j + 9] === 22) next.push(...mesh.d.subarray(j + 6, j + 9));
    }
    assert.ok(next.length);
    if (colors) assert.deepEqual(next, colors);
    colors = next;
  }
});
