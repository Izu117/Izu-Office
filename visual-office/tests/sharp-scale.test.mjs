import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FALLBACK_MAX_TEXTURE, MAX_SHARP_FACTOR, prescaleSize, sharpFactor } from "../src/sharp-scale.ts";

const source = readFileSync(new URL("../src/vendor/office-ai/renderer/BackdropScene.ts", import.meta.url), "utf8");

test("sharpFactor keeps the 2x default and only reaches 3x on a 3x-DPR screen", () => {
  assert.equal(MAX_SHARP_FACTOR, 3);
  assert.equal(FALLBACK_MAX_TEXTURE, 4096);
  for (const dpr of [1, 1.25, 1.5, 1.75, 2]) assert.equal(sharpFactor(dpr, 16384), 2);
  assert.equal(sharpFactor(2.5, 16384), 3);
  assert.equal(sharpFactor(3, 16384), 3);
  // Unusable input falls back to the documented defaults instead of NaN or 0.
  for (const dpr of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(sharpFactor(dpr, 4096), 2);
});

test("sharpFactor drops to 1x when the prescale would not fit the texture limit", () => {
  // The real backdrop (1376x768) fits twice on any 4096 GPU: 2752x1536.
  assert.equal(sharpFactor(2, 4096, 1376, 768), 2);
  assert.equal(sharpFactor(2, 3000, 1376, 768), 2);
  assert.equal(sharpFactor(2, 2700, 1376, 768), 1);
  assert.equal(sharpFactor(2, 2048, 1376, 768), 1);
  // 3x on a 3x screen is 4128 wide, just past the 4096 fallback, so it must settle on 2x.
  assert.equal(sharpFactor(3, 4096, 1376, 768), 2);
  assert.equal(sharpFactor(3, 16384, 1200, 900), 3);
  // Height is checked as well as width.
  assert.equal(sharpFactor(2, 4096, 100, 2100), 1);
  // 4096 stays the cap even when a driver reports a larger limit (2000 * 3 would fit in 16384 only).
  assert.equal(sharpFactor(3, 16384, 2000, 100), 2);
  for (const limit of [0, -4096, Number.NaN, undefined]) {
    assert.equal(sharpFactor(2, limit, 1376, 768), 2);
  }
});

test("prescaleSize returns exact integer multiples and never shrinks", () => {
  assert.deepEqual(prescaleSize(1376, 768, 2), { width: 2752, height: 1536 });
  assert.deepEqual(prescaleSize(1376, 768, 3), { width: 4128, height: 2304 });
  assert.deepEqual(prescaleSize(1376, 768, 1), { width: 1376, height: 768 });
  for (const factor of [0, -2, Number.NaN]) {
    assert.deepEqual(prescaleSize(1376, 768, factor), { width: 1376, height: 768 });
  }
});

test("BackdropScene prescales only the backdrop and keeps logical sprite sizes", () => {
  const scale = prescaleSize(1376, 768, sharpFactor(2, FALLBACK_MAX_TEXTURE, 1376, 768));
  assert.deepEqual(scale, { width: 2752, height: 1536 });
  // One definition plus exactly one call: overlays and walkers keep plain bilinear textures.
  assert.equal(source.match(/prescaleBackdrop\(/g)?.length, 2);
  assert.match(source, /const maxTextureSize = gl \? Number\(gl\.getParameter\(gl\.MAX_TEXTURE_SIZE\)\) : FALLBACK_MAX_TEXTURE;/);
  assert.match(source, /context\.imageSmoothingEnabled = false;/);
  assert.match(source, /context\.drawImage\(texture\.source\.resource[^;]+, 0, 0, size\.width, size\.height\);/);
  assert.match(source, /prescaled\.source\.scaleMode = "linear";/);
  const smoothing = source.indexOf("context.imageSmoothingEnabled = false;");
  assert.ok(smoothing > 0 && smoothing < source.indexOf("context.drawImage("));
  // Logical coordinates are untouched: the sprites still use scene.data.image.w/h.
  assert.match(source, /this\.backdrop = this\.prescaleBackdrop\(painted, image\.w, image\.h\);/);
  assert.match(source, /backdrop\.width = this\.scene\.data\.image\.w;/);
  assert.match(source, /backdrop\.height = this\.scene\.data\.image\.h;/);
  assert.match(source, /patch\.width = backdrop\.width;/);
  assert.match(source, /patch\.height = backdrop\.height;/);
});
