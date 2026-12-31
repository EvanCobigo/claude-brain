import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

function open(storage, more = {}) {
  const D = load({ more: { localStorage: storage, ...more } });
  const office = D.get("({ OFFICE_SETTINGS, officeOptions, officeSettingsChange, officeSettingsReset, officeSettingAdjust, OFF, SOUND, SPEED })");
  return { ...D, ...office };
}

function device(entries = []) {
  const values = new Map(entries);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

function change(office, key, direction) {
  office.officeSettingsChange(office.OFFICE_SETTINGS.find((row) => row[1] === key), direction);
}

test("every setting applies immediately, survives reopening, and resets with just its group", () => {
  const storage = device();
  const first = open(storage);
  const rows = [...first.OFFICE_SETTINGS], keys = new Set();
  const changed = new Map();
  for (const row of rows) {
    const [group, key, name, , fallback] = row;
    assert.ok(group && key && name, key);
    assert.ok(!keys.has(key), key);
    keys.add(key);
    assert.equal(first.officeOptions[key], fallback, key);
    const direction = first.officeSettingAdjust(row, fallback, 1) === fallback ? -1 : 1;
    change(first, key, direction);
    const actual = first.officeOptions[key];
    assert.notEqual(actual, fallback, key);
    changed.set(key, actual);
  }

  const reloaded = open(storage);
  for (const [key, value] of changed) assert.equal(reloaded.officeOptions[key], value, key);

  const reset = new Set();
  for (const group of new Set(rows.map((row) => row[0]))) {
    reloaded.officeSettingsReset(group);
    reset.add(group);
    for (const [name, key, , , fallback] of rows) {
      assert.equal(reloaded.officeOptions[key], reset.has(name) ? fallback : changed.get(key), key);
    }
  }

  const afterReset = open(storage);
  for (const [, key, , , fallback] of rows) assert.equal(afterReset.officeOptions[key], fallback, key);
});

test("saved choices are validated, with device defaults and migration for the old buttons", () => {
  const saved = device([
    ["cbOfficePBR", "0"], ["cbSound", "0"], ["cbSpeed", "1"],
    ["cbOfficeSettings", '{"quality":"Invalid","resolution":0,"master":"invalid","fov":0.95,"fissures":100}'],
  ]);
  const old = open(saved);
  assert.equal(old.officeOptions.pbr, false);
  assert.equal(old.officeOptions.sound, false);
  assert.equal(old.officeOptions.speed, true);
  assert.equal(old.officeOptions.quality, "Auto");
  assert.equal(old.officeOptions.resolution, .5);
  assert.equal(old.officeOptions.master, 1);
  assert.equal(old.officeOptions.fissures, .05);
  assert.equal(old.officeOptions.fov, .95);
  old.officeSettingsReset("Graphics");
  old.officeSettingsReset("Sound");
  const reset = open(saved);
  assert.equal(reset.officeOptions.pbr, true);
  assert.equal(reset.officeOptions.sound, true);
  assert.equal(reset.officeOptions.speed, false);
  const phone = open(device(), { window: { matchMedia: () => ({ matches: false }), navigator: { userAgent: "iPhone" } } });
  assert.equal(phone.officeOptions.pbr, false);
});

test("blocked writes leave the current office settings live", () => {
  const blocked = device();
  blocked.setItem = () => { throw new Error("Storage is blocked"); };
  const office = open(blocked);
  change(office, "quality", 1);
  assert.equal(office.officeOptions.quality, "Low");
  office.officeSettingsReset("Graphics");
  assert.equal(office.officeOptions.quality, "Auto");
  assert.equal(open(blocked).officeOptions.quality, "Auto");
});

test("presets, frame cap, and fog distance take effect without replacing corner culling", () => {
  const office = open(device());
  const g = office.get("({ officeQuality, officeFrameLimit, officeDistance, officeNearBox, hazePace, officeSight })");
  assert.equal(g.officeQuality(), undefined);
  change(office, "quality", 1);
  const low = g.officeQuality();
  change(office, "quality", 1);
  assert.ok(g.officeQuality().pixels > low.pixels);
  change(office, "quality", 1);
  assert.equal(g.officeQuality().pixels, 1);
  assert.equal(g.officeQuality().haze, 0);
  change(office, "fps", 1);
  assert.equal(g.officeFrameLimit(10), 1000 / 24);
  assert.equal(g.officeFrameLimit(250), 250);
  change(office, "distance", -1);
  assert.equal(g.officeDistance(false), 0);
  const distance = g.officeDistance(true), eye = [0, 1.6, 0];
  assert.equal(g.officeNearBox([distance - 1, -3, distance + 40, 3], eye, distance), true);
  assert.equal(g.officeNearBox([distance + 1, -3, distance + 40, 3], eye, distance), false);
  const pace = { step: 0, mean: 33, how: 0, t: 0, back: 0 };
  for (let i = 0; i < 100; i++) g.hazePace(pace, 60);
  assert.ok(pace.step > 0);
  const reduced = pace.step;
  for (let i = 0; i < 400; i++) g.hazePace(pace, i % 2 ? 33 : 60);
  assert.ok(pace.step >= reduced);
  assert.equal(typeof g.officeSight, "function");
});

test("walking controls change the live camera and reduced motion stops racing clocks", () => {
  const office = open(device());
  const g = office.get("({ officeTurn, officeCam, turnFast, riftLot, officeCalm, officeNoFlicker })");
  const walk = office.OFF.walk = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bob: .1 };
  const camera = () => g.officeCam(null, 800, 600);
  const original = camera();
  change(office, "fov", 1);
  assert.ok(camera().K < original.K);
  g.officeTurn(1, 1, .1);
  const pitch = walk.pitch;
  change(office, "invert", 1);
  change(office, "look", 1);
  g.officeTurn(1, 1, .1);
  assert.ok(walk.pitch > pitch);
  change(office, "head", -1);
  assert.ok(camera().y < original.y);

  const W = { reds: new Map([["session", 10]]) };
  const fast = g.turnFast(W, "session", 11);
  assert.ok(fast > 0);
  change(office, "turnStrength", -1);
  assert.ok(g.turnFast(W, "session", 11) < fast);
  change(office, "motion", 1);
  assert.equal(g.officeCalm(), true);
  assert.equal(g.officeNoFlicker(), true);
  assert.equal(g.turnFast(W, "session", 11), 0);
  assert.equal(camera().y, original.y - walk.bob);
  office.officeSettingsReset("Comfort");
  change(office, "noFlicker", 1);
  assert.equal(g.officeNoFlicker(), true);
  assert.equal(g.officeCalm(), false);
  change(office, "turn", -1);
  assert.equal(g.turnFast(W, "session", 11), 0);
  change(office, "fissures", -1);
  for (let i = 0; i < 200; i++) assert.equal(g.riftLot("person-" + i), false);
});

