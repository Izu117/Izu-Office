import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stripTypeScriptTypes } from "node:module";
import { SceneV2, walkFacing, frameAt } from "../src/scene-v2.ts";
import { IdleBehavior } from "../src/idle-behavior.ts";
import { agents } from "../src/demo.ts";
import { clockMinutes, mixColor, skyAt } from "../src/day-night.ts";
import { CLOCK, DIGIT_SEGMENTS, SEGMENTS, clockPlate, formatMinutes } from "../src/wall-clock.ts";

const raw = JSON.parse(readFileSync(new URL("../public/static/scene/scene.json", import.meta.url), "utf8"));
const scene = new SceneV2(raw);
const pair = (a, b) => [a, b].sort().join("/");

test("the real scene validates, exposes seats/rest, and parses JSON text", () => {
  assert.equal(scene.data.image.w, 1376);
  assert.equal(scene.data.image.h, 768);
  assert.equal(scene.seatForAgent("claude").agent, "claude");
  assert.equal(scene.seatForAgent("deepseek-03"), undefined);
  assert.equal(scene.restSpots().length, raw.rest.length);
  assert.deepEqual(new SceneV2(JSON.stringify(raw)).data, raw);
});

test("every graph node is connected to every other by existing edges", () => {
  const edges = new Set(raw.edges.map(([a, b]) => pair(a, b)));
  for (const from of Object.keys(raw.nodes)) for (const to of Object.keys(raw.nodes)) {
    const path = scene.shortestPath(from, to);
    assert.equal(path[0], from);
    assert.equal(path.at(-1), to);
    for (let i = 1; i < path.length; i++) assert.ok(edges.has(pair(path[i - 1], path[i])));
  }
});

test("all seat/rest pairs route through their exact anchors and only existing graph edges", () => {
  const points = [...raw.seats, ...raw.rest];
  const edges = new Set(raw.edges.map(([a, b]) => pair(a, b)));
  for (const from of points) for (const to of points) {
    const path = scene.route(from, to);
    assert.deepEqual(path[0], { x: from.x, y: from.y });
    assert.deepEqual(path.at(-1), { x: to.x, y: to.y });
    const nodes = scene.shortestPath(from.via, to.via);
    assert.equal(nodes[0], from.via);
    assert.equal(nodes.at(-1), to.via);
    for (let i = 1; i < nodes.length; i++) assert.ok(edges.has(pair(nodes[i - 1], nodes[i])));
    // Smoothing only drops waypoints: what is left is an ordered subset of the graph path, and every leg is clear.
    const chain = nodes.map((name) => ({ x: raw.nodes[name][0], y: raw.nodes[name][1] }));
    let cursor = 0;
    path.slice(1, -1).forEach((point, i) => {
      const found = chain.findIndex((node, index) => index >= cursor && node.x === point.x && node.y === point.y);
      assert.ok(found >= 0, `${from.id}->${to.id}: waypoint (${point.x},${point.y}) is not a later graph node`);
      // A leg that skips graph nodes is a shortcut: it must be clear of every blocker and occluder.
      if (found > cursor) assert.ok(scene.clearLine(path[i], point, new Set([from.id, to.id])), `${from.id}->${to.id}: shortcut to (${point.x},${point.y}) is not clear`);
      cursor = found + 1;
    });
    if (cursor < chain.length - 1 || chain.length === 0) {
      assert.ok(scene.clearLine(path.at(-2), path.at(-1), new Set([from.id, to.id])), `${from.id}->${to.id}: final shortcut is not clear`);
    }
  }
});

test("Dijkstra minimizes pixel length rather than edge count", () => {
  const fixture = structuredClone(raw);
  fixture.nodes = { a: [10, 10], b: [1000, 10], c: [10, 40], d: [10, 20], e: [10, 30] };
  fixture.edges = [["a", "b"], ["b", "c"], ["a", "d"], ["d", "e"], ["e", "c"]];
  fixture.seats = []; fixture.rest = [];
  assert.deepEqual(new SceneV2(fixture).shortestPath("a", "c"), ["a", "d", "e", "c"]);
});

test("camera fits 1440x900 and 900x700 with 12px margins and a 2x cap", () => {
  for (const [w, h] of [[1440, 900], [900, 700], [5000, 5000]]) {
    const camera = scene.fitCamera(w, h);
    assert.ok(camera.scale > 0 && camera.scale <= 2);
    assert.ok(camera.x >= 12 && camera.y >= 12);
    assert.ok(camera.x + raw.image.w * camera.scale <= w - 12 + 1e-9);
    assert.ok(camera.y + raw.image.h * camera.scale <= h - 12 + 1e-9);
  }
  assert.equal(scene.fitCamera(5000, 5000).scale, 2);
});

test("unknown via and disconnected nodes are rejected", () => {
  const via = structuredClone(raw);
  via.seats[0].via = "missing";
  assert.throws(() => new SceneV2(via), /unknown via/);
  const disconnected = structuredClone(raw);
  disconnected.nodes.isolated = [1, 1];
  assert.throws(() => new SceneV2(disconnected), /disconnected/);
  assert.throws(() => scene.shortestPath("missing", "plat"), /unknown route node/);
});

test("duplicate ids, duplicate assigned agents, bad edges and out-of-image points are rejected", () => {
  const changes = [
    (data) => { data.rest[0].id = data.seats[0].id; },
    (data) => { data.seats[1].agent = data.seats[0].agent; },
    (data) => { data.edges.push(["plat", "unknown"]); },
    (data) => { data.rest[0].x = data.image.w; },
    (data) => { data.nodes.plat = [-1, 10]; },
    (data) => { data.image.h = 0; },
    (data) => { data.occluders = [{ baseY: 40, polygon: [[0, 0], [20, 20], [9999, 20]] }]; },
  ];
  for (const change of changes) {
    const data = structuredClone(raw);
    change(data);
    assert.throws(() => new SceneV2(data), /Invalid scene/);
  }
});

test("valid polygon occluders are accepted", () => {
  const data = structuredClone(raw);
  data.occluders = [{ baseY: 40, polygon: [[0, 0], [20, 0], [20, 40]] }];
  assert.equal(new SceneV2(data).data.occluders.length, 1);
});

