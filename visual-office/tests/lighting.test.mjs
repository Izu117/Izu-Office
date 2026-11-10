import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { ambient, contactShadow, LIGHT, SHADOW_COLOR } from "../src/lighting.ts";
import { desks, SIZE, walkableGrid, wallHeight, windowSlots } from "../src/layout.ts";
import { isoToScreen } from "../src/vendor/office-ai/renderer/utils/isometric.ts";

const source = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");

test("contact shadows share a warm palette and bounded footprints", () => {
  assert.deepEqual(LIGHT, { dx: 6, dy: 3 });
  assert.equal(SHADOW_COLOR, 0x2b1d17);
  for (const kind of ["agent", "desk", "prop", "plant", "sign"]) {
    const shadow = contactShadow(kind);
    assert.ok(shadow.rx > 0 && shadow.ry > 0, kind);
    assert.ok(shadow.alpha > 0 && shadow.alpha <= 0.4, kind);
  }
  assert.deepEqual(contactShadow("agent"), { rx: 22, ry: 9, alpha: 0.3 });
});

test("ambient lighting is subtle, with three prop pools away from desks and six window patches", () => {
  for (const alpha of [ambient.tintAlpha, ambient.vignetteAlpha,
    ...ambient.lamps.map((lamp) => lamp.alpha), ...ambient.windows.map((patch) => patch.alpha)]) {
    assert.ok(alpha > 0 && alpha <= 0.2);
  }
  for (const color of [ambient.tint, ambient.vignette, ...ambient.lamps.map((lamp) => lamp.color)]) {
    assert.ok(Number.isInteger(color) && color >= 0 && color <= 0xffffff);
  }
  assert.deepEqual(ambient.lamps.map(({ col, row }) => [col, row]), [[12, 2], [8, 5], [0, 5]]);
  for (const { col, row, radius } of ambient.lamps) {
    assert.ok(col >= 0 && col < SIZE && row >= 0 && row < SIZE && radius > 0);
    assert.ok(!desks.some(({ position }) => position.col === col && position.row === row));
  }
  assert.equal(ambient.windows.length, 6);
  for (const [index, patch] of ambient.windows.entries()) {
    const slot = windowSlots[index];
    assert.equal(patch.col, slot.col + (slot.wall === "left" ? 1.5 : 0));
    assert.equal(patch.row, slot.row + (slot.wall === "right" ? 1.5 : 0));
    assert.ok(patch.col > -1 && patch.row > -1 && patch.col < SIZE && patch.row < SIZE);
  }
});

test("scene layers preserve floor < shadow < agent < light < sign and remove cool shadows", () => {
  assert.match(source, /this\.world\.addChild\(this\.floorLayer, this\.shadowLayer, this\.agentLayer, this\.lightLayer, this\.signLayer\)/);
  assert.doesNotMatch(source, /0x506c9a|0x405c85|0x5578a1/);
  assert.match(source, /this\.lightLayer\.eventMode = "none"/);
  const ticker = source.slice(source.indexOf("this.app.ticker.add"), source.indexOf('this.focus("all")'));
  assert.ok(ticker.includes("this.updateAgentShadows()"));
  assert.ok(!ticker.includes("drawLighting"));
});

test("production display list follows moving feet and visibility without recreating shadow graphics", () => {
  let graphicsCount = 0;
  class Container {
    x = 0; y = 0; visible = true; renderable = true; children = [];
    position = { set: (x, y) => { this.x = x; this.y = y; } };
    addChild(...children) { this.children.push(...children); return children[0]; }
    removeChildren() { const children = this.children; this.children = []; return children; }
    destroy() {}
  }
  class Graphics extends Container {
    shapes = []; fills = [];
    constructor() { super(); graphicsCount++; }
    ellipse(...args) { this.shapes.push(args); return this; }
    poly() { return this; }
    fill(value) { this.fills.push(value); return this; }
  }
  // Strip the two callback parameter properties; this fixture does not invoke either callback.
  const code = stripTypeScriptTypes(source.replace(/private readonly (onSelect|onState):/g, "$1:"), { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("import.meta.env.BASE_URL", '"/"')
    .replace("export class OfficeScene", "class OfficeScene");
  const Scene = new Function("Application", "Container", "Graphics", "DeskManager", "Pathfinder",
    "walkableGrid", "contactShadow", "LIGHT", "SHADOW_COLOR", "ambient", "isoToScreen", "SIZE", "wallHeight",
    code + "\nreturn OfficeScene;")(class {}, Container, Graphics, class {}, class {},
      walkableGrid, contactShadow, LIGHT, SHADOW_COLOR, ambient, isoToScreen, SIZE, wallHeight);
  const scene = new Scene(() => {}, () => {});
  const sprite = new Container();
  sprite.position.set(48, 72);
  const shadow = scene.castShadow("agent", sprite.x, sprite.y);
  scene.agentShadows.push({ sprite, shadow });
  assert.equal(scene.shadowLayer.children.length, 1);
  assert.deepEqual([shadow.x, shadow.y], [54, 75]);
  assert.deepEqual(shadow.shapes, [[0, 0, 22, 9]]);
  const created = graphicsCount;
  sprite.position.set(-16, 200);
  scene.updateAgentShadows();
  assert.deepEqual([shadow.x, shadow.y], [-10, 203]);
  sprite.visible = false;
  scene.updateAgentShadows();
  assert.equal(shadow.visible, false);
  sprite.visible = true;
  scene.reduced = true;
  scene.updateAgentShadows();
  assert.equal(shadow.visible, true, "static shadows remain with reduced motion");
  sprite.renderable = false;
  scene.updateAgentShadows();
  assert.equal(shadow.visible, false);
  assert.equal(graphicsCount, created);
  assert.equal(scene.shadowLayer.children[0], shadow);
  scene.drawLighting();
  assert.equal(scene.lightLayer.children[0].blendMode, "multiply");
  const pools = scene.lightLayer.children[1];
  assert.equal(pools.children.filter((child) => child.blendMode === "add").length, 9);
  for (const pool of pools.children.filter((child) => child.blendMode === "add")) {
    assert.equal(pool.shapes.length, 3);
    assert.ok(pool.fills.every(({ alpha }) => alpha <= 0.2));
  }
  scene.drawLighting();
  assert.equal(scene.lightLayer.children.length, 3, "resize replaces rather than accumulates lights");
});
