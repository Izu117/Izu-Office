import assert from "node:assert/strict";
import { test } from "node:test";
import { agents, createWorkers, deepSeekPool, rooms } from "../src/demo.ts";
import { desks, floorTheme, grid, idleZones, SIZE, walkableGrid } from "../src/layout.ts";
import { DeskManager } from "../src/vendor/office-ai/renderer/DeskManager.ts";
import { Pathfinder } from "../src/vendor/office-ai/renderer/Pathfinder.ts";
import { isoToScreen, screenToIso } from "../src/vendor/office-ai/renderer/utils/isometric.ts";

test("three distinct projects and a central coordinator have separate desks", () => {
  assert.deepEqual(rooms.map(({ id, name }) => [id, name]), [["lora", "LoRA"], ["hoc", "Hốc List"], ["auto", "Auto"]]);
  for (const room of rooms) assert.equal(agents.find(({ id }) => id === room.sol)?.room, room.id);
  assert.equal(agents.find(({ id }) => id === "claude").room, "hub");
  assert.equal(new Set(desks.map(({ position }) => JSON.stringify(position))).size, desks.length);
  assert.equal(new Set(rooms.map(({ focus }) => floorTheme(Math.floor(focus.col), Math.floor(focus.row)).tint)).size, 3);
});

test("the shared pool has unique reachable desks at every supported size", () => {
  const staff = agents.filter((agent) => agent.room !== "pool");
  assert.equal(agents.length - staff.length, deepSeekPool.count);
  assert.equal(deepSeekPool.maxActive, 2);
  for (const count of [1, 2, 4, 8]) {
    const workers = createWorkers(count);
    const desks = [...staff, ...workers].map((agent) => grid(agent.desk));
    const paths = new Pathfinder(walkableGrid);
    paths.setDeskPositions(desks);
    assert.equal(workers.length, count);
    assert.equal(new Set(desks.map(({ col, row }) => col + "," + row)).size, desks.length);
    for (const worker of workers) {
      assert.equal(worker.room, "pool");
      const seat = { col: worker.desk[0], row: worker.desk[1] + 1 };
      const rest = grid(worker.rest);
      assert.deepEqual(paths.findPath(seat, rest).at(-1), rest, worker.id);
      assert.deepEqual(paths.findPath(rest, seat).at(-1), seat, worker.id);
    }
  }
});

test("OfficeAI routes each demo agent between its own desk and rest position", () => {
  const manager = new DeskManager();
  manager.loadDesks(desks, 1);
  const paths = new Pathfinder(walkableGrid);
  paths.setDeskPositions(manager.getAllDeskPositions());
  for (const agent of agents) {
    const desk = manager.assignDesk(agent.id, agent.tier);
    assert.deepEqual(desk, grid(agent.desk));
    const seat = { col: desk.col, row: desk.row + 1 };
    const rest = grid(agent.rest);
    assert.deepEqual(paths.findPath(seat, rest).at(-1), rest, agent.id);
    assert.deepEqual(paths.findPath(rest, seat).at(-1), seat, agent.id);
  }
});

test("every leisure spot is distinct and reachable from each workstation", () => {
  const paths = new Pathfinder(walkableGrid);
  paths.setDeskPositions(desks.map((desk) => desk.position));
  assert.equal(new Set(idleZones.map(({ position }) => JSON.stringify(position))).size, idleZones.length);
  for (const { position } of idleZones) {
    assert.equal(walkableGrid[position.row][position.col], true);
    for (const { position: desk } of desks) {
      const seat = { col: desk.col, row: desk.row + 1 };
      assert.deepEqual(paths.findPath(seat, position).at(-1), position);
    }
  }
});

test("OfficeAI projection round-trips the tiles in the prototype", () => {
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const { x, y } = isoToScreen(col, row);
      assert.deepEqual(screenToIso(x, y), { col, row });
    }
  }
});
