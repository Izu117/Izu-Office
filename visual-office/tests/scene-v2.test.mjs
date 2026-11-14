import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stripTypeScriptTypes } from "node:module";
import { SceneV2, walkFacing, frameAt } from "../src/scene-v2.ts";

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
    assert.deepEqual(path.slice(1, -1), nodes.map((name) => ({ x: raw.nodes[name][0], y: raw.nodes[name][1] })));
    for (let i = 1; i < nodes.length; i++) assert.ok(edges.has(pair(nodes[i - 1], nodes[i])));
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
  for (const change of [
    (d) => { delete d.cast; },
    (d) => { delete d.cast[d.seats[0].agent]; },
    (d) => { d.cast.claude = ""; },
    (d) => { d.seats[0].overlay.x = -1; },
    (d) => { d.seats[0].overlay.w = d.image.w; },
    (d) => { d.rest[0].overlay.h = 0; },
    (d) => { d.rest[0].overlay = null; },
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

test("rest selection prioritizes allowed overlays, then unpainted standing spots", () => {
  assert.equal(scene.restSpotFor("gemini", new Set()).id, "sofa-1");
  assert.equal(scene.restSpotFor("sol-lab", new Set()).id, "sofa-2");
  assert.equal(scene.restSpotFor("sol-web", new Map([["sofa-2", "sol-lab"]])).id, "stool-1");
  assert.equal(scene.restSpotFor("claude", new Set()).id, "stool-2", "Claude has a painted seated figure on the stool");
  assert.equal(scene.restSpotFor("claude-lora", new Set()).id, "arcade", "no painted sitting figure: stand, never on a stool");
  const occupied = new Set(raw.rest.filter((spot) => !spot.overlay).map((spot) => spot.id));
  assert.equal(scene.restSpotFor("claude-lora", occupied), undefined);
  occupied.add("sofa-1");
  assert.equal(scene.restSpotFor("gemini", occupied), undefined);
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
  walker.face(1, -1); walker.step(250);
  assert.equal(walker.texture, frames[6]);
  assert.equal(walker.scale.x, -0.5);
  assert.equal(walker.scale.y, 0.5);
  walker.face(-1, 1); walker.step(375);
  assert.equal(walker.texture, frames[3]);
  walker.stand();
  assert.equal(walker.texture, frames[1]);
  assert.equal(walker.scale.x, 0.5);
  assert.equal(walker.texture.source.scaleMode, "linear");
  const fallback = makeWalker(false);
  fallback.face(-1, -1); fallback.step(125);
  assert.equal(fallback.texture, fallback.frontFrames[1]);
  assert.equal(fallback.frontFrames, fallback.backFrames);
  walker.destroyFrames();
  assert.ok(frames.every((frame) => frame.destroyed && frame.sourceDestroyed === false));
  assert.throws(() => new Walker(fixtureCharacter, { source: {}, width: 479, height: 200 }), /dimensions/);
});

function rendererFixture() {
  const Renderer = sourceClass("BackdropScene.ts", "BackdropScene", {
    Application: class {}, Container: MockContainer, SceneV2, Rectangle: MockRectangle,
    document: { hidden: false },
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
  return { renderer, states, makeActor };
}

test("renderer uses native overlay coordinates, selection/hover labels and only allowed rest art", () => {
  const { renderer, makeActor } = rendererFixture();
  const actor = makeActor("gemini");
  assert.equal(actor.walker.visible, false);
  assert.equal(actor.overlay.visible, true);
  assert.deepEqual([actor.overlay.x, actor.overlay.y, actor.overlay.scale.x, actor.overlay.zIndex],
    [actor.seat.overlay.x, actor.seat.overlay.y, 1, actor.seat.y]);
  assert.equal(actor.label.visible, false);
  renderer.selectAgent("gemini"); assert.equal(actor.label.visible, true);
  renderer.selectAgent("claude"); actor.hovered = true; renderer.updateLabel("gemini", actor);
  assert.equal(actor.label.visible, true);
  actor.point = scene.data.rest.find((spot) => spot.id === "sofa-2");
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
  assert.equal(a.target.id, "stool-2");
  assert.equal(b.target.id, "sofa-2");
  assert.deepEqual(a.path, scene.route(a.seat, a.target));
  renderer.setDemoState("claude", "working");
  assert.equal(a.queued, "working");
  renderer.setReducedMotion(true);
  assert.equal(a.point, a.seat);
  assert.equal(a.target, undefined);
  assert.equal(a.overlay.visible, true);
  assert.equal(a.walker.visible, false);
  assert.equal(b.point.id, "sofa-2");
  assert.equal(b.overlay.visible, true);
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
  assert.equal(a.overlay.visible, true);
  assert.equal(a.walker.visible, false);
  const count = states.length;
  renderer.onTick({ deltaMS: 100 });
  assert.equal(states.length, count);
});

test("unpainted rest arrivals stand in front frame 1 and keep occupancy until returning home", () => {
  const { renderer, makeActor } = rendererFixture();
  const actor = makeActor("claude-lora");
  renderer.setDemoState("claude-lora", "idle");
  const rest = actor.target;
  actor.arrive();
  assert.equal(actor.point.id, "arcade");
  assert.equal(actor.overlay.visible, false);
  assert.equal(actor.walker.visible, true);
  assert.equal(actor.walker.texture, actor.walker.frontFrames[1]);
  renderer.setDemoState("claude-lora", "idle");
  assert.equal(actor.target, undefined);
  renderer.setDemoState("claude-lora", "reviewing");
  assert.equal(renderer.occupied.get(rest.id), "claude-lora");
  assert.equal(actor.target, actor.seat);
  actor.arrive();
  assert.equal(renderer.occupied.has(rest.id), false);
  // claude-lora now has a painted seated figure at its seat (actors/claude_lora_seated.png): back home it shows the overlay, not the walker.
  assert.equal(actor.overlay.visible, true);
  assert.equal(actor.walker.visible, false);
});