test("main defaults to Scene V2 (also ?scene=v2); the old scene needs the exact ?scene=v1 flag", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /import \{ OfficeScene \} from "\.\/vendor\/office-ai\/renderer\/OfficeScene"/);
  assert.match(main, /const Scene = new URLSearchParams\(location\.search\)\.get\("scene"\) === "v1" \? OfficeScene : BackdropScene;/);
  assert.match(main, /const scene = new Scene\(selectAgent, updateState\);/);
});

function sourceClass(file, name, bindings) {
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/" + file, import.meta.url), "utf8");
  const code = stripTypeScriptTypes(source, { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replaceAll("import.meta.env.BASE_URL", '"/"')
    .replace("export class " + name, "class " + name);
  return new Function(...Object.keys(bindings), code + "\nreturn " + name)(...Object.values(bindings));
}


const walk = JSON.parse(readFileSync(new URL("../public/static/scene/walk/walk.json", import.meta.url), "utf8"));
function pngSize(file) {
  const bytes = readFileSync(new URL("../public/static/scene/" + file, import.meta.url));
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("cast covers every assigned seat and resolves an existing walk character", () => {
  for (const seat of raw.seats) if (seat.agent) assert.ok(walk.characters[raw.cast[seat.agent]]);
});

test("every walk PNG is exactly one row of four declared cells", () => {
  for (const character of Object.values(walk.characters)) {
    assert.equal(character.frames, 4);
    assert.ok(character.scale >= 0.35 && character.scale <= 0.5, "walker scale stays near the seated figures");
    for (const [file, cell] of [[character.front, character.cell], [character.back, character.backCell ?? character.cell]]) {
      if (file) assert.deepEqual(pngSize("walk/" + file), [4 * cell[0], cell[1]], file);
    }
  }
});

test("every overlay exists at pixelScale size and fits the backdrop", () => {
  for (const point of [...raw.seats, ...raw.rest]) if (point.overlay) {
    const o = point.overlay;
    assert.deepEqual(pngSize(o.file), [o.w * (raw.image.pixelScale ?? 1), o.h * (raw.image.pixelScale ?? 1)], o.file);
    assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= raw.image.w && o.y + o.h <= raw.image.h);
  }
});

test("missing cast, malformed overlays and invalid agent restrictions are rejected", () => {
  // No shipped point carries painted art any more (claude-lora stands; its seated PNG is kept only for rollback): give one a valid overlay to mutate.
  const painted = (data) => {
    const seat = data.seats.find((s) => s.id === "claude-lora");
    seat.overlay = { file: "actors/claude_lora_seated.png", x: 333, y: 233, w: 74, h: 128 };
    return seat;
  };
  for (const change of [
    (d) => { delete d.cast; },
    (d) => { delete d.cast[d.seats[0].agent]; },
    (d) => { d.cast.claude = ""; },
    (d) => { painted(d).overlay.x = -1; },
    (d) => { painted(d).overlay.w = d.image.w; },
    (d) => { painted(d).overlay.h = 0; },
    (d) => { painted(d).overlay = null; },
    (d) => { d.rest[0].agents = "gemini"; },
  ]) {
    const data = structuredClone(raw); change(data);
    assert.throws(() => new SceneV2(data), /Invalid scene/);
  }
});

test("walkFacing covers quadrants, axes and zero", () => {
  for (const [dx, dy, strip, mirror] of [
    [1, 1, "front", false], [-1, 1, "front", true],
    [-1, -1, "back", false], [1, -1, "back", true],
    [0, 1, "front", false], [0, -1, "back", false],
    [-1, 0, "front", true], [1, 0, "front", false], [0, 0, "front", false],
  ]) assert.deepEqual(walkFacing(dx, dy), { strip, mirror });
});

test("rest selection picks the first free standing spot in list order", () => {
  assert.ok(raw.rest.every((spot) => spot.pose === "stand" && !spot.overlay && spot.agents === undefined),
    "every rest spot is a standing spot without painted art or per-agent restrictions");
  assert.equal(scene.restSpotFor("gemini", new Set()).id, "coffee-1", "standing spots are shared: no allowed-overlay tier remains");
  assert.equal(scene.restSpotFor("sol-lab", new Set()).id, "coffee-1");
  assert.equal(scene.restSpotFor("sol-web", new Map([["coffee-1", "sol-lab"]])).id, "coffee-2");
  assert.equal(scene.restSpotFor("claude", new Set(["coffee-1", "coffee-2"])).id, "arcade");
  const occupied = new Set(raw.rest.map((spot) => spot.id));
  assert.equal(scene.restSpotFor("claude-lora", occupied), undefined, "no spot left when all standing spots are taken");
});

test("rest spot faces are validated at construction like seat faces", () => {
  const typo = structuredClone(raw);
  typo.rest[0].face = "nE";
  assert.throws(() => new SceneV2(typo), /Invalid scene: rest face coffee-1/);
  const omitted = structuredClone(raw);
  delete omitted.rest[0].face;
  assert.equal(new SceneV2(omitted).data.rest[0].face, undefined, "a rest spot may still omit its facing");
  omitted.rest[0].face = "sw";
  assert.equal(new SceneV2(omitted).data.rest[0].face, "sw");
});

test("frameAt advances at 8 fps and cycles four frames", () => {
  assert.deepEqual([0, 124, 125, 249, 250, 375, 499, 500, 625, 1000].map(frameAt), [0, 0, 1, 1, 2, 3, 3, 0, 1, 0]);
});

class MockContainer {
  x = 0; y = 0; children = []; visible = true;
  position = { set: (x, y) => { this.x = x; this.y = y; } };
  scale = { x: 1, y: 1, set(x, y = x) { this.x = x; this.y = y; } };
  anchor = { set: (x, y = x) => { this.anchor.x = x; this.anchor.y = y; } };
  addChild(...children) { this.children.push(...children); }
  destroy() { this.destroyed = true; }
}
class MockSprite extends MockContainer { constructor(texture) { super(); this.texture = texture; } }
class MockGraphics extends MockContainer {
  clears = 0;
  rect() { return this; }
  poly() { return this; }
  circle() { return this; }
  fill() { return this; }
  clear() { this.clears++; return this; }
}
class MockRectangle { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } }
class MockTexture {
  constructor(options) { Object.assign(this, options); }
  destroy(source) { this.destroyed = true; this.sourceDestroyed = source; }
}
const Walker = sourceClass("WalkerSprite.ts", "WalkerSprite", {
  Sprite: MockSprite, Texture: MockTexture, Rectangle: MockRectangle, walkFacing, frameAt,
});
const fixtureCharacter = { frames: 4, cell: [120, 200], backCell: [100, 180], scale: 0.5 };
const makeWalker = (back = true) => new Walker(fixtureCharacter,
  { source: {}, width: 480, height: 200 }, back ? { source: {}, width: 400, height: 180 } : undefined);

test("walker prebuilds frames, anchors at feet, mirrors, stands and cleans frames without destroying sources", () => {
  const walker = makeWalker();
  assert.deepEqual([walker.anchor.x, walker.anchor.y], [0.5, 1]);
  assert.equal(walker.texture.frame.x, 120);
  const frames = [...walker.frontFrames, ...walker.backFrames];
  walker.face(10, -10); walker.step(250);
  assert.equal(walker.texture, frames[6]);
  assert.equal(walker.scale.x, -0.5);
  assert.equal(walker.scale.y, 0.5);
  walker.face(-10, 10); walker.step(375);
  assert.equal(walker.texture, frames[3]);
  walker.stand();
  assert.equal(walker.texture, frames[1]);
  assert.equal(walker.scale.x, 0.5);
  assert.equal(walker.texture.source.scaleMode, "linear");
  const fallback = makeWalker(false);
  fallback.face(-10, -10); fallback.step(125);
  assert.equal(fallback.texture, fallback.frontFrames[1]);
  assert.equal(fallback.frontFrames, fallback.backFrames);
  walker.destroyFrames();
  assert.ok(frames.every((frame) => frame.destroyed && frame.sourceDestroyed === false));
  assert.throws(() => new Walker(fixtureCharacter, { source: {}, width: 479, height: 200 }), /dimensions/);
});

test("a near-vertical turn across front/back strips takes walkFacing's mirror instead of keeping the old one", () => {
  const walker = makeWalker();
  walker.face(10, -10);
  assert.equal(walker.frames, walker.backFrames);
  assert.ok(walker.scale.x < 0, "walking back and to the right mirrors the back strip");
  walker.face(15, 93);
  assert.equal(walker.frames, walker.frontFrames, "the strip flips to front");
  assert.equal(walker.scale.x, 0.5, "a new strip must not inherit the back strip's mirror");
  // The keep-mirror branch still applies while the strip stays the same.
  walker.face(-10, 10);
  assert.ok(walker.scale.x < 0);
  walker.face(2, 50);
  assert.equal(walker.frames, walker.frontFrames);
  assert.ok(walker.scale.x < 0, "same front strip: near-vertical drift keeps the current mirror");
  // A character without back art still tracks the logical strip, not the shared frame array.
  const fallback = makeWalker(false);
  fallback.face(10, -10);
  fallback.face(15, 93);
  assert.equal(fallback.scale.x, 0.5, "back to front is a strip change even when both strips share frames");
  // Force and long segments always apply walkFacing.
  walker.face(100, -100, true);
  assert.equal(walker.frames, walker.backFrames);
  assert.ok(walker.scale.x < 0);
  walker.face(100, 100);
  assert.equal(walker.frames, walker.frontFrames);
  assert.equal(walker.scale.x, 0.5);
});

test("stand() clears the facing memory so the first short or near-vertical leg uses walkFacing", () => {
  const walker = makeWalker();
  walker.face(10, -10);
  walker.stand();
  walker.face(2, -3);
  assert.equal(walker.frames, walker.backFrames, "a short first leg after stand() is not ignored");
  assert.equal(walker.scale.x, -0.5);
  walker.step(125);
  assert.equal(walker.texture, walker.backFrames[1]);
  walker.stand();
  walker.face(1, -20);
  assert.equal(walker.frames, walker.backFrames);
  assert.ok(walker.scale.x < 0, "a near-vertical first leg after stand() uses walkFacing's mirror, not the stale one");
});

function rendererFixture(search = "?clock=12:00") {
  const clock = { search };
  const Renderer = sourceClass("BackdropScene.ts", "BackdropScene", {
    Application: class {}, Container: MockContainer, Graphics: MockGraphics, SceneV2, Rectangle: MockRectangle,
    IdleBehavior, agents, document: { hidden: false }, mixColor, skyAt, clockMinutes, location: clock,
    CLOCK, clockPlate, DIGIT_SEGMENTS, formatMinutes, SEGMENTS,
  });
  const states = [];
  const renderer = new Renderer(() => {}, (id, state) => states.push([id, state]));
  renderer.scene = scene;
  for (const point of [...raw.seats, ...raw.rest]) if (point.overlay) {
    renderer.textures.set("/static/scene/" + point.overlay.file, { file: point.overlay.file });
  }
  const makeActor = (id) => {
    const seat = scene.seatForAgent(id);
    const actor = { walker: makeWalker(), overlay: new MockSprite(), label: new MockContainer(),
      seat, point: seat, hovered: false, path: [], index: 0, elapsed: 0 };
    renderer.actors.set(id, actor);
    renderer.showPoint(actor);
    return actor;
  };
  return { renderer, states, makeActor, clock };
}

test("the time-of-day grade eases all the way to the night target at 60 fps and 30 fps", () => {
  for (const fps of [60, 30]) {
    const { renderer, clock } = rendererFixture("?clock=12:00");
    renderer.grade = { tint: 0 };
    renderer.windowShade = { tint: 0 };
    renderer.windowLight = { alpha: 0 };
    renderer.lampGlow = { alpha: 0 };
    renderer.arcadeGlow = { tint: 0, alpha: 0 };
    const frame = 1000 / fps;
    renderer.updateLight(frame); // seed the eased sky at noon
    assert.equal(renderer.grade.tint, 0xffffff);
    clock.search = "?clock=23:00";
    for (let spent = 0; spent < 20_000; spent += frame) renderer.updateLight(frame);
    for (const shift of [16, 8, 0]) {
      const got = (renderer.grade.tint >> shift) & 0xff;
      const want = (0x9aa6d4 >> shift) & 0xff;
      assert.ok(Math.abs(got - want) <= 1,
        `${fps} fps converges to night (got #${renderer.grade.tint.toString(16).padStart(6, "0")})`);
    }
    assert.ok(Math.abs(renderer.lampGlow.alpha - 1) < 0.01, "the lamp easing still reaches its night value");
    assert.ok(renderer.windowLight.alpha < 0.01, "the window easing still reaches its night value");
  }
});

test("the wall clock sits above the grade, follows the pin and redraws only when the minute changes", () => {
  const { renderer, clock } = rendererFixture("?clock=23:58");
  const layers = renderer.lightLayers(1376, 768);
  const segments = renderer.clockSegments;
  assert.equal(layers.at(-2), renderer.clockPlateLayer, "the plate draws after the time-of-day layers");
  assert.equal(layers.at(-1), segments, "the clock faces stay below labelsLayer");
  assert.equal(segments.eventMode, "none");
  renderer.updateLight(1000);
  assert.equal(renderer.clockText, "23:58");
  const redraws = segments.clears;
  renderer.updateLight(1000);
  assert.equal(segments.clears, redraws, "no redraw while the minute string is unchanged");
  renderer.setReducedMotion(true);
  clock.search = "?clock=00:01";
  for (let spent = 0; spent < 1000; spent += 100) renderer.onTick({ deltaMS: 100 });
  assert.equal(renderer.clockText, "00:01", "reduced motion still advances the clock");
  assert.equal(segments.clears, redraws + 1, "one redraw on the minute change");
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/BackdropScene.ts", import.meta.url), "utf8");
  assert.match(source, /this\.app\.ticker\.maxFPS = 60;/, "the ticker is capped at 60 fps");
});

test("renderer uses native overlay coordinates, selection/hover labels and only allowed rest art", () => {
  const { renderer, makeActor } = rendererFixture();
  const actor = makeActor("claude-lora");
  assert.equal(actor.walker.visible, true, "claude-lora stands in its canonical walking sprite beside the desk");
  assert.equal(actor.overlay.visible, false);
  assert.equal(actor.seat.overlay, undefined);
  assert.equal(actor.label.visible, false);
  renderer.selectAgent("claude-lora"); assert.equal(actor.label.visible, true);
  renderer.selectAgent("claude"); actor.hovered = true; renderer.updateLabel("claude-lora", actor);
  assert.equal(actor.label.visible, true);
  actor.point = scene.data.rest.find((spot) => spot.id === "arcade");
  renderer.showPoint(actor);
  assert.equal(actor.overlay.visible, false);
  assert.equal(actor.walker.visible, true);
});

test("renderer reserves rest spots, queues commands, preserves pool semantics and snaps reduced motion", () => {
  const { renderer, states, makeActor } = rendererFixture();
  const a = makeActor("claude"), b = makeActor("sol-lab"), pool = makeActor("deepseek-01");
  renderer.setDemoState("deepseek-01", "walking");
  renderer.setDemoState("missing", "idle");
  assert.equal(pool.target, undefined);
  renderer.setDemoState("claude", "idle");
  renderer.setDemoState("sol-lab", "idle");
  assert.equal(a.target.id, "coffee-1");
  assert.equal(b.target.id, "coffee-2");
  assert.deepEqual(a.path, scene.route(a.seat, a.target));
  renderer.setDemoState("claude", "working");
  assert.equal(a.queued, "working");
  renderer.setReducedMotion(true);
  assert.equal(a.point, a.seat);
  assert.equal(a.target, undefined);
  assert.equal(a.overlay.visible, false, "the hub seat now stands beside the desk: no painted seated art");
  assert.equal(a.walker.visible, true);
  assert.equal(a.walker.texture, a.walker.backFrames[1], "seat claude face ne: back view, frame 1");
  assert.equal(b.point.id, "coffee-2");
  assert.equal(b.overlay.visible, false, "standing spots carry no painted art");
  assert.equal(b.walker.visible, true);
  assert.equal(renderer.occupied.size, 1);
  assert.ok(states.some(([id, state]) => id === "claude" && state === "working"));
  renderer.setDemoState("sol-lab", "walking");
  assert.equal(b.point, b.seat);
  assert.equal(renderer.occupied.size, 0);
  assert.deepEqual(states.at(-1), ["sol-lab", "idle"]);
});

test("scene ticker carries distance across segments at 70 px/s, updates depth/labels and arrives once", () => {
  const { renderer, states, makeActor } = rendererFixture();
  const a = makeActor("gemini");
  renderer.setDemoState("gemini", "idle");
  assert.equal(a.overlay.visible, false);
  assert.equal(a.walker.visible, true);
  const target = a.target;
  a.walker.position.set(100, 100);
  a.path = [{ x: 100, y: 100 }, { x: 103, y: 100 }, { x: 103, y: 110 }];
  a.index = 1;
  renderer.onTick({ deltaMS: 100 });
  assert.deepEqual([a.walker.x, a.walker.y, a.walker.zIndex], [103, 104, 104]);
  assert.deepEqual([a.label.x, a.label.y], [103, 108]);
  renderer.onTick({ deltaMS: 100 });
  assert.equal(a.point, target);
  assert.equal(a.target, undefined);
  assert.equal(a.overlay.visible, false, "the standing rest spot never paints a seated figure");
  assert.equal(a.walker.visible, true);
  assert.equal(a.walker.texture, a.walker.frontFrames[1], "coffee-1 face sw: planted front view (the fixture's stand cell is 1)");
  assert.ok(a.walker.scale.x < 0, "looking toward the counter");
  const count = states.length;
  renderer.onTick({ deltaMS: 100 });
  assert.equal(states.length, count);
});

test("standing rest arrivals use the spot's face and keep occupancy until returning home", () => {
  const { renderer, makeActor } = rendererFixture();
  const actor = makeActor("claude-lora");
  renderer.occupied.set("coffee-1", "sol-lab");
  renderer.occupied.set("coffee-2", "sol-web");
  renderer.setDemoState("claude-lora", "idle");
  assert.equal(actor.target.id, "arcade");
  const rest = actor.target;
  actor.arrive();
  assert.equal(actor.point.id, "arcade");
  assert.equal(actor.overlay.visible, false);
  assert.equal(actor.walker.visible, true);
  assert.equal(actor.walker.texture, actor.walker.backFrames[1], "arcade face ne: back strip, frame 1");
  assert.ok(actor.walker.scale.x < 0, "face ne mirrors the back view toward the cabinet");
  assert.equal(renderer.occupied.get(rest.id), "claude-lora");
  renderer.setDemoState("claude-lora", "reviewing");
  assert.equal(actor.target, actor.seat);
  assert.equal(renderer.occupied.get(rest.id), "claude-lora", "the spot stays reserved while walking home");
  actor.arrive();
  assert.equal(renderer.occupied.has(rest.id), false);
  // claude-lora stands beside its desk: back home it shows the walker, no seated overlay.
  assert.equal(actor.overlay.visible, false);
  assert.equal(actor.walker.visible, true);
});

function tripsFixture(...ids) {
  const fixture = rendererFixture();
  const actors = Object.fromEntries(ids.map((id) => [id, fixture.makeActor(id)]));
  const hidden = fixture.makeActor("claude-lora");
  hidden.projectClaude = true; hidden.absent = true; fixture.renderer.showPoint(hidden);
  fixture.renderer.startIdleTrips();
  return { ...fixture, actors, hidden };
}
const advance = (renderer, ms) => { for (let spent = 0; spent < ms; spent += 100) renderer.onTick({ deltaMS: 100 }); };

test("an idle character starts a silent leisure trip within a few seconds and the project Claude stays hidden", () => {
  const { renderer, states, actors, hidden } = tripsFixture("sol-lab", "claude");
  advance(renderer, 2_500);
  assert.ok(actors["sol-lab"].target, "the demo-idle character is already walking");
  assert.ok(["coffee-1", "coffee-2", "arcade", "cooler", "atm", "board"].includes(actors["sol-lab"].target.id),
    "idle trips only use the leisure rest spots");
  assert.equal(actors.claude.target, undefined, "a character the demo marks as working stays at its desk");
  assert.equal(hidden.target, undefined);
  assert.equal(hidden.walker.visible, false);
  assert.deepEqual(states, [], "idle trips never touch the roster or the live feed");
});

test("a real working state wins over an idle trip and sends the actor back to its desk", () => {
  const { renderer, states, actors } = tripsFixture("sol-lab");
  advance(renderer, 2_500);
  const actor = actors["sol-lab"];
  renderer.setDemoState("sol-lab", "working");
  assert.equal(actor.queued, undefined, "work is not queued behind the leisure detour");
  assert.equal(actor.leisure, undefined);
  assert.equal(actor.target.id, actor.seat.id, "heads straight back to the desk");
  actor.arrive();
  assert.deepEqual(states.at(-1), ["sol-lab", "working"]);
  advance(renderer, 20_000);
  assert.equal(actor.target, undefined, "no more idle trips while working");
  assert.equal(actor.point.id, actor.seat.id);
});

test("reduced motion pauses idle trips and idle trips only use free, unpainted standing spots", () => {
  // Fixed rng so departures are deterministic and the assertions below cannot pass vacuously.
  const original = Math.random;
  let fixture;
  try {
    Math.random = () => 0.4;
    fixture = tripsFixture("sol-lab", "gemini");
  } finally {
    Math.random = original;
  }
  const { renderer, actors } = fixture;
  renderer.setReducedMotion(true);
  advance(renderer, 20_000);
  assert.equal(actors["sol-lab"].target, undefined);
  renderer.setReducedMotion(false);
  renderer.setDemoState("gemini", "idle");
  actors.gemini.arrive?.();
  let checked = 0;
  for (let spent = 0; spent < 30_000; spent += 100) {
    renderer.onTick({ deltaMS: 100 });
    const claimed = new Map();
    for (const actor of Object.values(actors)) if (actor.target && actor.target !== actor.seat) {
      checked++;
      assert.ok(renderer.allowedSpot(actor.seat.agent, actor.target));
      assert.equal(actor.target.pose, "stand");
      assert.equal(actor.target.overlay, undefined);
      assert.equal(claimed.has(actor.target.id), false, "no two actors target the same rest spot");
      claimed.set(actor.target.id, actor.seat.agent);
      assert.equal(renderer.occupied.get(actor.target.id), actor.seat.agent);
    }
  }
  assert.ok(checked > 0, "at least one actor was actually seen walking to a rest spot");
  for (const id of ["sofa-1", "sofa-2", "stool-1", "stool-2"]) {
    assert.equal(raw.rest.some((spot) => spot.id === id), false, `${id} was removed from the scene`);
  }
});

test("leisure animates only what the art supports: coffee stands still, arcade hops and faces the cabinet, no sofa spots remain", () => {
  const { renderer, actors } = tripsFixture("sol-lab");
  const actor = actors["sol-lab"];
  actor.point = scene.data.rest.find((spot) => spot.id === "coffee-1");
  renderer.showPoint(actor);
  renderer.startLeisure(actor, "coffee");
  assert.equal(actor.overlay.visible, false, "the walker stands at the counter; no seated art");
  for (const clock of [0, 400, 2_000, 5_000]) {
    renderer.clock = clock; renderer.animateLeisure(actor);
    assert.equal(actor.walker.y, actor.point.y, "coffee characters stand still");
    assert.equal(actor.walker.x, actor.point.x);
  }
  actor.point = scene.data.rest.find((spot) => spot.id === "arcade");
  renderer.showPoint(actor);
  assert.ok(actor.walker.scale.x < 0, "mirrored back view: looking up-right toward the cabinet");
  assert.equal(actor.walker.texture, actor.walker.backFrames[1]);
  renderer.clock = 0;
  renderer.startLeisure(actor, "gaming");
  assert.equal(renderer.gaming, actor, "the arcade glow reads one reference, not a per-frame scan");
  renderer.clock = 140; renderer.animateLeisure(actor);
  assert.equal(actor.walker.y, actor.point.y - 1, "1 px hop on odd 140 ms beats");
  renderer.clock = 280; renderer.animateLeisure(actor);
  assert.equal(actor.walker.y, actor.point.y, "back on the floor on even beats");
  assert.equal(actor.walker.x, actor.point.x);
  assert.equal(raw.rest.some((spot) => spot.id.startsWith("sofa")), false, "the sofa rest spots are gone");
  renderer.stopLeisure(actor);
  assert.equal(actor.leisure, undefined);
  assert.equal(renderer.gaming, undefined);
});

test("routeFrom turns around mid-walk: starts exactly at the actor, ends at the seat, never longer than backing out", () => {
  const seat = scene.seatForAgent("sol-lab");
  const spot = scene.data.rest.find((item) => item.id === "coffee-1");
  const walkPath = scene.route(seat, spot);
  const length = (points) => points.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);
  for (let i = 1; i < walkPath.length; i++) {
    const behind = walkPath[i - 1], ahead = walkPath[i];
    const here = { x: (behind.x + ahead.x) / 2, y: (behind.y + ahead.y) / 2 };
    const home = scene.routeFrom(here, behind, ahead, seat);
    assert.deepEqual(home[0], here);
    assert.deepEqual(home.at(-1), { x: seat.x, y: seat.y });
    const back = [here, ...walkPath.slice(0, i).reverse()];
    assert.ok(length(home) <= length(back) + 1e-6, "no longer than retracing the walk");
  }
});

