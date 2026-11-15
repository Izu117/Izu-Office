import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SceneV2 } from "../src/scene-v2.ts";
import { CHIP, VisitQueue, assignSlots, sceneWorkers, workerKey } from "../src/activity-scene.ts";

// Spec 006a scene beats: geometry of the authored visitor/worker polylines, and the pure scheduling helpers.
const raw = JSON.parse(readFileSync(new URL("../public/static/scene/scene.json", import.meta.url), "utf8"));
const activity = raw.activity;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pointInPolygon(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function assertClearPolyline(points, label) {
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const steps = Math.max(1, Math.ceil(distance(points[i - 1], points[i]) / 2));
    for (let s = 0; s <= steps; s++) {
      const x = ax + (bx - ax) * s / steps, y = ay + (by - ay) * s / steps;
      for (const blocker of raw.blockers) {
        assert.ok(!pointInPolygon(blocker.polygon, x, y), `${label} crosses blocker ${blocker.id} near (${Math.round(x)}, ${Math.round(y)})`);
      }
    }
  }
}

test("scene.json activity block validates and names walk characters that exist", () => {
  assert.doesNotThrow(() => new SceneV2(raw));
  const walk = JSON.parse(readFileSync(new URL("../public/static/scene/walk/walk.json", import.meta.url), "utf8"));
  for (const id of [activity.visitor, ...activity.workers]) assert.ok(walk.characters[id], id);
  // The visitor and workers must not reuse a character already cast as a staff member.
  const cast = new Set(Object.values(raw.cast));
  for (const id of [activity.visitor, ...activity.workers]) assert.ok(!cast.has(id), `${id} is already cast`);
  assert.ok(!activity.workers.includes(activity.visitor));
  const bad = structuredClone(raw);
  bad.activity.rooms.hoc.slots = [[5000, 10]];
  assert.throws(() => new SceneV2(bad), /activity point hoc/);
});

test("visitor routes and report walks cross no furniture blocker", () => {
  for (const [room, spec] of Object.entries(activity.rooms)) {
    assertClearPolyline([activity.entry, ...spec.route, spec.approach], `visitor route ${room}`);
    spec.slots.forEach((slot, index) => assertClearPolyline([slot, ...(spec.reportVia ?? []), spec.report], `report walk ${room}#${index}`));
    for (const point of [spec.approach, spec.report, ...spec.slots]) assertClearPolyline([point, point], `spot ${room}`);
  }
});

test("each room's spots are distinct and close to that room's Claude", () => {
  for (const [room, spec] of Object.entries(activity.rooms)) {
    const seat = raw.seats.find((item) => item.id === (room === "izu" ? "claude" : "claude-" + room)); // the hub Claude renders watcher project izu
    assert.ok(seat, "claude seat for " + room);
    const claude = [seat.x, seat.y];
    // Handoff and report stand within conversation distance but never on Claude, and never on each other.
    for (const spot of [spec.approach, spec.report]) {
      assert.ok(distance(spot, claude) >= 35 && distance(spot, claude) <= 110, `${room} spot ${spot} vs Claude`);
    }
    assert.ok(distance(spec.approach, spec.report) >= 45, `${room} approach/report overlap`);
    const spots = [spec.approach, spec.report, ...spec.slots, claude];
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
      assert.ok(distance(spots[i], spots[j]) >= 30, `${room} spots ${spots[i]} and ${spots[j]} too close`);
    }
    assert.equal(spec.slots.length, 3, "three visible workers per room");
  }
});

test("assignSlots keeps slots stable, fills by priority, holds reporting workers and counts overflow", () => {
  let state = assignSlots(new Map(), ["a", "b"], new Set(), 3);
  assert.deepEqual([...state.slots], [["a", 0], ["b", 1]]);
  state = assignSlots(state.slots, ["b", "c", "d", "e"], new Set(["a"]), 3); // a is reporting: keeps slot 0
  assert.deepEqual([...state.slots].sort(), [["a", 0], ["b", 1], ["c", 2]]);
  assert.equal(state.overflow, 2);
  state = assignSlots(state.slots, ["b", "c", "d", "e"], new Set(), 3); // a left: d takes slot 0, b and c stay
  assert.deepEqual([...state.slots].sort(), [["b", 1], ["c", 2], ["d", 0]]);
  assert.equal(state.overflow, 1);
});

test("one shared visitor queue: keyed by project, session and prompt; repeats dropped; distinct prompts kept in order", () => {
  const queue = new VisitQueue(3);
  const v = (room, sessionId, promptId) => ({ room, sessionId, promptId });
  assert.equal(queue.push(v("hoc", "s1", "p1")), true);
  assert.equal(queue.push(v("hoc", "s1", "p1")), false, "same prompt again");
  assert.equal(queue.push(v("hoc", "s2", "p9")), true, "another session in the same room");
  assert.equal(queue.push(v("hoc", "s1", "p2")), true, "a new prompt in the same session");
  assert.equal(queue.push(v("auto", "s3", "p3")), false, "bounded");
  assert.deepEqual([queue.next(), queue.next(), queue.next(), queue.next()].map((x) => x && x.sessionId + "/" + x.promptId),
    ["s1/p1", "s2/p9", "s1/p2", undefined]);
  assert.equal(queue.push(v("hoc", "s1", "p1")), false, "a prompt already served is not replayed");
});

