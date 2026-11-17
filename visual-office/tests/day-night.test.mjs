import assert from "node:assert/strict";
import { test } from "node:test";
import { clockMinutes, mixColor, skyAt } from "../src/day-night.ts";

test("daylight is untouched, windows are bright and lamps are off at noon", () => {
  assert.deepEqual(skyAt(12 * 60), { grade: 0xffffff, window: 1, lamp: 0 });
});

test("night is dark blue with dark windows and lit lamps; the day wraps around midnight", () => {
  const night = skyAt(23 * 60);
  assert.equal(night.window, 0);
  assert.equal(night.lamp, 1);
  assert.ok(((night.grade >> 16) & 0xff) < 0xa0, "red channel is pulled down");
  assert.deepEqual(skyAt(-60), night);
  assert.deepEqual(skyAt(24 * 60 + 23 * 60), night);
});

test("dusk is warmer than noon and lamps come on gradually", () => {
  const dusk = skyAt(18 * 60 + 40);
  assert.ok(dusk.grade !== 0xffffff && (dusk.grade >> 16) > (dusk.grade & 0xff), "warm: red above blue");
  assert.ok(dusk.lamp > 0.3 && dusk.lamp < 1);
  assert.ok(dusk.window > 0 && dusk.window < 1);
});

test("the test clock pins the time; invalid values fall back to GMT+7 and ignore the machine zone", () => {
  const now = new Date("2026-11-14T02:05:00Z"); // 09:05 in Bangkok
  assert.equal(clockMinutes("?clock=21:30", now), 21 * 60 + 30);
  assert.equal(clockMinutes("?clock=7:05", now), 7 * 60 + 5);
  // A machine-local shortcut (getHours/getMinutes) must not be used; Intl timeZone owns the conversion.
  now.getHours = () => 0;
  now.getMinutes = () => 0;
  for (const bad of ["?clock=25:00", "?clock=12:60", "?clock=noon", "", "?other=1"]) assert.equal(clockMinutes(bad, now), 9 * 60 + 5);
  assert.equal(clockMinutes("", new Date("2026-11-14T17:00:00Z")), 0, "midnight in Bangkok");
  assert.equal(clockMinutes("", new Date("2026-11-14T16:59:00Z")), 23 * 60 + 59);
  assert.equal(mixColor(0x000000, 0xffffff, 0.5), 0x808080);
});
