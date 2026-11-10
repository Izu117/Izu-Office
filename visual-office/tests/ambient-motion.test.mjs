import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { arcadeFlicker, lampPulse, plantSway, steamWisp, STEAM_PERIOD, windowDrift } from "../src/ambient-motion.ts";
import { ambient, contactShadow, LIGHT, SHADOW_COLOR } from "../src/lighting.ts";
import { arcadeScreenRect, propAssets, scene1Assets, steamOrigin, walkableGrid, SIZE, wallHeight } from "../src/layout.ts";
import { isoToScreen } from "../src/vendor/office-ai/renderer/utils/isometric.ts";

const source = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");

test("ambient functions are deterministic and bounded across times and phases", () => {
  for (let n = -1000; n <= 1000; n++) {
    const t = n / 37;
    for (let i = 0; i < 3; i++) {
      const wisp = steamWisp(t, i);
      assert.deepEqual(wisp, steamWisp(t, i));
      assert.ok(Math.abs(wisp.dx) <= 2 && wisp.dy >= -18 && wisp.dy <= 0);
      assert.ok(wisp.alpha >= 0 && wisp.alpha <= 0.22);
      assert.ok(wisp.scale >= 0.65 && wisp.scale <= 1.2);
      const loop = steamWisp(t + STEAM_PERIOD, i);
      for (const key of Object.keys(wisp)) assert.ok(Math.abs(wisp[key] - loop[key]) < 1e-10);
      for (const [fn, low, high] of [[plantSway, -0.027, 0.027], [lampPulse, 0.92, 1.08], [windowDrift, 0.97, 1.03]]) {
        const value = fn(t, i * 1.7);
        assert.equal(value, fn(t, i * 1.7));
        assert.ok(value >= low && value <= high);
      }
    }
    assert.equal(arcadeFlicker(t), arcadeFlicker(t));
    assert.ok([0, 1, 2].includes(arcadeFlicker(t)));
  }
});

test("arcade visits multiple steps with irregular holds between 0.36 and 0.72 seconds", () => {
  const visited = new Set();
  const holds = new Set();
  let last = arcadeFlicker(0), start = 0;
  for (let tick = 0; tick <= 10000; tick++) {
    const t = tick / 1000, value = arcadeFlicker(t);
    visited.add(value);
    if (value !== last) {
      const duration = t - start;
      assert.ok(duration >= 0.359 && duration <= 0.721, String(duration));
      holds.add(Math.round(duration * 100));
      start = t;
      last = value;
    }
    assert.ok(t - start < 1);
  }
  assert.ok(visited.size >= 2);
  assert.ok(holds.size >= 2);
});

