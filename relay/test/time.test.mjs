// every time on a page is standard time, "6:48 PM", in the reader's own zone
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = (f) => readFileSync(new URL("../src/" + f, import.meta.url), "utf8");
const line = (src, start) => src.split("\n").find((l) => l.startsWith(start));
const at = new Date(2026, 0, 5, 18, 48, 7).getTime() / 1000, early = new Date(2026, 0, 5, 0, 5, 0).getTime() / 1000;

test("viewer clocks say 6:48 PM", () => {
  const src = page("viewer.html"), M = new Function(line(src, "const clockOf =") + line(src, "const hhmm = clockOf") + "return { hhmm, hhmmss };")();
  assert.equal(M.hhmm(at), "6:48 PM");
  assert.equal(M.hhmmss(at), "6:48:07 PM");
  assert.equal(M.hhmm(early), "12:05 AM");
});

test("chip clocks say 6:48 PM", () => {
  const M = new Function(line(page("chip.html"), "const clockFmt =") + "return { hhmm };")();
  assert.equal(M.hhmm(at, true), "6:48 PM");
  assert.equal(M.hhmm(at), "6:48:07 PM");
});

test("no page formats a 24-hour time", () => {
  for (const f of ["viewer.html", "chip.html"]) assert.doesNotMatch(page(f), /hour12: false|hourCycle: "h2|toLocaleTimeString\(|getHours\(\)\)\.padStart|two\(d\.getHours/);
});
