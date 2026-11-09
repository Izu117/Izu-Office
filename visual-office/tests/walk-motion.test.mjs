import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceWalk } from "../src/vendor/office-ai/renderer/walkMotion.ts";

const at = (x, y) => ({ x, y });

test("carries leftover budget across waypoints instead of stalling on each tile", () => {
  const step = advanceWalk(at(0, 0), [at(10, 0), at(10, 10)], 15, 1);

  assert.equal(step.consumed, 1);
  assert.equal(step.arrived, false);
  assert.deepEqual([step.x, step.y], [10, 5]);
  assert.deepEqual([step.dx, step.dy], [0, 10]);
});

test("spends the whole budget over a multi-leg path and arrives exactly once", () => {
  const waypoints = [at(10, 0), at(10, 10), at(0, 10)];
  let position = at(0, 0);
  let facing = 1;
  let remaining = waypoints;
  let arrivals = 0;
  let ticks = 0;

  while (remaining.length > 0 && ticks < 100) {
    const step = advanceWalk(position, remaining, 4, facing);
    position = at(step.x, step.y);
    facing = step.facing;
    remaining = remaining.slice(step.consumed);
    if (step.arrived) arrivals += 1;
    ticks += 1;
  }

  // 30 px of path at 4 px per tick, with no budget lost at either corner.
  assert.equal(ticks, 8);
  assert.equal(arrivals, 1);
  assert.deepEqual([position.x, position.y], [0, 10]);
});

test("never overshoots the final waypoint when the budget exceeds the path", () => {
  const step = advanceWalk(at(0, 0), [at(3, 4)], 100, 1);

  assert.equal(step.arrived, true);
  assert.equal(step.consumed, 1);
  assert.deepEqual([step.x, step.y], [3, 4]);
});

test("consumes duplicate/zero-length waypoints in one step", () => {
  const step = advanceWalk(at(0, 0), [at(0, 0), at(0, 0), at(10, 0)], 3, 1);

  assert.equal(step.consumed, 2);
  assert.equal(step.arrived, false);
  assert.deepEqual([step.x, step.y], [3, 0]);
});

test("vertical legs keep the previous horizontal facing", () => {
  const step = advanceWalk(at(0, 0), [at(-10, 0), at(-10, -10)], 15, 1);

  assert.deepEqual([step.x, step.y], [-10, -5]);
  assert.equal(step.facing, -1);
  assert.deepEqual([step.dx, step.dy], [0, -10]);
});

test("facing changes only when the travelled leg has horizontal motion", () => {
  assert.equal(advanceWalk(at(0, 0), [at(0, 10)], 5, -1).facing, -1);
  assert.equal(advanceWalk(at(0, 0), [at(10, 0)], 5, -1).facing, 1);
  assert.equal(advanceWalk(at(0, 0), [at(-10, 0)], 5, 1).facing, -1);
});