test("real work during an idle walk reroutes from the current position, frees the abandoned spot and never snaps", () => {
  const { renderer, states, actors } = tripsFixture("sol-lab");
  advance(renderer, 3_500);
  const actor = actors["sol-lab"];
  assert.ok(actor.idleTrip && actor.target && actor.target.id !== actor.seat.id, "mid idle walk");
  assert.ok(actor.index >= 1);
  const abandoned = actor.target.id;
  assert.equal(renderer.occupied.get(abandoned), "sol-lab");
  const here = { x: actor.walker.x, y: actor.walker.y };
  // SYNTHETIC activity: a working state injected by the test, not a real session.
  renderer.setDemoState("sol-lab", "working");
  assert.equal(actor.target, actor.seat, "heads home immediately");
  assert.equal(actor.queued, undefined, "not queued behind the detour");
  assert.equal(renderer.occupied.has(abandoned), false, "the abandoned spot is free for others");
  assert.deepEqual(actor.path[0], here);
  assert.deepEqual([actor.walker.x, actor.walker.y], [here.x, here.y], "no snap");
  assert.deepEqual(states.at(-1), ["sol-lab", "walking"]);
  renderer.onTick({ deltaMS: 100 });
  assert.ok(Math.hypot(actor.walker.x - here.x, actor.walker.y - here.y) <= 7.01, "moves on at the normal 70 px/s");
  advance(renderer, 60_000);
  assert.equal(actor.target, undefined);
  assert.equal(actor.point.id, actor.seat.id);
  assert.deepEqual(states.at(-1), ["sol-lab", "working"]);
  assert.ok(![...renderer.occupied.values()].includes("sol-lab"), "no reservation left behind");
});

