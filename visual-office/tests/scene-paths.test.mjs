import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SceneV2 } from "../src/scene-v2.ts";

// Path-quality invariants for the v2 waypoint graph. Thresholds are the values
// measured on the current scene rounded up, so edits may not silently degrade walking.
const raw = JSON.parse(readFileSync(new URL("../public/static/scene/scene.json", import.meta.url), "utf8"));
const scene = new SceneV2(raw);
const pair = (a, b) => [a, b].sort().join("/");
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const points = [...raw.seats, ...raw.rest];

// Measured: the furthest point-to-via gap is plants (117.17 px).
const MAX_VIA_DISTANCE = 120;
// Measured: the longest edge is w1-wn (198.66 px); the closest distinct nodes are w17-w20 (34.99 px).
const MAX_EDGE_LENGTH = 200;
const MIN_NODE_DISTANCE = 8;
// Measured: seats/routes may hug walls; the worst seat-to-rest detour is pool-1->sofa-2 at 3.27x.
const MAX_ROUTE_RATIO = 3.3;
// Measured: the longest seat-to-rest route is lora-1->sofa-2 at 1229.73 px.
const MAX_ROUTE_LENGTH = 1250;

function pathLength(path) {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distance(path[i - 1], path[i]);
  return total;
}

function nodeDistance(a, b) {
  return Math.hypot(raw.nodes[a][0] - raw.nodes[b][0], raw.nodes[a][1] - raw.nodes[b][1]);
}

function pointInPolygon(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

test("every seat and rest spot anchors to an existing node within 120 px", () => {
  const gaps = [];
  for (const point of points) {
    assert.ok(raw.nodes[point.via], `${point.id} via node "${point.via}" does not exist`);
    const gap = Math.hypot(point.x - raw.nodes[point.via][0], point.y - raw.nodes[point.via][1]);
    assert.ok(gap <= MAX_VIA_DISTANCE,
      `${point.id} sits ${gap.toFixed(2)} px from via "${point.via}" (max ${MAX_VIA_DISTANCE})`);
    gaps.push([point.id, gap]);
  }
  const worst = gaps.sort((a, b) => b[1] - a[1])[0];
  assert.ok(worst[1] <= MAX_VIA_DISTANCE, `worst via gap is ${worst[0]} at ${worst[1].toFixed(2)} px`);
});

test("edges stay walkable: no edge longer than 200 px and no distinct nodes closer than 8 px", () => {
  for (const [a, b] of raw.edges) {
    const length = nodeDistance(a, b);
    assert.ok(length <= MAX_EDGE_LENGTH,
      `edge ${pair(a, b)} is ${length.toFixed(2)} px (max ${MAX_EDGE_LENGTH})`);
  }
  const names = Object.keys(raw.nodes);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const gap = nodeDistance(names[i], names[j]);
    assert.ok(gap >= MIN_NODE_DISTANCE,
      `nodes ${names[i]} and ${names[j]} are only ${gap.toFixed(2)} px apart (min ${MIN_NODE_DISTANCE})`);
  }
});

test("only the allowlisted edges cross occluders", () => {
  // Intentional: w9-w10 passes the lamp, w9-w11 passes the arcade.
  const ALLOWED = ["w10/w9", "w11/w9"];
  const crossings = new Map();
  for (const [a, b] of raw.edges) {
    const [ax, ay] = raw.nodes[a], [bx, by] = raw.nodes[b];
    const blockedBy = new Set();
    for (let step = 0; step <= 20; step++) {
      const t = step / 20;
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      for (const occluder of raw.occluders) {
        if (pointInPolygon(occluder.polygon, x, y)) blockedBy.add(occluder.id ?? "unnamed");
      }
    }
    if (blockedBy.size) crossings.set(pair(a, b), [...blockedBy].sort());
  }
  const found = [...crossings.keys()].sort();
  const allowed = [...ALLOWED].sort();
  assert.deepEqual(found, allowed,
    `occluder-crossing edges changed; found ${JSON.stringify([...crossings])}. `
    + `If a new crossing is intentional, add its pair to ALLOWED in this test.`);
});