test("running subagents and the boss stay visible at the lowest people setting", () => {
  const office = open(device());
  const drawPerson = office.get("officeDrawPerson");
  const crowd = { left: 0 };
  assert.equal(drawPerson({ role: "temp" }, crowd), false);
  assert.equal(drawPerson({ role: "sub", live: true }, crowd), true);
  assert.equal(drawPerson({ boss: true }, crowd), true);
  assert.equal(drawPerson({ role: "temp" }, null), true);
});

test("staff volume combines with the sound channel and the overlay responds immediately", () => {
  const office = open(device());
  for (const [setting, sample, other] of [
    ["typing", "down", "page"], ["pages", "page", "step"],
    ["footsteps", "step", "down"], ["phones", "pager", "ding"],
    ["elevator", "doors", "till"], ["bell", "ding", "buzz"],
    ["register", "till", "open"], ["grainSound", "buzz", "page"],
    ["effects", "open", "till"],
  ]) {
    change(office, setting, -1);
    assert.equal(office.SOUND.gainFor(sample), .9, setting);
    assert.equal(office.SOUND.gainFor(other), 1, setting);
    office.officeSettingsReset("Sound");
  }

  change(office, "employees", -1);
  change(office, "typing", -1);
  assert.equal(office.SOUND.gainFor("down", true), .81);
  assert.equal(office.SOUND.gainFor("down"), .9);
  change(office, "sound", -1);
  assert.equal(office.SOUND.on, false);
  office.officeSettingsReset("Sound");
  assert.equal(office.SOUND.on, true);
  change(office, "speed", 1);
  assert.equal(office.SPEED.on, true);
  office.officeSettingsReset("Graphics");
  assert.equal(office.SPEED.on, false);
});

test("unchanged shader controls keep the default rendering path", () => {
  const office = open(device()), custom = office.get("officeCustomShader");
  assert.equal(custom(0), false);
  assert.equal(custom(8), true);
  for (const key of ["vignette", "grade", "grain", "occlusion", "shadows", "glow", "scan"]) {
    change(office, key, -1);
    assert.equal(custom(0), true, key);
    office.officeSettingsReset(key === "glow" || key === "scan" ? "Office" : "Graphics");
    assert.equal(custom(0), false, key);
  }
});
