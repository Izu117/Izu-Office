import assert from "node:assert/strict";
import { test } from "node:test";
import { IdleBehavior } from "../src/idle-behavior.ts";

const zone = (id, col) => ({
  id,
  position: { col, row: 1 },
  activity: "coffee",
});

function harness(ids, zones) {
  const trips = [];
  const returns = [];
  const behavior = new IdleBehavior(ids, zones, {
    travel(id, target, arrived) {
      trips.push({ id, zone: target, arrived });
      return true;
    },
    returnToDesk(id, arrived) {
      returns.push({ id, arrived });
      return true;
    },
  }, () => 0);
  return { behavior, trips, returns };
}

test("reserves a zone from departure until the walk back completes", () => {
  const { behavior, trips, returns } = harness(["a", "b"], [zone("z1", 1)]);
  behavior.tick(6_000);
  assert.deepEqual(trips.map(({ id }) => id), ["a"]);

  trips[0].arrived();
  behavior.tick(3_000);
  assert.equal(returns.length, 1);
  assert.deepEqual(trips.map(({ id }) => id), ["a"], "b must wait for a's return");

  returns[0].arrived();
  behavior.tick(1_000);
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"]);
  assert.ok(trips.every(({ zone }) => zone.id === "z1"));
});

test("ignores stale callbacks after suspend and resume", () => {
  const { behavior, trips, returns } = harness(["a"], [zone("z1", 1), zone("z2", 2)]);
  behavior.tick(6_000);
  assert.equal(trips.length, 1);
  const stale = trips[0].arrived;

  behavior.suspend("a");
  behavior.resume("a");
  behavior.tick(6_000);
  assert.equal(trips.length, 2);
  assert.equal(trips[1].zone.id, "z2", "the last zone is not revisited immediately");

  stale();
  behavior.tick(3_000);
  assert.equal(returns.length, 0, "stale arrival must not start a return");

  trips[1].arrived();
  behavior.tick(3_000);
  assert.equal(returns.length, 1);

  stale();
  behavior.tick(6_000);
  assert.equal(returns.length, 1, "stale arrival must not restart the visit");
});
