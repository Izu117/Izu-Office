import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK, DIGIT_SEGMENTS, SEGMENTS, bangkokMinutes, clockPlate, formatClock, formatMinutes } from "../src/wall-clock.ts";

test("formatClock shows GMT+7 wall time in 24 h, zero padded, and never 24:xx", () => {
  for (const [utc, want] of [
    ["2026-11-14T17:30:00Z", "00:30"], // already the next day in Bangkok
    ["2026-11-14T00:05:00Z", "07:05"],
    ["2026-11-14T16:59:00Z", "23:59"],
    ["2026-11-14T17:00:00Z", "00:00"],
  ]) assert.equal(formatClock(new Date(utc)), want, utc);
  for (let hour = 0; hour < 24; hour++) {
    const text = formatClock(new Date(Date.UTC(2026, 10, 14, hour, 0)));
    assert.match(text, /^([01]\d|2[0-3]):[0-5]\d$/);
    assert.ok(!text.startsWith("24"), "midnight is 00:00, never 24:00");
  }
  assert.equal(bangkokMinutes(new Date("2026-11-14T17:30:00Z")), 30);
});

test("formatMinutes wraps the day and always zero pads", () => {
  assert.equal(formatMinutes(0), "00:00");
  assert.equal(formatMinutes(7 * 60 + 5), "07:05");
  assert.equal(formatMinutes(23 * 60 + 59), "23:59");
  assert.equal(formatMinutes(24 * 60), "00:00");
  assert.equal(formatMinutes(-1), "23:59");
});

test("the segment map covers all ten digits and every segment", () => {
  assert.equal(DIGIT_SEGMENTS.length, 10);
  assert.equal(new Set(SEGMENTS).size, 7, "a..g");
  for (const lit of DIGIT_SEGMENTS) {
    assert.equal(new Set(lit).size, lit.length, "no segment twice");
    assert.ok(lit.every((segment) => SEGMENTS.includes(segment)));
  }
  assert.deepEqual([...DIGIT_SEGMENTS[1]].sort(), ["b", "c"]);
  assert.equal(DIGIT_SEGMENTS[8].length, 7);
  for (const segment of SEGMENTS) assert.ok(DIGIT_SEGMENTS.some((lit) => lit.includes(segment)), segment + " is used");
  const signatures = DIGIT_SEGMENTS.map((lit) => [...lit].sort().join(""));
  assert.equal(new Set(signatures).size, 10, "each digit has a distinct face");
});

test("the plate is 58x22 at (700, 56), sheared +0.33 down the wall, with every segment inside it", () => {
  const plate = clockPlate();
  assert.equal(CLOCK.width, 58);
  assert.equal(CLOCK.height, 22);
  assert.equal(CLOCK.slope, 0.33);
  assert.equal(plate.digits.length, 4);
  assert.equal(plate.colon.length, 2);
  const local = (x, y) => [x - CLOCK.x, y - CLOCK.y - CLOCK.slope * (x - CLOCK.x)];
  const inside = (points, limitX, limitY) => {
    for (let index = 0; index < points.length; index += 2) {
      const [x, y] = local(points[index], points[index + 1]);
      assert.ok(Math.abs(x) <= limitX + 1e-9 && Math.abs(y) <= limitY + 1e-9, `inside the plate: ${x},${y}`);
    }
  };
  const innerX = CLOCK.width / 2 - 1, innerY = CLOCK.height / 2 - 1;
  inside(plate.frame, CLOCK.width / 2, CLOCK.height / 2);
  inside(plate.panel, innerX, innerY);
  for (const digit of plate.digits) {
    assert.deepEqual(Object.keys(digit).sort(), [...SEGMENTS].sort());
    for (const segment of SEGMENTS) inside(digit[segment], innerX, innerY);
  }
  for (const dot of plate.colon) inside(dot, innerX, innerY);
  // The top edge follows the wall: the right corner hangs lower by width * slope.
  const [x0, y0, x1, y1] = plate.frame;
  assert.ok(Math.abs((y1 - y0) - (x1 - x0) * CLOCK.slope) < 1e-9);
  assert.ok(y1 - y0 > 0, "down to the right");
});
