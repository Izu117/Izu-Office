import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { advanceWalk } from "../src/vendor/office-ai/renderer/walkMotion.ts";
import { agents, createWorkers, deepSeekPool, rooms } from "../src/demo.ts";
import { coordinatorSign, deskApproach, deskDepth, desks, floorBacking, floorTheme, furniture, grid, idleZones, poolLabelOffsets, propAssets, roomSigns, rugs, scene1Assets, SIZE, walkableGrid } from "../src/layout.ts";
import { DeskManager } from "../src/vendor/office-ai/renderer/DeskManager.ts";
import { Pathfinder } from "../src/vendor/office-ai/renderer/Pathfinder.ts";
import { isoToScreen, screenToIso } from "../src/vendor/office-ai/renderer/utils/isometric.ts";
import { overviewCamera, rugTiles } from "../src/layout.ts";

test("oak floor is deterministic, covers all variants and avoids four-cell runs", () => {
  const atlas = JSON.parse(readFileSync(new URL("../public/static/tiles/floor_tiles.json", import.meta.url)));
  const choices = new Set();
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const theme = floorTheme(col, row);
      assert.deepEqual(theme, floorTheme(col, row));
      assert.match(theme.type, /^floor_oak_[a-d]$/);
      assert.equal(theme.alpha, 1);
      assert.equal(theme.tint, undefined);
      assert.ok(atlas.frames[theme.type]);
      choices.add(theme.type);
      for (const [dc, dr] of [[1, 0], [0, 1]]) {
        if (col + dc * 3 >= SIZE || row + dr * 3 >= SIZE) continue;
        assert.ok([1, 2, 3].some((step) => floorTheme(col + dc * step, row + dr * step).type !== theme.type),
          `four-cell run at ${col},${row} direction ${dc},${dr}`);
      }
    }
  }
  assert.equal(choices.size, 4);
});

test("rug cells use their room's outward edges and rounded corners exactly once", () => {
  const atlas = JSON.parse(readFileSync(new URL("../public/static/tiles/floor_tiles.json", import.meta.url)));
  for (const rug of rugs) {
    assert.deepEqual(rugTiles(rug).map(({ frame }) => frame),
      ["round_n", "edge_ne", "round_e", "round_w", "edge_sw", "round_s"].map((piece) => `rug_${rug.room}_${piece}`));
    for (const rectangle of [rug, { ...rug, cols: 5, rows: 4 }]) {
      const tiles = rugTiles(rectangle);
      assert.equal(tiles.length, rectangle.cols * rectangle.rows);
      assert.equal(new Set(tiles.map(({ col, row }) => `${col},${row}`)).size, tiles.length);
      for (const { col, row, frame } of tiles) {
        assert.ok(col >= rectangle.col && col < rectangle.col + rectangle.cols);
        assert.ok(row >= rectangle.row && row < rectangle.row + rectangle.rows);
        assert.ok(frame.startsWith(`rug_${rug.room}_`));
        assert.ok(atlas.frames[frame]);
        const sides = [];
        if (col === rectangle.col) sides.push("nw");
        if (col === rectangle.col + rectangle.cols - 1) sides.push("se");
        if (row === rectangle.row) sides.push("ne");
        if (row === rectangle.row + rectangle.rows - 1) sides.push("sw");
        const corners = { "nw,ne": "n", "se,ne": "e", "se,sw": "s", "nw,sw": "w" };
        const expected = sides.length === 2 ? `round_${corners[sides.join(",")]}`
          : sides.length === 1 ? `edge_${sides[0]}` : "center";
        assert.equal(frame, `rug_${rug.room}_${expected}`);
      }
    }
  }
});

test("overview centers real bounds and fits desktop viewports with a twelve-pixel margin", () => {
  // Includes the floor slab, raised coordinator board and exterior signs.
  const bounds = { x: -833, y: -228, width: 1666, height: 1010 };
  for (const [width, height] of [[1440, 900], [900, 700], [4000, 2400]]) {
    const { zoom, center } = overviewCamera(width, height, bounds);
    assert.ok(zoom >= 0.18 && zoom <= 1.1);
    const point = isoToScreen(center.col, center.row);
    const left = width / 2 + (bounds.x - point.x) * zoom;
    const top = height / 2 + (bounds.y - point.y) * zoom;
    assert.ok(left >= 12 - 1e-9 && top >= 12 - 1e-9);
    assert.ok(left + bounds.width * zoom <= width - 12 + 1e-9);
    assert.ok(top + bounds.height * zoom <= height - 12 + 1e-9);
  }
  assert.equal(overviewCamera(4000, 2400, bounds).zoom, 1.1);
  assert.equal(overviewCamera(900, 100, bounds).zoom, 0.18);
  for (const width of [320, 559]) {
    assert.deepEqual(overviewCamera(width, 700, bounds), {
      zoom: Math.min((width - 22) / (SIZE * 128), (700 - 40) / (SIZE * 64 + 105), 0.85),
      center: { col: 5.35, row: 5.35 },
    });
  }
});