test("ticker and ambient update paths mutate cached graphics without drawing or allocating", () => {
  assert.match(source, /from "\.\.\/\.\.\/\.\.\/ambient-motion"/);
  const ticker = source.slice(source.indexOf("this.app.ticker.add"), source.indexOf('this.focus("all")'));
  const update = source.slice(source.indexOf("  private tickAmbient("));
  for (const code of [ticker, update]) {
    assert.doesNotMatch(code, /new Graphics\(|new Container\(|\.ellipse\(|Array\.from|\.map\(|\.push\(|steamWisp\(/);
  }
  assert.match(ticker, /this\.tickAmbient\(ticker.deltaMS\)/);
  assert.match(update, /if \(document.hidden\) return/);
  assert.match(update, /if \(this.reduced\) \{\s*this.updateAmbient\(true\);\s*return;/);
  assert.match(source, /if \(reduced\) this.updateAmbient\(true\)/);
});

test("production display list freezes, resumes and refreshes pools without allocating on ticks", () => {
  let created = 0, drawn = 0;
  class Container {
    x = 0; y = 0; rotation = 0; zIndex = 0; children = [];
    _alpha = 1;
    set alpha(value) { this._alpha = Math.max(0, Math.min(1, value)); }
    get alpha() { return this._alpha; }
    scale = { x: 1, y: 1, set: (x, y = x) => { this.scale.x = x; this.scale.y = y; } };
    pivot = { set() {} };
    position = { set: (x, y) => { this.x = x; this.y = y; } };
    constructor() { created++; }
    addChild(...children) { this.children.push(...children); return children[0]; }
    removeChildren() { const children = this.children; this.children = []; return children; }
    destroy() { this.destroyed = true; }
  }
  class Graphics extends Container {
    ellipse() { drawn++; return this; }
    poly() { drawn++; return this; }
    roundRect() { drawn++; return this; }
    rect(...args) { this.rectArgs = args; drawn++; return this; }
    circle() { drawn++; return this; }
    stroke() { return this; }
    fill() { return this; }
  }
  class Sprite extends Container {
    anchor = { x: 0, y: 0, set: (x, y) => { this.anchor.x = x; this.anchor.y = y; } };
    constructor(texture) { super(); this.texture = texture; this.width = texture.width; this.height = texture.height; }
  }
  const code = stripTypeScriptTypes(source.replace(/private readonly (onSelect|onState):/g, "$1:"), { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("import.meta.env.BASE_URL", '"/"')
    .replace("export class OfficeScene", "class OfficeScene");
  const doc = { hidden: false };
  const Scene = new Function("Application", "Container", "Graphics", "DeskManager", "Pathfinder", "walkableGrid",
    "contactShadow", "LIGHT", "SHADOW_COLOR", "ambient", "isoToScreen", "SIZE", "wallHeight", "arcadeFlicker", "lampPulse",
    "plantSway", "steamWisp", "STEAM_PERIOD", "windowDrift", "document", "Sprite", "scene1Assets", "propAssets", "steamOrigin", "arcadeScreenRect", code + "\nreturn OfficeScene;")(
      class {}, Container, Graphics, class {}, class {}, walkableGrid, contactShadow, LIGHT, SHADOW_COLOR,
      ambient, isoToScreen, SIZE, wallHeight, arcadeFlicker, lampPulse, plantSway, steamWisp, STEAM_PERIOD, windowDrift, doc, Sprite, scene1Assets, propAssets, steamOrigin, arcadeScreenRect);
  const scene = new Scene(() => {}, () => {});
  const manifest = JSON.parse(readFileSync(new URL("../public/static/props/props.json", import.meta.url)));
  for (const asset of propAssets) {
    const meta = manifest[asset.kind.slice(5)];
    scene.scene1Textures.set(asset.kind, { width: meta.w, height: meta.h });
    scene.placeProp(asset.kind, 8, 5);
    const sprite = scene.agentLayer.children.findLast((child) => child instanceof Sprite);
    assert.equal(sprite.texture, scene.scene1Textures.get(asset.kind));
    assert.deepEqual([sprite.anchor.x, sprite.anchor.y], asset.anchor);
    assert.equal(sprite.zIndex, 13.1);
    const shadow = scene.shadowLayer.children.at(-1);
    const wide = ["prop_sofa", "prop_coffee_bar", "prop_server_rack_row"].includes(asset.kind);
    assert.equal(shadow.scale.x, wide ? 1.8 : 1);
    assert.equal(shadow.scale.y, wide ? 1.8 : 1);
    if (asset.kind === "prop_coffee_bar") {
      for (const entry of scene.steam) {
        assert.equal(entry.x, sprite.x + (steamOrigin.fx - asset.anchor[0]) * meta.w);
        assert.equal(entry.y, sprite.y + (steamOrigin.fy - asset.anchor[1]) * meta.h);
      }
    }
    if (asset.kind === "prop_arcade") {
      const screen = scene.arcadeScreens[0];
      assert.equal(screen.blendMode, "add");
      assert.deepEqual(screen.rectArgs, [0, 0, meta.w * arcadeScreenRect.fw, meta.h * arcadeScreenRect.fh]);
      assert.equal(screen.x, sprite.x + (arcadeScreenRect.fx - asset.anchor[0]) * meta.w);
      assert.equal(screen.y, sprite.y + (arcadeScreenRect.fy - asset.anchor[1]) * meta.h);
    }
  }
  scene.plant(1, 7, 0.8);
  scene.plant(7, 1, 0.8);
  scene.drawLighting();
  assert.equal(scene.steam.length, 3);
  assert.equal(scene.arcadeScreens.length, 1);
  assert.equal(scene.foliage.length, 2);
  assert.equal(scene.lampPools.length, 3);
  assert.equal(scene.windowPools.length, 6);
  const counts = [created, drawn];
  const screenAlphas = new Set();
  for (let i = 0; i < 40; i++) {
    scene.tickAmbient(25);
    for (const screen of scene.arcadeScreens) {
      assert.ok(screen.alpha >= 0 && screen.alpha <= 0.25);
      screenAlphas.add(screen.alpha);
    }
  }
  assert.ok(screenAlphas.size >= 2);
  assert.deepEqual([created, drawn], counts);
  assert.ok(scene.steam.some(({ graphic }) => graphic.alpha > 0));
  assert.notEqual(scene.foliage[0].rotation, scene.foliage[1].rotation);
  assert.ok(scene.lampPools[0].alpha > 0.5, "pools retain alpha headroom for brighter half of pulse");
  const time = scene.ambientTime, alpha = scene.lampPools[0].alpha;
  doc.hidden = true;
  scene.tickAmbient(1000);
  assert.equal(scene.ambientTime, time);
  assert.equal(scene.lampPools[0].alpha, alpha);
  scene.setReducedMotion(true);
  doc.hidden = false;
  scene.tickAmbient(1000);
  assert.equal(scene.ambientTime, time);
  for (const pool of [...scene.lampPools, ...scene.windowPools]) assert.equal(pool.alpha, 0.5);
  for (const screen of scene.arcadeScreens) assert.equal(screen.alpha, 0.1);
  for (const leaf of scene.foliage) assert.equal(leaf.rotation, 0);
  for (const { graphic, x, y } of scene.steam) {
    assert.deepEqual([graphic.x, graphic.y, graphic.alpha, graphic.scale.x], [x, y, 0, 1]);
  }
  const old = [...scene.lampPools, ...scene.windowPools];
  scene.drawLighting();
  assert.equal(scene.lampPools.length, 3);
  assert.equal(scene.windowPools.length, 6);
  assert.ok([...scene.lampPools, ...scene.windowPools].every((pool) => !old.includes(pool) && pool.alpha === 0.5));
  scene.setReducedMotion(false);
  scene.tickAmbient(25);
  assert.ok(scene.ambientTime > time);
});
