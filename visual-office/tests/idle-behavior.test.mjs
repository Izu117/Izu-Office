import assert from "node:assert/strict";
import { test } from "node:test";
import { IdleBehavior } from "../src/idle-behavior.ts";

const zone = (id, col) => ({
  id,
  position: { col, row: 1 },
  activity: "coffee",
});

function harness(ids, zones, options) {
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
  }, () => 0, options);
  return { behavior, trips, returns };
}

const SEQUENTIAL = { sequentialLegs: true };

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

test("the optional allowed filter keeps a character off zones it has no art for", () => {
  const trips = [];
  const behavior = new IdleBehavior(["a"], [zone("z1", 1), zone("z2", 2)], {
    travel(id, target, arrived) { trips.push(target.id); return true; },
    returnToDesk() { return true; },
    allowed: (id, target) => target.id === "z2",
  }, () => 0);
  behavior.tick(6_000);
  assert.deepEqual(trips, ["z2"]);
});

test("only one leisure travel leg runs at a time: others dwell at their stops and wait at their desks", () => {
  const { behavior, trips, returns } = harness(["a", "b", "c"], [zone("z1", 1), zone("z2", 2), zone("z3", 3)], SEQUENTIAL);
  behavior.tick(6_000);
  assert.deepEqual(trips.map(({ id }) => id), ["a"], "b and c are due but wait while a walks");

  trips[0].arrived();
  behavior.tick(1);
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"], "the road is free again: b leaves next");
  behavior.tick(4_000); // a has dwelled long enough to go home, but b is on the road
  assert.equal(returns.length, 0, "a keeps dwelling while b walks out");
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"], "c still waits");

  trips[1].arrived();
  behavior.tick(1);
  assert.deepEqual(returns.map(({ id }) => id), ["a"], "a walks home alone");
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"], "nobody leaves during a's walk home");
  returns[0].arrived();
  behavior.tick(1);
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b", "c"], "c leaves once the road is free");
});

test("real work frees the road at once, and a stalled or failed leg cannot block it", () => {
  const { behavior, trips } = harness(["a", "b"], [zone("z1", 1), zone("z2", 2)], SEQUENTIAL);
  behavior.tick(6_000);
  assert.deepEqual(trips.map(({ id }) => id), ["a"]);
  behavior.suspend("a"); // real work interrupts a's walk
  behavior.tick(1);
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"], "b may leave immediately");

  const stalled = harness(["a", "b"], [zone("z1", 1), zone("z2", 2)], SEQUENTIAL);
  stalled.behavior.tick(6_000);
  assert.deepEqual(stalled.trips.map(({ id }) => id), ["a"]);
  stalled.behavior.tick(20_000); // a never arrives: its leg times out
  stalled.behavior.tick(1_000);
  assert.ok(stalled.trips.some(({ id }) => id === "b"), "a timed-out leg frees the road");
});

test("a visitor whose dwell is over walks home before a due desk-sitter starts a new trip", () => {
  let allowA = false;
  const trips = [], returns = [];
  const behavior = new IdleBehavior(["a", "b"], [zone("z1", 1), zone("z2", 2)], {
    travel(id, target, arrived) { trips.push({ id, arrived }); return true; },
    returnToDesk(id, arrived) { returns.push({ id, arrived }); return true; },
    allowed: (id) => id !== "a" || allowA,
  }, () => 0, SEQUENTIAL);
  behavior.tick(6_000);
  assert.deepEqual(trips.map(({ id }) => id), ["b"]);
  trips[0].arrived();
  allowA = true;
  behavior.tick(3_000); // b's dwell is over and a is due, and a is listed first
  assert.deepEqual(returns.map(({ id }) => id), ["b"], "b goes home first");
  assert.deepEqual(trips.map(({ id }) => id), ["b"], "a waits for the road");
  returns[0].arrived();
  behavior.tick(1);
  assert.deepEqual(trips.map(({ id }) => id), ["b", "a"]);
});

test("a return longer than the old 10 s limit keeps the road locked until it arrives; a stuck one still recovers", () => {
  const scenario = (returnMs) => {
    const trips = [], returns = [];
    const behavior = new IdleBehavior(["a", "b"], [zone("z1", 1), zone("z2", 2)], {
      travel(id, target, arrived) { trips.push({ id, arrived }); return true; },
      returnToDesk(id, arrived) { returns.push({ id, arrived }); return id === "a" ? returnMs : true; },
    }, () => 0, SEQUENTIAL);
    behavior.tick(6_000);
    trips[0].arrived(); // a is out
    behavior.tick(1);
    trips[1].arrived(); // b is out too
    behavior.tick(3_000); // both dwells are over: a starts the long walk home, b is due but waits
    assert.deepEqual(returns.map(({ id }) => id), ["a"]);
    return { behavior, trips, returns };
  };

  const long = scenario(14_090); // sol-web's cooler -> desk route
  long.behavior.tick(11_000); // past the old 10 s limit, a is still walking
  assert.deepEqual(long.returns.map(({ id }) => id), ["a"], "b must not start while a is still on the road");
  long.returns[0].arrived();
  long.behavior.tick(1);
  assert.deepEqual(long.returns.map(({ id }) => id), ["a", "b"], "b goes once a has arrived");

  const stuck = scenario(5_000); // a never arrives
  stuck.behavior.tick(5_000);
  assert.deepEqual(stuck.returns.map(({ id }) => id), ["a"], "still inside the route time plus margin");
  stuck.behavior.tick(3_000);
  assert.deepEqual(stuck.returns.map(({ id }) => id), ["a", "b"], "a stalled leg is released after its own deadline");
});

test("without sequentialLegs (Scene V1) walkers still travel at the same time and the old return limit applies", () => {
  const { behavior, trips, returns } = harness(["a", "b"], [zone("z1", 1), zone("z2", 2)]);
  behavior.tick(6_000);
  assert.deepEqual(trips.map(({ id }) => id), ["a", "b"], "both leave while the other is still walking");
  trips[0].arrived();
  trips[1].arrived();
  behavior.tick(3_000);
  assert.deepEqual(returns.map(({ id }) => id), ["a", "b"], "both walk home together");
});

