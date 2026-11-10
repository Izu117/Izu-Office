import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { arcadeScreenRect, furniture, propAssets, scene1Assets, steamOrigin, walkableGrid } from "../src/layout.ts";

const manifest = JSON.parse(readFileSync(new URL("../public/static/props/props.json", import.meta.url)));
const kinds = ["prop_bookshelf", "prop_plant_large", "prop_floor_lamp", "prop_water_cooler",
  "prop_sofa", "prop_coffee_bar", "prop_server_rack_row", "prop_arcade"];

test("all eight prop kinds have PNGs and anchors identical to props.json", () => {
  assert.deepEqual(propAssets.map(({ kind }) => kind), kinds);
  for (const asset of propAssets) {
    const meta = manifest[asset.kind.slice(5)];
    assert.ok(meta, asset.kind);
    assert.equal(asset.file, meta.file);
    assert.deepEqual(asset.anchor, meta.anchor);
    assert.equal(asset.anchor.length, 2);
    for (const value of asset.anchor) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
    assert.match(asset.file, /\.png$/);
    const png = readFileSync(new URL("../public/static/props/" + asset.file, import.meta.url));
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), meta.w);
    assert.equal(png.readUInt32BE(20), meta.h);
    assert.ok(furniture.some(([, , kind]) => kind === asset.kind));
  }
});

test("furniture uses known kinds and preserves the ordered HEAD b0bd983 cells", () => {
  const atlas = JSON.parse(readFileSync(new URL("../public/static/tiles/office-tileset.json", import.meta.url)));
  const known = new Set([...Object.keys(atlas.frames), ...scene1Assets.map(({ kind }) => kind),
    ...kinds, "plant_small", "swatches"]);
  for (const [, , kind] of furniture) assert.ok(known.has(kind), kind);
  assert.deepEqual(furniture.map(([col, row]) => [col, row]), [
    [1, 1], [4, 1], [1, 4], [0, 5], [7, 1], [12, 2], [11, 5], [8, 5], [1, 7],
    [1, 10], [5, 11], [1, 11], [7, 7], [11, 8], [11, 12], [12, 6], [6, 12],
  ]);
});

test("walkableGrid equals the inline HEAD b0bd983 snapshot", () => {
  const snapshot = [
    "1111111111111",
    "1011011011111",
    "1111111111110",
    "1111111111111",
    "1011111111111",
    "0111111101101",
    "1111111111110",
    "1011111011111",
    "1111111111101",
    "1111111111111",
    "1011111111111",
    "1011101111111",
    "1111110111101",
  ].map((row) => [...row].map((cell) => cell === "1"));
  assert.deepEqual(walkableGrid, snapshot);
});

test("steam and arcade fractions stay inside the sprite", () => {
  for (const value of [...Object.values(steamOrigin), ...Object.values(arcadeScreenRect)]) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
  assert.ok(arcadeScreenRect.fx + arcadeScreenRect.fw <= 1);
  assert.ok(arcadeScreenRect.fy + arcadeScreenRect.fh <= 1);
});
