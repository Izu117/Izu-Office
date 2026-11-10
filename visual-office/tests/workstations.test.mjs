import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { agents, createWorkers } from "../src/demo.ts";
import * as layout from "../src/layout.ts";
import { deskApproach, deskDepth, grid } from "../src/layout.ts";
import { workstationAssets, workstationForAgent, workstationScale } from "../src/workstations.ts";
import { LIGHT } from "../src/lighting.ts";

test("workstation mapping covers every staff id and all DeepSeek slots", () => {
  const expected = {
    claude: "ws_claude", "sol-game": "ws_sol", "sol-web": "ws_sol", "sol-lab": "ws_sol",
    gemini: "ws_gemini", "deepseek-01": "ws_deepseek_01", "deepseek-02": "ws_deepseek_02",
  };
  for (const { id } of [...agents, ...createWorkers(8)]) {
    assert.equal(workstationForAgent(id), expected[id] ?? "ws_deepseek_01", id);
  }
  assert.equal(workstationForAgent("sol-future"), "ws_sol");
  assert.equal(workstationForAgent("deepseek-99"), "ws_deepseek_01");
  for (const id of ["unknown", "deepseek", "deepseek-oops", "sol", ""]) {
    assert.equal(workstationForAgent(id), null, id);
  }
});

test("workstation assets match the existing manifest and fit the desk spacing", () => {
  const manifest = JSON.parse(readFileSync(new URL("../public/static/props/props.json", import.meta.url)));
  assert.deepEqual(workstationAssets.filter(({ kind }) => !["ws_sol_hoc", "ws_sol_auto"].includes(kind)).map(({ kind }) => kind).sort(), Object.keys(manifest).filter((key) => key.startsWith("ws_")).sort());
  for (const { kind, file, anchor } of workstationAssets) {
    const meta = manifest[kind];
    if (["ws_sol_hoc", "ws_sol_auto"].includes(kind)) continue; // Verified in variants.test.mjs.
    assert.ok(meta, kind);
    assert.equal(file, meta.file);
    assert.deepEqual(anchor, meta.anchor);
    const png = readFileSync(new URL("../public/static/props/" + file, import.meta.url));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), meta.w);
    assert.equal(png.readUInt32BE(20), meta.h);
    assert.equal(meta.w * workstationScale, 120);
  }
  // The closest paired project desks are 128px apart horizontally.
  assert.ok(200 * workstationScale >= 104 * 1.1, "covers the old procedural desk width");
  assert.ok(200 * workstationScale < 128, "leaves a gap between neighbouring project workstations");
});

// Execute production display-list logic without claiming a browser/GPU render.
function rendererClass(file, name, bindings) {
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/" + file, import.meta.url), "utf8");
  const code = stripTypeScriptTypes(source.replace(/private readonly (onSelect|onState):/g, "$1:"), { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("import.meta.env.BASE_URL", '"/"')
    .replace("export class " + name, "class " + name);
  return new Function(...Object.keys(bindings), code + "\nreturn " + name)(...Object.values(bindings));
}
const Agent = rendererClass("AgentSprite.ts", "AgentSprite", { Container: class {}, TextStyle: class {} });
const Scene = rendererClass("OfficeScene.ts", "OfficeScene", {
  ...layout, agents, LIGHT, workstationAssets, workstationForAgent, workstationScale,
});

test("layout creates one initially hidden composite per desk at the existing desk depth", () => {
  const composites = [];
  const scene = {
    drawFoundation() {}, floorSheet: {}, tilesheet: {},
    floorLayer: { addChild() {} }, agentLayer: { addChild(sprite) { composites.push(sprite); } },
    deskManager: { loadDesks() {}, getAllDeskPositions: () => [] }, pathfinder: { setDeskPositions() {} },
    deskVisuals: new Map(), plant() {}, studioProp() {}, drawBackWalls() {}, board() {}, sign() {},
    workstation: () => ({}), placeProp: () => ({ sprite: { scale: { set() {} } }, shadow: { scale: { set() {} } } }),
    createTileSprite: (kind) => ({ kind, y: 0, scale: { set(value) { this.x = this.y = value; } } }),
  };
  Scene.prototype.loadLayout.call(scene);
  assert.equal(composites.length, agents.length);
  for (const { id, desk, room } of agents) {
    const visuals = scene.deskVisuals.get(id);
    assert.equal(visuals.seated.visible, false);
    assert.equal(visuals.seated.kind, workstationForAgent(id, room));
    assert.equal(visuals.seated.scale.x, workstationScale);
    assert.equal(visuals.seated.zIndex, deskDepth(grid(desk)));
    assert.deepEqual(visuals.seat, deskApproach(grid(desk)));
    if (id !== "claude") assert.ok(visuals.chair && visuals.chairShadow);
  }
});

test("only an arrived working/reviewing actor replaces the old desk, chair and standing sprite", () => {
  const seat = deskApproach(grid([9, 2]));
  let status = "idle";
  const actor = {
    visible: true, renderable: true, x: 20, y: 30, walkPoints: [], currentGridPos: { ...seat },
    animController: { getStatus: () => status }, isWorkingAtDesk: Agent.prototype.isWorkingAtDesk,
  };
  const visuals = { seat, desk: {}, chair: {}, chairShadow: {}, seated: { x: 200, y: 300 } };
  const agentShadow = { position: { set() {} } };
  const scene = {
    deskVisuals: new Map([["sol-game", visuals]]), sprites: new Map([["sol-game", actor]]),
    agentShadows: [{ sprite: actor, shadow: agentShadow }],
    world: { x: 0, y: 0, scale: { x: 1, y: 1 } },
  };
  const check = (seated) => {
    Scene.prototype.updateWorkstations.call(scene);
    Scene.prototype.updateAgentShadows.call(scene);
    assert.equal(visuals.seated.visible, seated);
    for (const old of [visuals.desk, visuals.chair, visuals.chairShadow, actor]) {
      assert.equal(old === actor ? old.renderable : old.visible, !seated);
    }
    assert.equal(agentShadow.visible, actor.visible && !seated, "no extra standing shadow when seated");
    assert.deepEqual(actor.currentGridPos, seat, "presentation never moves the agent");
  };
  check(false);
  for (const work of ["tool_use", "thinking"]) {
    status = work;
    check(true);
    assert.equal(Scene.prototype.getAgentAtPosition.call(scene, 200, 250), "sol-game", "seated sprite remains selectable");
    actor.walkPoints = [{ x: 20, y: 31 }];
    check(false); // Includes redirect-to-current-tile walks with a queued work status.
    actor.walkPoints = [];
    check(true);
  }
  status = "walking_to_desk";
  check(false);
  status = "idle";
  check(false);
  status = "tool_use";
  actor.currentGridPos = { col: 0, row: 0 };
  assert.equal(actor.isWorkingAtDesk(seat), false, "work away from the assigned seat stays standing");
  actor.currentGridPos = { ...seat };
  actor.visible = false;
  check(false);
  actor.visible = true;
  delete visuals.seated;
  Scene.prototype.updateWorkstations.call(scene);
  assert.equal(actor.renderable, true, "unmapped agents retain their old presentation");
  assert.equal(visuals.desk.visible, true);
});