test("three distinct projects and a central coordinator have separate desks", () => {
  assert.deepEqual(rooms.map(({ id, name }) => [id, name]), [["lora", "LoRA"], ["hoc", "Hốc List"], ["auto", "Auto"]]);
  for (const room of rooms) assert.equal(agents.find(({ id }) => id === room.sol)?.room, room.id);
  assert.equal(agents.find(({ id }) => id === "claude").room, "hub");
  assert.equal(new Set(desks.map(({ position }) => JSON.stringify(position))).size, desks.length);
  assert.deepEqual(rugs.map(({ room }) => room).sort(), rooms.map(({ id }) => id).sort());
});

test("the shared pool has unique reachable desks at every supported size", () => {
  const staff = agents.filter((agent) => agent.room !== "pool");
  assert.equal(agents.length - staff.length, deepSeekPool.count);
  assert.equal(deepSeekPool.maxActive, 2);
  for (const count of [1, 2, 4, 8]) {
    const workers = createWorkers(count);
    const roster = [...staff, ...workers];
    const desks = roster.map((agent) => grid(agent.desk));
    const paths = new Pathfinder(walkableGrid);
    paths.setDeskPositions(desks);
    assert.equal(workers.length, count);
    assert.equal(new Set(desks.map(({ col, row }) => col + "," + row)).size, desks.length);
    for (const worker of workers) {
      assert.equal(worker.room, "pool");
      const seat = deskApproach(grid(worker.desk));
      const rest = grid(worker.rest);
      assert.deepEqual(paths.findPath(seat, rest).at(-1), rest, worker.id);
      assert.deepEqual(paths.findPath(rest, seat).at(-1), seat, worker.id);
    }
    const destinations = [...roster.flatMap((agent) => [grid(agent.desk), deskApproach(grid(agent.desk))]),
      ...idleZones.map(({ position }) => position)];
    for (const from of destinations) {
      assert.equal(walkableGrid[from.row][from.col], true);
      for (const to of destinations) {
        if (from.col === to.col && from.row === to.row) continue;
        const route = paths.findPath(from, to);
        assert.deepEqual(route.at(-1), to, `pool=${count}: ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
        assert.ok(route.every(({ col, row }) => walkableGrid[row][col]));
      }
    }
  }
});

test("OfficeAI routes each demo agent between its own desk and rest position", () => {
  const manager = new DeskManager();
  manager.loadDesks(desks, 1);
  const paths = new Pathfinder(walkableGrid);
  paths.setDeskPositions(manager.getAllDeskPositions());
  for (const agent of agents) {
    const desk = manager.assignDesk(agent.id, agent.tier);
    assert.deepEqual(desk, grid(agent.desk));
    const seat = deskApproach(desk);
    const rest = grid(agent.rest);
    assert.deepEqual(paths.findPath(seat, rest).at(-1), rest, agent.id);
    assert.deepEqual(paths.findPath(rest, seat).at(-1), seat, agent.id);
  }
});

test("every leisure spot is distinct and reachable from each workstation", () => {
  const paths = new Pathfinder(walkableGrid);
  paths.setDeskPositions(desks.map((desk) => desk.position));
  assert.equal(new Set(idleZones.map(({ position }) => JSON.stringify(position))).size, idleZones.length);
  for (const { position } of idleZones) {
    assert.equal(walkableGrid[position.row][position.col], true);
    for (const { position: desk } of desks) {
      const seat = deskApproach(desk);
      assert.deepEqual(paths.findPath(seat, position).at(-1), position);
      if (seat.col !== position.col || seat.row !== position.row) {
        assert.deepEqual(paths.findPath(position, seat).at(-1), seat);
      }
    }
  }
});

test("SCENE-1 assets keep their anchors and desk while prop coffee joins the separate lounge", () => {
  assert.deepEqual(scene1Assets.map(({ kind }) => kind), ["scene1_desk", "scene1_sofa", "scene1_coffee"]);
  for (const asset of scene1Assets) {
    const png = readFileSync(new URL("../public/static/tiles/" + asset.file, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png[25], 6, asset.file + " must retain RGBA");
    assert.ok(png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0);
    assert.ok(asset.anchor.every((value) => value > 0 && value <= 1));
  }
  assert.deepEqual(desks.find(({ agentId }) => agentId === "claude").position, { col: 3, row: 2 });
  assert.deepEqual(furniture.filter(([, , kind]) => kind === "prop_sofa" || kind === "prop_coffee_bar"), [[1, 4, "prop_sofa"], [0, 5, "prop_coffee_bar"]]);
  for (const [col, row] of [[1, 4], [0, 5]]) assert.equal(walkableGrid[row][col], false);
  for (const [col, row] of [[3, 1], [1, 5], [0, 6], [2, 4]]) assert.equal(walkableGrid[row][col], true);
  assert.deepEqual(idleZones.filter(({ id }) => id === "coffee" || id === "lounge").map(({ id, position }) => [id, position]), [
    ["coffee", { col: 0, row: 6 }], ["lounge", { col: 1, row: 5 }],
  ]);
});

test("cozy wood connects compact rugs, clear cross aisles and three exterior signs", () => {
  const atlas = JSON.parse(readFileSync(new URL("../public/static/tiles/floor_tiles.json", import.meta.url)));
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      assert.match(floorTheme(col, row).type, /^floor_oak_[a-d]$/);
      assert.ok(atlas.frames[floorTheme(col, row).type]);
    }
  }
  assert.equal(new Set(rugs.map(({ tint }) => tint)).size, 3);
  for (const rug of rugs) {
    assert.ok(rug.cols * rug.rows <= 6);
    for (let row = rug.row; row < rug.row + rug.rows; row++) {
      for (let col = rug.col; col < rug.col + rug.cols; col++) {
        assert.ok(col > 0 && col < SIZE - 1 && row > 0 && row < SIZE - 1);
        assert.notEqual(col, 6);
        assert.notEqual(row, 6);
      }
    }
  }
  for (let index = 1; index < SIZE - 1; index++) {
    assert.equal(walkableGrid[6][index], true);
    assert.equal(walkableGrid[index][6], true);
  }
  assert.deepEqual(roomSigns.map(({ room }) => room).sort(), rooms.map(({ id }) => id).sort());
  for (const sign of roomSigns) {
    // Conservative monospace advance + padding, with the existing 26px sign font.
    const halfWidth = (sign.label.length * 26 * 0.7 + 26) / 2;
    const halfHeight = 26 * 0.74;
    const extent = halfWidth / 128 + halfHeight / 64;
    assert.ok(sign.col - extent > SIZE - 1 || sign.row - extent > SIZE - 1,
      sign.room + " badge must lie entirely outside the walkable floor");
    const point = isoToScreen(sign.col, sign.row);
    assert.ok(Math.abs(point.x) + halfWidth < SIZE * 64, sign.room + " must fit overview width");
  }
});

test("OfficeAI projection round-trips the tiles in the prototype", () => {
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const { x, y } = isoToScreen(col, row);
      assert.deepEqual(screenToIso(x, y), { col, row });
    }
  }
});

test("all project desks and their rear chairs share one compact rug", () => {
  for (const agent of agents.filter(({ room }) => rooms.some(({ id }) => id === room))) {
    const rug = rugs.find(({ room }) => room === agent.room);
    for (const point of [grid(agent.desk), deskApproach(grid(agent.desk))]) {
      assert.ok(point.col >= rug.col && point.col < rug.col + rug.cols, agent.id + " rug columns");
      assert.ok(point.row >= rug.row && point.row < rug.row + rug.rows, agent.id + " rug rows");
    }
  }
});

test("desk approaches stay unique, off furniture/desks/leisure and off the inner cross aisle", () => {
  for (const count of [1, 2, 4, 8]) {
    const roster = [...agents.filter(({ room }) => room !== "pool"), ...createWorkers(count)];
    const approaches = roster.map(({ desk }) => deskApproach(grid(desk)));
    const key = ({ col, row }) => col + "," + row;
    const reserved = new Set([...roster.map(({ desk }) => grid(desk)), ...idleZones.map(({ position }) => position)].map(key));
    assert.equal(new Set(approaches.map(key)).size, roster.length, "pool=" + count);
    for (const point of approaches) {
      assert.equal(walkableGrid[point.row]?.[point.col], true, key(point));
      assert.ok(!reserved.has(key(point)), "reserved approach " + key(point));
      assert.notEqual(point.col, 6);
      assert.notEqual(point.row, 6);
    }
  }
});

test("rear actors sort behind desktops; front/side pool actors cannot paint over their desk", () => {
  const roster = [...agents.filter(({ room }) => room !== "pool"), ...createWorkers(8)];
  for (const agent of roster) {
    const desk = grid(agent.desk), seat = deskApproach(desk);
    const surface = isoToScreen(desk.col, desk.row), feet = isoToScreen(seat.col, seat.row);
    const actorDepth = seat.col + seat.row;
    if (actorDepth > deskDepth(desk)) {
      // A full 96px cell at unchanged 1.3 scale clears the entire 1.1-scale desk.
      assert.ok(Math.abs(feet.x - surface.x) - 96 * 1.3 / 2 > 52 * 1.1, agent.id);
    } else {
      assert.ok(actorDepth < deskDepth(desk), agent.id + " desktop must sort later");
      assert.ok(feet.y - 28 < surface.y - 40, agent.id + " feet behind the desktop");
    }
    // Neither the standing pose nor the existing 0.86 sitting compression moves feet.
    for (const yScale of [1, 0.86]) {
      const headTop = feet.y - 28 - 96 * 1.3 * yScale;
      if (actorDepth < deskDepth(desk)) {
        const height = agent.id === "claude" ? 147 * 307 / 316 : 76 * 1.1 + 12;
        assert.ok(headTop < surface.y - height, agent.id + " head visible above monitor");
      }
    }
  }
  const scene = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");
  assert.ok(scene.includes("return deskApproach(desk)"));
  assert.ok(scene.includes('this.placeProp("chair_n", seat.col, seat.row, -0.2)'));
  assert.ok(scene.includes("desk.zIndex = deskDepth({ col, row })"));
  assert.ok(scene.includes('"scene1_desk", col, row, deskDepth(desk.position) - col - row'));
  assert.ok(scene.includes("sprite.setLabelLayer(this.signLayer, agent.room"));
});

test("oak variants draw opaque over a light warm backing", () => {
  const theme = floorTheme(0, 0);
  assert.equal(theme.alpha, 1, "hand-drawn oak tiles are opaque, no tint hack");
  assert.equal(theme.tint, undefined);
  const channels = (value) => [value >> 16, value >> 8 & 255, value & 255];
  const [r, g, b] = channels(floorBacking);
  assert.ok(r >= g && g >= b && b >= 180, "light warm oak backing");
  const scene = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");
  assert.ok(scene.includes("tile.alpha = alpha"));
  assert.ok(scene.includes(".fill(floorBacking)"));
});

test("actor labels follow snap/walk in the overlay and are cleaned up without changing feet or poses", () => {
  // Execute the production sprite class against a minimal display-list fixture; no GPU/browser claim.
  class Container {
    x = 0; y = 0; children = []; parent = null; destroyed = false;
    position = { set: (x, y) => { this.x = x; this.y = y; } };
    scale = { x: 1, y: 1, set(x, y = x) { this.x = x; this.y = y; } };
    anchor = { set(x, y = x) { this.x = x; this.y = y; } };
    addChild(child) {
      if (child.parent) child.parent.children = child.parent.children.filter((item) => item !== child);
      child.parent = this; this.children.push(child); return child;
    }
    removeChildren() { this.children = []; }
    destroy() {
      this.destroyed = true;
      if (this.parent) this.parent.children = this.parent.children.filter((item) => item !== this);
    }
  }
  class Graphics extends Container {
    clear() { return this; } ellipse() { return this; } stroke() { return this; }
    fill() { return this; } circle() { return this; }
  }
  class AnimatedSprite extends Container { play() {} gotoAndStop() {} }
  class Text extends Container { constructor({ text, style }) { super(); this.text = text; this.style = style; } }
  class AnimationController {
    getStatus() { return "idle"; } transition() {} walkStarted() {} walkComplete() {} destroy() {}
  }
  const source = readFileSync(new URL("../src/vendor/office-ai/renderer/AgentSprite.ts", import.meta.url), "utf8");
  const code = stripTypeScriptTypes(source, { mode: "strip" })
    .replace(/^import[\s\S]*?from ["'][^"']+["'];/gm, "")
    .replace("export class AgentSprite", "class AgentSprite");
  const SpriteClass = new Function("Container", "Graphics", "AnimatedSprite", "Text", "TextStyle", "Texture",
    "Ticker", "AnimationController", "SpeechBubble", "isoToScreen", "advanceWalk", "walkAnimationForDirection", "document",
    code + "\nreturn AgentSprite;")(Container, Graphics, AnimatedSprite, Text, class {}, { WHITE: {} },
      { shared: { add() {}, remove() {} } }, AnimationController, Container, isoToScreen, advanceWalk,
      () => "walk_down", { hidden: false });
  const actor = new SpriteClass({ id: "fixture", name: "Fixture", tier: "middle" }, null);
  const overlay = new Container();
  actor.snapToGrid({ col: 9, row: 1 }, { x: 0, y: -28 });
  actor.setLabelLayer(overlay);
  const labels = overlay.children[0];
  assert.equal(labels.children.length, 2, "name and activity stay together");
  assert.ok(!actor.children.includes(labels), "desktops cannot occlude the detached text");
  assert.deepEqual([labels.x, labels.y], [actor.x, actor.y]);
  actor.snapToGrid({ col: 2, row: 7 }, { x: 0, y: -28 });
  assert.deepEqual([labels.x, labels.y], [actor.x, actor.y]);
  assert.equal(actor.zIndex, 9, "body depth remains col + row");
  actor.walkAlongPath([{ col: 2, row: 6 }]);
  const before = actor.y;
  actor.onTick({ deltaMS: 50 });
  assert.notEqual(actor.y, before);
  assert.deepEqual([labels.x, labels.y], [actor.x, actor.y], "labels follow interpolated walking feet");
  const station = { col: 7, row: 11 };
  actor.cancelWalk();
  actor.snapToGrid(station, { x: 0, y: -28 });
  actor.setLabelLayer(overlay, { position: station, x: -64, y: 40 });
  assert.deepEqual([labels.x, labels.y], [actor.x - 64, actor.y + 40], "station offset affects only text");
  actor.walkAlongPath([{ col: 7, row: 10 }]);
  assert.deepEqual([labels.x, labels.y], [actor.x, actor.y], "station offset clears immediately on departure");
  for (let i = 0; i < 10; i++) actor.onTick({ deltaMS: 50 });
  assert.deepEqual(actor.getGridPosition(), { col: 7, row: 10 });
  assert.deepEqual([labels.x, labels.y], [actor.x, actor.y]);
  actor.walkAlongPath([station]);
  for (let i = 0; i < 10; i++) actor.onTick({ deltaMS: 50 });
  assert.deepEqual([labels.x, labels.y], [actor.x - 64, actor.y + 40], "station offset returns on arrival");
  const feet = [actor.x, actor.y];
  actor.setLeisure("sitting");
  assert.equal(actor.body.scale.y, 0.85 * 0.86);
  actor.clearLeisure();
  assert.equal(actor.body.scale.y, 0.85);
  assert.deepEqual([actor.x, actor.y], feet, "pose changes preserve the bottom anchor/feet");
  actor.destroy();
  assert.equal(labels.destroyed, true);
  assert.equal(overlay.children.length, 0, "no detached labels survive teardown");
});

test("all 152 walkable cells remain cardinally connected", () => {
  const queue = [{ col: 6, row: 6 }], seen = new Set(["6,6"]);
  for (const point of queue) {
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const col = point.col + dc, row = point.row + dr, key = col + "," + row;
      if (walkableGrid[row]?.[col] && !seen.has(key)) { seen.add(key); queue.push({ col, row }); }
    }
  }
  assert.equal(walkableGrid.flat().filter(Boolean).length, 152);
  assert.equal(seen.size, 152);
});

test("pool station labels clear furniture, chairs and other labels at sizes 1/2/4/8", () => {
  const box = (point, left, top, right, bottom) => {
    const { x, y } = isoToScreen(point.col, point.row);
    return [x + left, y + top, x + right, y + bottom];
  };
  const overlaps = (a, b, gap = 6) => a[0] < b[2] + gap && a[2] + gap > b[0]
    && a[1] < b[3] + gap && a[3] + gap > b[1];
  const fixed = furniture.map(([col, row, kind]) => {
    const asset = scene1Assets.find((asset) => asset.kind === kind) ?? propAssets.find((asset) => asset.kind === kind);
    if (!asset) return box({ col, row }, kind.startsWith("plant") ? -30 : -64, -110,
      kind.startsWith("plant") ? 30 : 64, 2);
    const png = readFileSync(new URL("../public/static/" + (kind.startsWith("prop_") ? "props/" : "tiles/") + asset.file, import.meta.url));
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    return box({ col, row }, -w * asset.anchor[0], -h * asset.anchor[1], w * (1 - asset.anchor[0]), h * (1 - asset.anchor[1]));
  });
  const signPoint = isoToScreen(coordinatorSign.col, coordinatorSign.row);
  const postBottom = signPoint.y - 38 + (coordinatorSign.standHeight - 15) * coordinatorSign.scale;
  assert.ok(Math.abs(postBottom - (signPoint.x / 2 - 64)) < 1, "raised sign post remains attached to the rear wall/floor by Claude");
  const panel = [signPoint.x - 70 * coordinatorSign.scale, signPoint.y - 38 - 68 * coordinatorSign.scale,
    signPoint.x + 70 * coordinatorSign.scale, signPoint.y - 38 - 11 * coordinatorSign.scale];
  for (const count of [1, 2, 4, 8]) {
    const roster = [...agents.filter(({ room }) => room !== "pool"), ...createWorkers(count)];
    const furnitureBounds = [...fixed, ...roster.flatMap((agent) => {
      const desk = grid(agent.desk), seat = deskApproach(desk);
      return agent.id === "claude" ? [box(desk, -96, -143, 49, 5)]
        : [box(desk, -58, -96, 58, 6), box(seat, -40, -50, 40, 0)];
    })];
    const labels = roster.map((agent) => {
      const seat = deskApproach(grid(agent.desk)), offset = poolLabelOffsets[agent.id] ?? { x: 0, y: 0 };
      const width = agent.room === "pool" ? 80 : 64;
      return { id: agent.id, room: agent.room, bounds: box(seat, offset.x - width, offset.y - 32, offset.x + width, offset.y + 24) };
    });
    const restLabel = box({ col: 10, row: 10 }, -64, -32, 64, 24);
    for (const label of labels.filter(({ room }) => room === "pool")) {
      for (const bounds of furnitureBounds) assert.ok(!overlaps(label.bounds, bounds), `${label.id} furniture pool=${count}`);
      for (const other of labels.filter(({ id }) => id !== label.id)) {
        assert.ok(!overlaps(label.bounds, other.bounds), `${label.id}/${other.id} pool=${count}`);
      }
      assert.ok(!overlaps(label.bounds, restLabel), label.id + " default LoRA rest label");
    }
    for (const agent of roster) {
      for (const point of [deskApproach(grid(agent.desk)), grid(agent.rest)]) {
        // Full cell plus animated head indicator/crown envelope; text is checked separately.
        assert.ok(!overlaps(panel, box(point, -63, -175, 63, 24)), agent.id + " coordinator board");
      }
    }
    for (const label of labels) assert.ok(!overlaps(panel, label.bounds), label.id + " board text");
    for (const bounds of furnitureBounds) assert.ok(!overlaps(panel, bounds), "board/furniture");
  }
  assert.equal(roomSigns.length, 3);
  const scene = readFileSync(new URL("../src/vendor/office-ai/renderer/OfficeScene.ts", import.meta.url), "utf8");
  assert.equal((scene.match(/this\.board\(/g) ?? []).length, 1, "one coordinator board");
});

test("each existing six-cell project rug has a visible muted tint against pale oak", () => {
  const rgb = (hex) => [hex >> 16, hex >> 8 & 255, hex & 255];
  const distance = (a, b) => Math.hypot(...rgb(a).map((value, i) => value - rgb(b)[i]));
  for (const rug of rugs) {
    const channels = rgb(rug.tint);
    assert.ok(Math.max(...channels) - Math.min(...channels) <= 75, rug.room + " muted channels");
    assert.ok(distance(rug.tint, floorBacking) >= 80, rug.room + " distinct from oak");
    assert.equal(rug.cols * rug.rows, 6);
    for (const other of rugs.filter(({ room }) => room !== rug.room)) {
      assert.ok(distance(rug.tint, other.tint) >= 30, rug.room + "/" + other.room);
    }
  }
});