// ---- Motion regressions: heading stability, no walking behind or through painted furniture ----

test("walker heading: small waypoint wobble and mostly-horizontal drift keep the art; a real reversal turns at once", () => {
  const walker = makeWalker();
  walker.face(100, 40);
  const strip = walker.frames, mirror = walker.scale.x;
  walker.face(100, 12);
  assert.equal(walker.frames, strip, "a 15 degree change is wobble, not a turn");
  assert.equal(walker.scale.x, mirror);
  walker.face(100, -10);
  assert.equal(walker.frames, walker.frontFrames, "an almost-horizontal leg never swaps front for back art");
  assert.equal(walker.scale.x, 0.5);
  walker.face(-100, 10);
  assert.ok(walker.scale.x < 0, "a horizontal reversal flips the mirror at once");
  walker.face(-60, -100);
  assert.equal(walker.frames, walker.backFrames, "a genuine turn away applies at once");
  walker.face(60, 100);
  assert.equal(walker.frames, walker.frontFrames, "and so does turning back");
});

test("every staff route keeps one look per leg: few strip changes and none inside a short stretch", () => {
  const points = [...raw.seats.filter((seat) => !seat.agent?.startsWith("claude-")), ...raw.rest];
  let worst = ["", 0];
  for (const from of points) for (const to of points) {
    if (from === to) continue;
    const path = scene.route(from, to);
    const walker = makeWalker();
    let x = path[0].x, y = path[0].y, index = 1, flips = 0, travelled = 0, lastFlip = -Infinity, strip = null;
    while (index < path.length) {
      let budget = 70 * 16 / 1000;
      while (index < path.length && budget > 0) {
        const dx = path[index].x - x, dy = path[index].y - y, distance = Math.hypot(dx, dy);
        if (distance > 0) walker.face(dx, dy);
        const now = walker.frames === walker.backFrames ? "back" : "front";
        if (strip !== null && now !== strip) {
          flips++;
          assert.ok(travelled - lastFlip >= 40, `${from.id}->${to.id}: strip flips ${Math.round(travelled - lastFlip)} px after the last flip`);
          lastFlip = travelled;
        }
        strip = now;
        if (distance > budget) { x += dx * budget / distance; y += dy * budget / distance; travelled += budget; break; }
        x = path[index].x; y = path[index].y; budget -= distance; travelled += distance; index++;
      }
    }
    const allowed = Math.ceil(travelled / 350); // a long cross-office walk has real turns; a short one has almost none
    assert.ok(flips <= allowed, `${from.id}->${to.id} changes strip ${flips} times in ${Math.round(travelled)} px (max ${allowed})`);
    if (flips > worst[1]) worst = [`${from.id}->${to.id}`, flips];
  }
  assert.ok(worst[1] <= 4, `${worst[0]} changes strip ${worst[1]} times`);
});