test("every seat-to-rest route starts/ends at the anchors and stays within the detour budget", () => {
  let longest = ["", 0];
  // Per-project Claudes (claude-<room>) only appear and disappear; they never walk to a rest spot.
  for (const seat of raw.seats.filter((item) => !item.agent?.startsWith("claude-"))) for (const rest of raw.rest) {
    const path = scene.route(seat, rest);
    const label = `${seat.id}->${rest.id}`;
    assert.ok(path.length >= 2, `${label} has no route`);
    assert.deepEqual(path[0], { x: seat.x, y: seat.y }, `${label} does not start at the seat`);
    assert.deepEqual(path.at(-1), { x: rest.x, y: rest.y }, `${label} does not end at the rest spot`);
    const length = pathLength(path);
    const straight = distance(seat, rest);
    const ratio = length / straight;
    assert.ok(ratio <= MAX_ROUTE_RATIO,
      `${label} detours ${ratio.toFixed(2)}x straight-line (max ${MAX_ROUTE_RATIO})`);
    if (length > longest[1]) longest = [label, length];
  }
  assert.ok(longest[1] <= MAX_ROUTE_LENGTH,
    `longest route ${longest[0]} is ${longest[1].toFixed(2)} px (max ${MAX_ROUTE_LENGTH})`);
});

test("shortest paths are symmetric in total length for every node pair", () => {
  const names = Object.keys(raw.nodes);
  const length = (from, to) => pathLength(scene.shortestPath(from, to).map((name) => ({
    x: raw.nodes[name][0], y: raw.nodes[name][1],
  })));
  for (const a of names) for (const b of names) {
    const forward = length(a, b), backward = length(b, a);
    assert.ok(Math.abs(forward - backward) < 1e-9,
      `${a}->${b} is ${forward} px but ${b}->${a} is ${backward} px`);
  }
});

test("furniture blockers: no waypoint sits inside one and no graph edge crosses one", () => {
  const blockers = raw.blockers ?? [];
  assert.ok(blockers.length >= 10, "scene.json must carry furniture blockers");
  for (const [name, [x, y]] of Object.entries(raw.nodes)) {
    for (const blocker of blockers) {
      assert.ok(!pointInPolygon(blocker.polygon, x, y), `node ${name} lies inside blocker ${blocker.id}`);
    }
  }
  for (const [a, b] of raw.edges) {
    const [x1, y1] = raw.nodes[a], [x2, y2] = raw.nodes[b];
    for (const blocker of blockers) {
      for (let step = 0; step <= 40; step++) {
        const x = x1 + ((x2 - x1) * step) / 40, y = y1 + ((y2 - y1) * step) / 40;
        assert.ok(!pointInPolygon(blocker.polygon, x, y), `edge ${pair(a, b)} crosses blocker ${blocker.id} near (${Math.round(x)}, ${Math.round(y)})`);
      }
    }
  }
});

test("seat and rest stubs (point to via node) cross no blocker except the furniture the point sits in", () => {
  const blockers = raw.blockers ?? [];
  for (const point of points) {
    const [vx, vy] = raw.nodes[point.via];
    // A seat or stand spot may lie inside its own furniture (desk, bar stools).
    const own = new Set(blockers.filter((b) => pointInPolygon(b.polygon, point.x, point.y)).map((b) => b.id));
    for (const blocker of blockers) {
      if (own.has(blocker.id)) continue;
      for (let step = 0; step <= 40; step++) {
        const x = point.x + ((vx - point.x) * step) / 40, y = point.y + ((vy - point.y) * step) / 40;
        assert.ok(!pointInPolygon(blocker.polygon, x, y),
          `stub ${point.id}->${point.via} crosses blocker ${blocker.id} near (${Math.round(x)}, ${Math.round(y)})`);
      }
    }
  }
});