test("assignSlots: a new running worker replaces a stopped one in a full room; qualifying workers keep slots; reporters are reserved", () => {
  // Full room: A running (slot 0), B and C stopped. Priority order puts running first.
  const full = new Map([["A", 0], ["B", 1], ["C", 2]]);
  let state = assignSlots(full, ["A", "N", "B", "C"], new Set(), 3);
  assert.equal(state.slots.get("A"), 0, "A still qualifies: same slot");
  assert.equal(state.slots.get("B"), 1, "B still qualifies: same slot");
  assert.equal(state.slots.has("C"), false, "the lowest-priority stopped worker gives its slot up");
  assert.equal(state.slots.get("N"), 2, "the new running worker takes the freed slot");
  assert.equal(state.overflow, 1);
  // While B visibly reports it is held, even though two running newcomers outrank it.
  state = assignSlots(state.slots, ["A", "N", "M", "C"], new Set(["B"]), 3);
  assert.deepEqual([...state.slots].sort(), [["A", 0], ["B", 1], ["N", 2]]);
  assert.equal(state.overflow, 2);
});

test("sceneWorkers: exact parent session and child id, delivered children absent, active first", () => {
  const agent = (over) => ({ agentId: "a1", parentSessionId: "s1", agentType: "Explore", mode: "background", state: "running",
    outcome: null, label: null, startedAt: "2026-11-15T10:00:00Z", lastActivityAt: null, endedAt: null, delivery: "unknown", deliveredAt: null, ...over });
  const payload = { projects: {
    hoc: { claude: { active: true }, delegations: [], agents: [
      agent({ agentId: "B", state: "stopped", outcome: "pending", startedAt: "2026-11-15T10:00:01Z" }),
      agent({ agentId: "A" }),
      agent({ agentId: "A", parentSessionId: "s2" }), // same child id, other session: separate worker
      agent({ agentId: "D", state: "ended", outcome: "completed", delivery: "delivered" }),
      agent({ agentId: "F", state: "ended", outcome: "failed" }),
    ] },
    auto: { claude: { active: true }, delegations: [], agents: [agent({ agentId: "X" })] },
  } };
  const rows = sceneWorkers(payload, ["hoc", "auto"]);
  assert.deepEqual(rows.map((row) => row.key), [
    workerKey("hoc", "s1", "A"), workerKey("hoc", "s2", "A"), workerKey("hoc", "s1", "B"), workerKey("hoc", "s1", "F"), workerKey("auto", "s1", "X"),
  ]);
  assert.deepEqual(rows.map((row) => row.status), ["running", "running", "pending", "failed", "running"]);
});

test("only a reporting (delivered, completed) worker is green; failed and killed never are", () => {
  const green = (fill) => ((fill >> 8) & 0xff) > ((fill >> 16) & 0xff) + 40 && ((fill >> 8) & 0xff) > (fill & 0xff) + 20;
  assert.ok(green(CHIP.reporting.fill));
  for (const status of ["running", "pending", "completed", "failed", "killed", "unknown", "queued"]) assert.ok(!green(CHIP[status].fill), status);
  assert.equal(CHIP.queued.text, "Chờ báo cáo");
  assert.equal(CHIP.pending.text, "Chờ kết quả");
  assert.equal(CHIP.killed.text, "Đã dừng");
});

test("visitor routes keep clear of standing rest spots (no walking through a resting colleague)", () => {
  const standing = raw.rest.filter((spot) => spot.pose === "stand");
  for (const [room, spec] of Object.entries(activity.rooms)) {
    const points = [activity.entry, ...spec.route, spec.approach];
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i];
      for (const spot of standing) {
        const t = Math.max(0, Math.min(1, ((spot.x - ax) * (bx - ax) + (spot.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        const gap = Math.hypot(ax + (bx - ax) * t - spot.x, ay + (by - ay) * t - spot.y);
        assert.ok(gap >= 30, `${room} route passes ${Math.round(gap)} px from rest spot ${spot.id}`);
      }
    }
  }
});

test("all four rooms (LoRA, Hốc List, Auto, hub) are choreographed and every Claude seat stays clear of other rooms' visitor routes", () => {
  assert.deepEqual(Object.keys(activity.rooms).sort(), ["auto", "hoc", "izu", "lora"]);
  for (const [room, spec] of Object.entries(activity.rooms)) {
    const own = room === "izu" ? "claude" : "claude-" + room;
    const points = [activity.entry, ...spec.route, spec.approach];
    for (const seat of raw.seats.filter((item) => item.agent === "claude" || item.agent?.startsWith("claude-"))) {
      if (seat.id === own) continue;
      for (let i = 1; i < points.length; i++) {
        const [ax, ay] = points[i - 1], [bx, by] = points[i];
        const t = Math.max(0, Math.min(1, ((seat.x - ax) * (bx - ax) + (seat.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        const gap = Math.hypot(ax + (bx - ax) * t - seat.x, ay + (by - ay) * t - seat.y);
        assert.ok(gap >= 30, `${room} route passes ${Math.round(gap)} px from ${seat.id}`);
      }
    }
  }
});

test("stableOrder ignores status so slots and looks survive a status change or reload", async () => {
  const { stableOrder } = await import("../src/activity-scene.ts");
  const row = (agentId, status, startedAt) => ({ key: "hoc|s1|" + agentId, room: "hoc", sessionId: "s1", agentId, status, startedAt });
  const before = stableOrder([row("A", "running", 5), row("B", "running", 5)]).map((r) => r.agentId);
  const after = stableOrder([row("B", "pending", 5), row("A", "running", 5)]).map((r) => r.agentId);
  assert.deepEqual(before, ["A", "B"]);
  assert.deepEqual(after, ["A", "B"]);
});