test("no staff route walks through or behind painted furniture (sofa, table, lamp, arcade)", () => {
  const inPolygon = (polygon, x, y) => { let inside = false; for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const [xi, yi] = polygon[i], [xj, yj] = polygon[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; } return inside; };
  const points = [...raw.seats.filter((seat) => !seat.agent?.startsWith("claude-")), ...raw.rest];
  for (const point of points) for (const occluder of raw.occluders) {
    assert.ok(!inPolygon(occluder.polygon, point.x, point.y), `${point.id} stands inside ${occluder.id}`);
  }
  for (const from of points) for (const to of points) {
    const path = scene.route(from, to);
    for (let i = 1; i < path.length; i++) {
      const steps = Math.max(1, Math.ceil(Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y) / 2));
      for (let s = 0; s <= steps; s++) {
        const x = path[i - 1].x + (path[i].x - path[i - 1].x) * s / steps, y = path[i - 1].y + (path[i].y - path[i - 1].y) * s / steps;
        for (const occluder of raw.occluders) assert.ok(!inPolygon(occluder.polygon, x, y), `${from.id}->${to.id} crosses ${occluder.id} near (${Math.round(x)}, ${Math.round(y)})`);
      }
    }
  }
});

test("smoothing never removes the way around a blocker: shortcuts only replace nearby waypoints", () => {
  const seat = scene.seatForAgent("sol-web"), spot = raw.rest.find((item) => item.id === "coffee-1");
  const path = scene.route(seat, spot);
  assert.ok(path.length <= 4, "the desk-to-coffee walk has no zigzag or overshoot");
  const length = path.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : 0), 0);
  assert.ok(length < 260, `desk to coffee is ${Math.round(length)} px`);
  for (let i = 1; i < path.length; i++) assert.ok(scene.clearLine(path[i - 1], path[i]) || i === 1 || i === path.length - 1);
});

