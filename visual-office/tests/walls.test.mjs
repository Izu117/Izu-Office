import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { overviewCamera, SIZE, walkableGrid, wallHeight, windowSlots } from "../src/layout.ts";
import { isoToScreen } from "../src/vendor/office-ai/renderer/utils/isometric.ts";

const source = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");
const top = isoToScreen(-1, -1);
const polygon = (wall) => {
  const end = wall === "left" ? isoToScreen(-1, SIZE - 1) : isoToScreen(SIZE - 1, -1);
  return [top, end, { x: end.x, y: end.y - wallHeight }, { x: top.x, y: top.y - wallHeight }];
};

test("walls and lighting share the exported 88px height without old wall literals", () => {
  assert.equal(wallHeight, 88);
  assert.doesNotMatch(source, /-\s+44\b/);
  for (const method of ["drawBackWalls", "drawLighting"]) {
    const body = source.slice(source.indexOf(`  private ${method}(`)).split(/\n  private /)[0];
    assert.match(body, /top\.y - wallHeight/);
    assert.match(body, /(?:end|right)\.y - wallHeight/);
  }
});

test("six window centers use the requested fractions and lie inside their wall polygons", () => {
  assert.equal(windowSlots.length, 6);
  for (const wall of ["left", "right"]) {
    const slots = windowSlots.filter((slot) => slot.wall === wall);
    assert.deepEqual(slots.map(({ t }) => t), [2.5 / 13, 6.5 / 13, 10.5 / 13]);
    const vertices = polygon(wall);
    for (const slot of slots) {
      assert.ok(slot.t > 0 && slot.t < 1);
      const base = isoToScreen(slot.col, slot.row);
      assert.equal(slot.x, base.x);
      assert.equal(slot.y, base.y - 0.55 * wallHeight);
      const sides = vertices.map((a, i) => {
        const b = vertices[(i + 1) % vertices.length];
        return (b.x - a.x) * (slot.y - a.y) - (b.y - a.y) * (slot.x - a.x);
      });
      assert.ok(sides.every((side) => side > 0) || sides.every((side) => side < 0));
      assert.equal(slot.file, `window_${wall}.png`);
    }
  }
});

test("supplied window textures exist as 84x100 PNGs and are loaded by the scene", () => {
  for (const file of ["window_left.png", "window_right.png"]) {
    const png = readFileSync(new URL("../public/static/props/" + file, import.meta.url));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 84);
    assert.equal(png.readUInt32BE(20), 100);
    assert.ok(source.includes(`"${file}"`));
  }
});

test("production wall display list keeps trims, seams and six centered sprites on floorLayer", () => {
  class Container {
    children = [];
    addChild(child) { this.children.push(child); }
  }
  class Graphics extends Container {
    polygons = []; strokes = []; lines = [];
    poly(points) { this.polygons.push(points); return this; }
    fill() { return this; }
    stroke(style) { this.strokes.push(style); return this; }
    moveTo(x, y) { this.lines.push([x, y]); return this; }
    lineTo(x, y) { this.lines.at(-1).push(x, y); return this; }
  }
  class Sprite {
    anchor = { set: (x, y) => { this.anchorValue = [x, y]; } };
    position = { set: (x, y) => { this.positionValue = [x, y]; } };
    constructor(texture) { this.texture = texture; }
  }
  const code = stripTypeScriptTypes(source.replace(/private readonly (onSelect|onState):/g, "$1:"), { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("import.meta.env.BASE_URL", '"/"')
    .replace("export class OfficeScene", "class OfficeScene");
  const inputs = { Application: class {}, Container, Graphics, Sprite, DeskManager: class {}, Pathfinder: class {},
    walkableGrid, isoToScreen, SIZE, wallHeight, windowSlots };
  const Scene = new Function(...Object.keys(inputs), code + "\nreturn OfficeScene;")(...Object.values(inputs));
  const scene = new Scene(() => {}, () => {});
  for (const slot of windowSlots) scene.scene1Textures.set(slot.file, { file: slot.file });
  scene.drawBackWalls();
  const [wall, ...windows] = scene.floorLayer.children;
  assert.equal(windows.length, 6);
  assert.equal(wall.polygons.length, 4);
  for (const [index, name] of ["left", "right"].entries()) {
    assert.deepEqual(wall.polygons[index * 2], polygon(name).flatMap(({ x, y }) => [x, y]));
    const baseboard = wall.polygons[index * 2 + 1];
    assert.equal(baseboard[3] - baseboard[5], 6);
    assert.equal(baseboard[1] - baseboard[7], 6);
  }
  assert.equal(wall.lines.length, 2 * (SIZE - 1) + 2);
  assert.equal(wall.strokes.filter(({ width }) => width === 3).length, 2);
  for (const [index, sprite] of windows.entries()) {
    const slot = windowSlots[index];
    assert.deepEqual(sprite.anchorValue, [0.5, 0.5]);
    assert.deepEqual(sprite.positionValue, [slot.x, slot.y]);
    assert.equal(sprite.texture.file, slot.file);
  }
});

test("overview fits taller walls and window extents at both desktop sizes", () => {
  // Union the existing board/sign/slab bounds with the new walls and native-size sprites.
  const points = [ { x: -833, y: -228 }, { x: 833, y: 782 },
    ...polygon("left"), ...polygon("right"),
    ...windowSlots.flatMap(({ x, y }) => [{ x: x - 42, y: y - 50 }, { x: x + 42, y: y + 50 }]) ];
  const minX = Math.min(...points.map(({ x }) => x)), minY = Math.min(...points.map(({ y }) => y));
  const maxX = Math.max(...points.map(({ x }) => x)), maxY = Math.max(...points.map(({ y }) => y));
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  for (const [width, height] of [[1440, 900], [900, 700]]) {
    const { zoom, center } = overviewCamera(width, height, bounds);
    const focus = isoToScreen(center.col, center.row);
    for (const point of points) {
      const x = width / 2 + (point.x - focus.x) * zoom;
      const y = height / 2 + (point.y - focus.y) * zoom;
      assert.ok(x >= 12 - 1e-9 && x <= width - 12 + 1e-9);
      assert.ok(y >= 12 - 1e-9 && y <= height - 12 + 1e-9);
    }
  }
});

test("taller walls preserve the b0bd983 walkable grid", () => {
  assert.deepEqual(walkableGrid.map((row) => row.map(Number).join("")), [
    "1111111111111", "1011011011111", "1111111111110", "1111111111111", "1011111111111",
    "0111111101101", "1111111111110", "1011111011111", "1111111111101", "1111111111111",
    "1011111111111", "1011101111111", "1111110111101",
  ]);
});
