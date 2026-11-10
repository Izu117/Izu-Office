import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { agents } from "../src/demo.ts";
import { accentForAgent, roomAccent } from "../src/layout.ts";
import { tintForAccent } from "../src/workstations.ts";

test("three room accents match the palette and remain distinct", () => {
  assert.deepEqual(roomAccent, { lora: 0xb89be0, hoc: 0x6fcf9a, auto: 0xf2a36b });
  assert.equal(new Set(Object.values(roomAccent)).size, 3);
});

test("only the three Sol agents receive room accents", () => {
  for (const id of ["claude", "gemini", "deepseek-01", "sol", "sol-future", ""]) {
    for (const room of Object.keys(roomAccent)) assert.equal(accentForAgent(id, room), null);
  }
  assert.equal(accentForAgent("sol-lab", "hub"), null);
  assert.equal(accentForAgent("sol-lab", "toString"), null);
  for (const agent of agents) {
    assert.equal(accentForAgent(agent.id, agent.room), agent.id.startsWith("sol-") ? roomAccent[agent.room] : null);
  }
});

function rendererClass(file, name, bindings) {
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/" + file, import.meta.url), "utf8");
  const code = stripTypeScriptTypes(source.replace(/private readonly (onSelect|onState):/g, "$1:"), { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("import.meta.env.BASE_URL", '"/"')
    .replace("export class " + name, "class " + name);
  return new Function(...Object.keys(bindings), code + "\nreturn " + name)(...Object.values(bindings));
}

class Node {
  children = [];
  x = 0; y = 0;
  position = { set: (x, y) => { this.x = x; this.y = y; } };
  anchor = { set() {} };
  addChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  destroy(options) {
    this.destroyed = true;
    if (options?.children) for (const child of this.children) child.destroy(options);
  }
}
class Graphic extends Node {
  circle(...args) { this.circleArgs = args; return this; }
  fill(color) { this.color = color; return this; }
  stroke(style) { this.strokeStyle = style; return this; }
}
class Label extends Node {
  width = 40;
  constructor({ text, style }) { super(); this.text = text; this.style = style; }
}
const Agent = rendererClass("AgentSprite.ts", "AgentSprite", {
  Container: Node, Graphics: Graphic, Text: Label, TextStyle: class {},
  SpeechBubble: Node, AnimationController: class { destroy() {} },
  Ticker: { shared: { add() {}, remove() {} } }, tintForAccent,
});
Agent.prototype.createBody = () => new Node();
Agent.prototype.drawSelectionHighlight = () => {};
Agent.prototype.snapToGrid = () => {};
const Scene = rendererClass("OfficeScene.ts", "OfficeScene", { Container: Node });

test("walking Sol sprites retain room tints; precoloured seats stay white and disconnect overrides both", () => {
  const tints = new Set();
  for (const agent of agents.filter(({ id }) => id.startsWith("sol-"))) {
    const accent = accentForAgent(agent.id, agent.room);
    const actor = new Agent({ id: agent.id, name: agent.short, tier: agent.tier }, null, accent);
    actor.visible = true;
    actor.isWorkingAtDesk = () => true;
    const visuals = { seat: {}, seated: {}, desk: {} };
    const scene = { deskVisuals: new Map([[agent.id, visuals]]), sprites: new Map([[agent.id, actor]]) };
    Scene.prototype.updateWorkstations.call(scene);
    const tint = tintForAccent(accent);
    tints.add(tint);
    assert.equal(actor.body.tint, tint);
    assert.equal(visuals.seated.tint, 0xffffff);
    assert.equal(visuals.seated.visible, true);
    for (const shift of [16, 8, 0]) {
      assert.ok(((tint >>> shift) & 255) > ((accent >>> shift) & 255));
    }
    const dot = actor.roomDot;
    assert.deepEqual(dot.circleArgs, [0, 0, 6]);
    assert.equal(dot.color, accent);
    assert.deepEqual(dot.strokeStyle, { color: 0x243e70, width: 1 });
    assert.equal(dot.parent, actor.labels);
    assert.ok(dot.x > actor.nameLabel.width / 2);
    actor.setDisconnected(0xa9ceff);
    Scene.prototype.updateWorkstations.call(scene);
    Scene.prototype.updateWorkstations.call(scene);
    assert.equal(actor.body.tint, 0xa9ceff);
    assert.equal(visuals.seated.tint, 0xa9ceff);
    assert.equal(actor.roomDot, dot, "updates reuse the existing dot");
    // Labels may be reparented above desks; both ownership paths must clean up.
    if (agent.room === "hoc") actor.labels.parent = new Node();
    actor.destroy();
    assert.equal(dot.destroyed, true);
  }
  assert.equal(tints.size, 3);
});

test("non-Sol actors retain white tint and have no room dot", () => {
  const actor = new Agent({ id: "claude", name: "Claude", tier: "expert" }, null);
  assert.equal(actor.presentationTint, 0xffffff);
  assert.equal(actor.roomDot, undefined);
  actor.destroy();
});

test("scene wires each actor's own room accent into its presentation", () => {
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");
  assert.match(source, /new AgentSprite\(record,[^\n]+accentForAgent\(agent\.id, agent\.room\)\)/);
});