// ---- Round 2: floor edge, standing figures, coffee stop ----

const floorEdgeY = (x) => { const [[ax, ay], [bx, by]] = raw.floor.front; return x < ax || x > bx ? Infinity : ay + (by - ay) * (x - ax) / (bx - ax); };
const FLOOR_MARGIN_TEST = 14, SEAT_CLEAR_TEST = 28;
const routeSamples = (path) => {
  const out = [];
  for (let i = 1; i < path.length; i++) {
    const steps = Math.max(1, Math.ceil(Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y) / 2));
    for (let s = 0; s <= steps; s++) out.push([path[i - 1].x + (path[i].x - path[i - 1].x) * s / steps, path[i - 1].y + (path[i].y - path[i - 1].y) * s / steps, i]);
  }
  return out;
};
const walkers = () => raw.seats.filter((seat) => !seat.agent?.startsWith("claude-") && !seat.id.startsWith("pool"));

test("feet stay on the painted floor: every node, anchor and sampled step of every route and interruption route", () => {
  for (const [name, [x, y]] of Object.entries(raw.nodes)) assert.ok(y <= floorEdgeY(x) - FLOOR_MARGIN_TEST, `node ${name} (${x},${y}) is past the floor edge`);
  for (const point of [...raw.seats, ...raw.rest]) assert.ok(point.y <= floorEdgeY(point.x) - FLOOR_MARGIN_TEST, `${point.id} is past the floor edge`);
  const check = (label, path) => { for (const [x, y] of routeSamples(path)) assert.ok(y <= floorEdgeY(x) - FLOOR_MARGIN_TEST + 1e-6, `${label}: foot at (${Math.round(x)},${Math.round(y)}) is past the floor edge`); };
  for (const from of walkers()) for (const to of [...raw.rest, ...walkers()]) {
    if (from === to) continue;
    const path = scene.route(from, to);
    check(`${from.id}->${to.id}`, path);
    // The interruption route: real work arrives mid-walk, from the middle of every leg.
    if (to.pose === undefined) continue;
    for (let i = 1; i < path.length; i++) {
      const here = { x: (path[i - 1].x + path[i].x) / 2, y: (path[i - 1].y + path[i].y) / 2 };
      check(`${from.id}->${to.id} interrupted on leg ${i}`, scene.routeFrom(here, path[i - 1], path[i], from));
    }
  }
});

