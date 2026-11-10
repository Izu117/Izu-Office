import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { agents, createWorkers } from "../src/demo.ts";
import * as layout from "../src/layout.ts";
import { workstationAssets, workstationForAgent } from "../src/workstations.ts";

test("Sol seated variants follow rooms and legacy callers retain the blue sprite", () => {
  for (const [room, kind] of [["lora", "ws_sol"], ["hoc", "ws_sol_hoc"], ["auto", "ws_sol_auto"]]) {
    for (const id of ["sol-lab", "sol-web", "sol-game"]) assert.equal(workstationForAgent(id, room), kind);
    for (const id of ["claude", "gemini", "deepseek-01", "deepseek-02", "unknown"]) {
      assert.equal(workstationForAgent(id, room), workstationForAgent(id));
    }
  }
  for (const agent of agents.filter(({ id }) => id.startsWith("sol-"))) {
    assert.equal(workstationForAgent(agent.id), "ws_sol");
    assert.ok(workstationAssets.some(({ kind }) => kind === workstationForAgent(agent.id, agent.room)));
  }
});

test("new immutable PNG assets have expected sizes and anchors", () => {
  const expected = { ws_sol_hoc: [200, 201], ws_sol_auto: [200, 201] };
  for (const [kind, size] of Object.entries(expected)) {
    const asset = workstationAssets.find((asset) => asset.kind === kind);
    assert.ok(asset, kind);
    const png = readFileSync(new URL("../public/static/props/" + asset.file, import.meta.url));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], size);
    assert.deepEqual(asset.anchor, [0.5, 0.9]);
  }
});