test("a walker keeps clear of the figures standing at their desks, on every leg including the first and last", () => {
  const seats = raw.seats;
  const check = (label, path, own) => {
    for (const [x, y] of routeSamples(path)) for (const seat of seats) {
      if (own.has(seat.id)) continue;
      assert.ok(Math.hypot(x - seat.x, y - seat.y) >= SEAT_CLEAR_TEST - 1e-6, `${label}: passes ${Math.round(Math.hypot(x - seat.x, y - seat.y))} px from ${seat.id} near (${Math.round(x)},${Math.round(y)})`);
    }
  };
  for (const from of walkers()) for (const to of [...raw.rest, ...walkers()]) {
    if (from === to) continue;
    const path = scene.route(from, to);
    check(`${from.id}->${to.id}`, path, new Set([from.id, to.id]));
    if (to.pose === undefined) continue;
    for (let i = 1; i < path.length; i++) {
      const here = { x: (path[i - 1].x + path[i].x) / 2, y: (path[i - 1].y + path[i].y) / 2 };
      // The abandoned detour starts beside its own origin, so only the path home is checked past the first leg.
      check(`${from.id}->${to.id} interrupted on leg ${i}`, scene.routeFrom(here, path[i - 1], path[i], from).slice(1), new Set([from.id]));
    }
  }
});

test("the stop pose is a planted standing cell, and a view change waits for a matching foot plant", () => {
  const walk = JSON.parse(readFileSync(new URL("../public/static/scene/walk/walk.json", import.meta.url), "utf8"));
  for (const [id, character] of Object.entries(walk.characters)) {
    assert.ok(Number.isInteger(character.stand?.front) && character.stand.front >= 0 && character.stand.front < 4, `${id} stand.front`);
    assert.ok(Number.isInteger(character.stand?.back) && character.stand.back >= 0 && character.stand.back < 4, `${id} stand.back`);
    assert.ok(Array.isArray(character.plant) && character.plant.length > 0, `${id} plant cells`);
  }
  const sol = walk.characters.sol_hoc;
  assert.equal(sol.stand.front, 1, "Sol's front view stands on cell 1, where both feet are planted together");
  assert.equal(sol.stand.back, 1, "Sol's back strip has no feet-together cell (all four are strides): cell 1 is the narrowest");
  assert.deepEqual(sol.plant, [1, 3]);
  const character = { frames: 4, cell: [120, 200], backCell: [100, 180], scale: 0.5, stand: { front: 2, back: 3 }, plant: [1, 3] };
  const walker = new Walker(character, { source: {}, width: 480, height: 200 }, { source: {}, width: 400, height: 180 });
  walker.face(100, 100);
  walker.step(0);
  walker.step(125);
  assert.equal(walker.frames, walker.frontFrames);
  walker.face(-100, -100); // a real reversal: the view change waits for a planted cell
  walker.step(250);
  assert.equal(walker.frames, walker.frontFrames, "cell 2 is not a plant cell: the view has not changed yet");
  walker.step(375);
  assert.equal(walker.frames, walker.backFrames, "cell 3 is a plant cell: the view changes here and the step phase carries on");
  assert.equal(walker.texture, walker.backFrames[3]);
  // With no plant cell soon, the change waits at most two cells.
  const slow = new Walker({ ...character, plant: [3] }, { source: {}, width: 480, height: 200 }, { source: {}, width: 400, height: 180 });
  slow.face(100, 100);
  slow.step(0);
  slow.face(-100, -100);
  slow.step(125);
  assert.equal(slow.frames, slow.frontFrames);
  slow.step(250);
  assert.equal(slow.frames, slow.backFrames, "two cells later the view changes anyway");
  walker.face(100, 100);
  walker.step(500);
  walker.step(625);
  walker.hold();
  assert.equal(walker.texture, walker.frontFrames[2], "holding stands on the front strip's stand cell");
  walker.face(-100, -100, true);
  walker.hold();
  assert.equal(walker.texture, walker.backFrames[3], "and on the back strip's stand cell");
});

test("coffee stops face the counter in the planted front view", () => {
  for (const id of ["coffee-1", "coffee-2"]) {
    const spot = raw.rest.find((item) => item.id === id);
    assert.ok(spot.face === "sw" || spot.face === "se", `${id} stop faces the camera (${spot.face})`);
    assert.equal(spot.overlay, undefined);
  }
});

test("the Auto crossing passes above the figure standing at hoc-2, never behind its torso", () => {
  const seat = raw.seats.find((item) => item.id === "hoc-2");
  assert.deepEqual(seat.keepout, [48, 76]);
  const cooler = raw.rest.find((item) => item.id === "cooler");
  for (const from of raw.seats.filter((item) => !item.agent?.startsWith("claude-") && item.id !== "hoc-2" && !item.id.startsWith("pool"))) {
    const path = scene.route(from, cooler);
    for (const [x, y] of routeSamples(path)) {
      assert.ok(!(Math.abs(x - seat.x) < seat.keepout[0] && y < seat.y && y > seat.y - seat.keepout[1]), `${from.id}->cooler passes behind hoc-2 at (${Math.round(x)},${Math.round(y)})`);
    }
  }
  assert.throws(() => new SceneV2({ ...raw, seats: raw.seats.map((item) => item.id === "hoc-2" ? { ...item, keepout: [0, 62] } : item) }), /keepout/);
});

test("Hốc List Sol stops facing away on a separate idle texture; the walk strip and its timing are untouched", () => {
  const walk = JSON.parse(readFileSync(new URL("../public/static/scene/walk/walk.json", import.meta.url), "utf8"));
  assert.equal(walk.characters.sol_hoc.idleBack, "sol_hoc_back_idle.png");
  for (const [id, character] of Object.entries(walk.characters)) if (id !== "sol_hoc") assert.equal(character.idleBack, undefined, `${id} has no idle texture`);
  const png = readFileSync(new URL("../public/static/scene/walk/sol_hoc_back_idle.png", import.meta.url));
  assert.equal(png.readUInt32BE(16), 129);
  assert.equal(png.readUInt32BE(20), 222);
  assert.equal(png[25], 6, "RGBA");
  const character = { frames: 4, cell: [120, 200], backCell: [100, 180], scale: 0.5, stand: { front: 1, back: 1 }, plant: [1, 3] };
  const idle = { source: {}, width: 100, height: 180 };
  const walker = new Walker(character, { source: {}, width: 480, height: 200 }, { source: {}, width: 400, height: 180 }, idle);
  walker.face(-100, -100, true); // facing away, mirrored
  walker.hold();
  assert.equal(walker.texture, idle, "a stop facing away uses the idle texture");
  assert.ok(walker.scale.x > 0 || walker.scale.x < 0);
  const mirror = walker.scale.x;
  walker.step(0);
  assert.equal(walker.texture, walker.backFrames[0], "walking again goes straight back to the strip, same clock");
  assert.equal(walker.scale.x, mirror, "the same mirror and anchor");
  walker.face(100, 100, true);
  walker.hold();
  assert.equal(walker.texture, walker.frontFrames[1], "facing the camera still stands on the planted front cell");
  const wrong = new Walker(character, { source: {}, width: 480, height: 200 }, { source: {}, width: 400, height: 180 }, { source: {}, width: 99, height: 180 });
  wrong.face(-100, -100, true);
  wrong.hold();
  assert.equal(wrong.texture, wrong.backFrames[1], "an idle texture of the wrong size is ignored");
});

test("the arcade is approached directly (no overshoot), then turns toward the cabinet as a separate step", () => {
  const arcade = raw.rest.find((item) => item.id === "arcade");
  assert.equal(arcade.via, "w12");
  assert.ok(arcade.turnMs > 0 && arcade.face === "ne");
  assert.equal(raw.rest.filter((item) => item.turnMs !== undefined).length, 1, "the turn is local to the arcade");
  assert.equal(raw.nodes.w13, undefined);
  const check = (label, path) => {
    const a = path.at(-3) ?? path.at(-2), b = path.at(-2), c = path.at(-1);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    assert.ok(dot >= 0, `${label}: the approach doubles back at the last waypoint`);
  };
  for (const from of walkers()) {
    const path = scene.route(from, arcade);
    check(`${from.id}->arcade`, path);
    for (let i = 1; i < path.length - 1; i++) {
      const here = { x: (path[i - 1].x + path[i].x) / 2, y: (path[i - 1].y + path[i].y) / 2 };
      check(`${from.id}->arcade interrupted on leg ${i}`, scene.routeFrom(here, path[i - 1], path[i], arcade));
    }
  }
});
