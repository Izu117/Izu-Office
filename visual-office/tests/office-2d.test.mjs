import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stripTypeScriptTypes } from "node:module";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { BLINK_HALF_MS, cursorActive, cursorLit } from "../src/desk-cursor.ts";
import { ROOM_HEIGHT, ROOM_WIDTH, pixelScale, planFloor, roomAt, rooms, watchKeys } from "../src/office-rooms.ts";

const makePayload = () => ({
  observedAt: "2026-11-17T06:30:00Z",
  projects: Object.fromEntries([...watchKeys, "izu"].map((id) => [id, { claude: { active: false }, agents: [], delegations: [] }])),
});

test("the office projects genuine per-project signals into distinct states", () => {
  const payload = makePayload();
  payload.projects.lora.claude.active = true;
  payload.projects.hoc.agents = [{ state: "stopped" }, { state: "running" }];
  payload.projects.auto.delegations = [{ state: "ended" }, { state: "running" }];
  const detail = officeSnapshot(payload, 0);
  assert.equal(detail.at, Date.parse(payload.observedAt));
  assert.deepEqual(detail.desks.lora, { state: "recent", recent: true, workers: 0, delegations: 0 });
  assert.deepEqual(detail.desks.hoc, { state: "running", recent: false, workers: 1, delegations: 0 });
  assert.deepEqual(detail.desks.auto, { state: "running", recent: false, workers: 0, delegations: 1 });
  assert.deepEqual(Object.keys(detail.desks), ["lora", "hoc", "auto"]);
});

test("the empty room has no watch key and never inherits the old izu activity", () => {
  const payload = makePayload();
  payload.projects.izu = { claude: { active: true }, agents: [{ state: "running" }], delegations: [{ state: "running" }] };
  const detail = officeSnapshot(payload, 0);
  assert.equal(detail.desks.izu, undefined);
  assert.deepEqual(detail.desks.lora, { state: "quiet", recent: false, workers: 0, delegations: 0 });
  const empty = rooms.find((room) => room.id === "unassigned");
  assert.equal(empty.watchKey, null);
  assert.equal(empty.name, "Xưởng thử nghiệm");
  assert.equal(empty.props, "workshop");
  assert.equal(officeSnapshot(makePayload(), 0).desks[empty.id], undefined);
  const withoutIzu = makePayload();
  delete withoutIzu.projects.izu;
  assert.ok(officeSnapshot(withoutIzu, 0), "a watcher without an izu key still gives a snapshot");
});

test("missing projects and malformed signals produce no snapshot", () => {
  const payload = makePayload();
  delete payload.projects.auto;
  assert.equal(officeSnapshot(payload, 0), null);
  const malformed = makePayload();
  malformed.projects.lora.agents = [null];
  assert.equal(officeSnapshot(malformed, 0), null);
  assert.equal(officeSnapshot({ projects: null }, 0), null);
});

test("the older watch shape marks missing worker counts unknown", () => {
  const payload = makePayload();
  delete payload.projects.lora.agents;
  payload.observedAt = "invalid";
  const detail = officeSnapshot(payload, 123);
  assert.equal(detail.at, 123);
  assert.equal(detail.desks.lora.workers, null);
});

// Run the real entry.ts for a URL search string. Dynamic imports are replaced by a recorder.
function route(search) {
  const source = stripTypeScriptTypes(readFileSync(new URL("../src/entry.ts", import.meta.url), "utf8"), { mode: "strip" })
    .replace(/void import\("\.\/(office-2d|office-board|office-studio|runner-page)"\)/g, 'load("$1")');
  let loaded;
  new Function("location", "load", source)({ search }, (name) => { loaded = name; });
  return loaded;
}

test("the normal HTML loads the entry that routes / to the work board and keeps the 2D office at ?scene=2d", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /src="\/src\/entry\.ts"/);
  for (const search of ["", "?scene=board", "?scene=unknown", "?scene=", "?scene=BOARD", "?x=1"]) {
    assert.equal(route(search), "office-board", search);
  }
  for (const search of ["?scene=2d", "?scene=v2", "?scene=v1"]) {
    assert.equal(route(search), "office-2d", search + " (2D and the retired bookmarks)");
  }
  assert.equal(route("?scene=studio"), "office-studio");
  assert.equal(route("?scene=studio&scene=2d"), "office-studio", "the first scene value decides");
  for (const search of ["?scene=board&phase4a-runner", "?scene=studio&phase4a-smoke"]) assert.equal(route(search), "runner-page", search);
});

test("both runner flags keep precedence over every scene flag", () => {
  for (const search of ["?phase4a-runner", "?phase4a-smoke", "?scene=2d&phase4a-runner", "?scene=2d&phase4a-smoke", "?phase4a-runner&scene=v1", "?phase4a-smoke&scene=v2"]) {
    assert.equal(route(search), "runner-page", search);
  }
});

test("the 2D page does not link to a retired scene", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.doesNotMatch(page, /href="[^"]*[?&]scene=v[12]\b/);
});

test("the daily floor keeps four rooms in a 2x2 layout with stable ids and the old geometry", () => {
  assert.deepEqual(rooms.map((room) => room.id), ["lora", "hoc", "auto", "unassigned"]);
  assert.deepEqual(rooms.filter((room) => room.watchKey).map((room) => [room.id, room.watchKey]),
    [["lora", "lora"], ["hoc", "hoc"], ["auto", "auto"]]);
  const plan = planFloor(rooms);
  assert.equal(plan.width, 512);
  assert.equal(plan.height, 312);
  assert.deepEqual(plan.rooms, [
    { id: "lora", x: 18, y: 20 }, { id: "hoc", x: 270, y: 20 },
    { id: "auto", x: 18, y: 171 }, { id: "unassigned", x: 270, y: 171 },
  ]);
  assert.deepEqual(plan.hallways, [148]);
  assert.equal(plan.aisleX, 245);
});

test("a six-room fixture adds a third row, fits the canvas, and every room is selectable", () => {
  const fixture = Array.from({ length: 6 }, (_, index) => ({ id: "fixture-" + index }));
  const plan = planFloor(fixture);
  assert.equal(plan.width, 512);
  assert.ok(plan.height > planFloor(rooms).height, "the canvas grows with the rows");
  assert.equal(plan.height, 20 + 3 * ROOM_HEIGHT + 2 * 31 + 21);
  assert.equal(plan.hallways.length, 2);
  assert.deepEqual([...new Set(plan.rooms.map((slot) => slot.y))].length, 3);
  for (const slot of plan.rooms) {
    assert.ok(slot.x >= 0 && slot.x + ROOM_WIDTH <= plan.width, slot.id + " fits the width");
    assert.ok(slot.y >= 0 && slot.y + ROOM_HEIGHT <= plan.height, slot.id + " fits the height");
    for (const [dx, dy] of [[0, 0], [ROOM_WIDTH - 1, 0], [0, ROOM_HEIGHT - 1], [ROOM_WIDTH - 1, ROOM_HEIGHT - 1], [ROOM_WIDTH / 2, ROOM_HEIGHT / 2]]) {
      assert.equal(roomAt(plan, slot.x + dx, slot.y + dy), slot.id, slot.id + " is hit at " + dx + "," + dy);
    }
  }
  for (const hall of plan.hallways) assert.equal(roomAt(plan, 100, hall + 7), undefined, "walkways select nothing");
  assert.equal(roomAt(plan, plan.aisleX + 5, 60), undefined);
  assert.ok(rooms.every((room) => !room.id.startsWith("fixture-")), "the fixture is not in the daily list");
});

test("the 2D page draws, hit-tests and sizes the canvas from the same floor plan", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /const floor = planFloor\(rooms\)/);
  assert.match(page, /width="\$\{floor\.width\}" height="\$\{floor\.height\}"/);
  assert.match(page, /slotById\.get\(id\)/);
  assert.match(page, /roomAt\(floor, x, y\)/);
  assert.doesNotMatch(page, /"izu"|izu:|desks\.izu/, "no hard-coded izu room remains in the page");
  assert.match(page, /!room\.watchKey \? "Chưa chọn dự án"/);
});

test("each live room has one signature prop and the workshop has no live signal", () => {
  assert.deepEqual(rooms.map((room) => [room.id, room.props]),
    [["lora", "image-board"], ["hoc", "task-board"], ["auto", "monitor-bank"], ["unassigned", "workshop"]]);
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  for (const fn of ["drawImageBoard", "drawTaskBoard", "drawMonitorBank", "drawWorkshop"]) assert.match(page, new RegExp("function " + fn));
  const workshop = page.slice(page.indexOf("function drawWorkshop"), page.indexOf("function drawRoom"));
  assert.doesNotMatch(workshop, /#7cd2a0|#29764e|state/, "the workshop draws no activity light and reads no state");
  assert.match(page, /if \(room\.props === "workshop"\) \{\s*drawWorkshop\(x, y\);/);
});
test("the floor scales by whole device pixels at 2560x1440 and falls back to fluid when narrow", () => {
  const plan = planFloor(rooms);
  assert.equal(pixelScale(plan, 1960, 1000), 3, "width-bound: 1960 / 512 -> 3");
  assert.equal(pixelScale(plan, 2400, 1000), 3, "height-bound: 1000 / 312 -> 3");
  assert.equal(pixelScale(plan, 2400, 1250), 4);
  assert.equal(pixelScale(plan, 1023, 1000), 0, "below 2x the canvas fills its box");
  assert.equal(pixelScale(plan, 883, 900), 0, "1440 px viewport keeps the fluid floor");
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /devicePixelRatio/);
  assert.match(page, /canvas\.width = floor\.width \* device/);
  assert.match(page, /setTransform\(scale, 0, 0, scale, 0, 0\)/);
  assert.match(page, /\* floor\.width \/ bounds\.width/, "hit-testing converts to floor units, not backing pixels");
});

test("the workshop inspector shows only its title and the unassigned label", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /facts\.hidden = lastUpdate\.hidden = !room\.watchKey/);
  assert.match(page, /!room\.watchKey \? "Chưa chọn dự án"/);
});

test("the cursor runs only for a running room on live data, on a visible tab, without reduced motion", () => {
  const live = { state: "running", connection: "connected", hidden: false, reducedMotion: false };
  assert.equal(cursorActive(live), true);
  for (const state of ["recent", "quiet", "unassigned", "unknown"]) assert.equal(cursorActive({ ...live, state }), false, state + " stays still");
  assert.equal(cursorActive({ ...live, connection: "stale" }), false, "stale data stops it");
  assert.equal(cursorActive({ ...live, connection: "unavailable" }), false);
  assert.equal(cursorActive({ ...live, hidden: true }), false, "a hidden tab stops it");
  assert.equal(cursorActive({ ...live, reducedMotion: true }), false, "reduced motion stops it");
});

test("the cursor blinks slowly and the page wires it only to the running desk", () => {
  assert.ok(BLINK_HALF_MS >= 500, "slow blink");
  assert.equal(cursorLit(0), true);
  assert.equal(cursorLit(BLINK_HALF_MS), false);
  assert.equal(cursorLit(2 * BLINK_HALF_MS), true);
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /state === "running" && cursorOn/);
  assert.match(page, /prefers-reduced-motion: reduce/);
  assert.match(page, /clearInterval\(blinkTimer\)/);
  assert.match(page, /if \(document\.hidden\) \{ render\(\); return; \}/);
  assert.equal((page.match(/setInterval\(/g) ?? []).length, 2, "poll timer plus the conditional blink timer only");
});

test("a malformed partial marker is never read as healthy, and the viewer labels it per room", () => {
  const payload = makePayload();
  payload.projects.auto.partial = "oops";
  const desks = officeSnapshot(payload, 0).desks;
  assert.equal(desks.auto.state, "partial");
  const unexpected = makePayload();
  unexpected.projects.auto.partial = ["unexpected"];
  assert.deepEqual(officeSnapshot(unexpected, 0).desks.auto.partial, { agents: true, transcripts: true }, "an unknown source name is not healthy");
  assert.equal(officeSnapshot(unexpected, 0).desks.auto.state, "partial");
  assert.equal(desks.lora.state, "quiet");
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /partial: "Chưa đọc đủ dữ liệu"/);
  assert.match(page, /"Không đọc được"/);
  assert.match(page, /!room\.watchKey \? "Chưa chọn dự án"/, "the workshop label is unchanged");
  assert.match(page, /"Ít nhất "/, "a count next to a failed source reads as a lower bound");
});
test("the running label follows state === running only, including a running worker next to partial data", () => {
  const payload = makePayload();
  payload.projects.hoc.agents = [{ state: "running" }];
  payload.projects.hoc.partial = ["transcripts"];
  payload.projects.lora.claude.active = true;
  payload.projects.auto.partial = ["agents", "transcripts"];
  const { desks } = officeSnapshot(payload, 1);
  assert.equal(desks.hoc.state, "running", "partial data does not hide a positively observed running worker");
  assert.equal(desks.lora.state, "recent", "recent is not running");
  assert.equal(desks.auto.state, "partial", "unverified is not running");
});

test("the label is drawn once, static, in the header at the right edge, from the room state alone", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const room = page.slice(page.indexOf("function drawRoom"), page.indexOf("/** An unassigned room never reads"));
  assert.equal((room.match(/Đang chạy/g) ?? []).length, 1);
  assert.match(room, /if \(state === "running"\) \{[^}]*Đang chạy/s);
  assert.match(room, /x \+ roomWidth - 6 - width/, "right-aligned inside the selection border");
  assert.doesNotMatch(room, /cursorOn|Date\.now|setInterval|requestAnimationFrame/, "static: no timer or animation input");
  // A stale or unavailable connection yields "unknown", so only live data can reach the label.
  assert.match(page, /connection === "connected" \? snapshot!\.desks\[room\.watchKey\]\.state : "unknown"/);
  assert.match(page, /if \(!room\.watchKey\) return "unassigned"/);
  assert.equal((page.match(/setInterval\(/g) ?? []).length, 2, "no new timer");
});

test("every watched desk shares one layout, and only a proven running room types, on the cursor phase", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const pose = page.slice(page.indexOf("function typingPose"), page.indexOf("function drawArm"));
  assert.match(pose, /!room\.watchKey \|\| state !== "running"\) return null/, "the workshop and every non-running state keep the resting pose");
  assert.match(pose, /cursorActive\(cursorInput\(room\)\) \? \(cursorOn \? "left" : "right"\) : "hold"/, "alternates on the cursor phase, held otherwise (reduced motion, hidden tab)");
  assert.match(page, /drawDesk\(x \+ 108, y \+ 60, project, state, typingPose\(room, state\)\)/);
  assert.equal((page.match(/setInterval\(/g) ?? []).length, 2, "no new timer");
  // Only the hand boxes depend on the pressed flag; the head, chair and desk anchors do not.
  const arm = page.slice(page.indexOf("function drawArm"), page.indexOf("function drawDesk"));
  assert.equal((arm.match(/pressed/g) ?? []).length, 3, "the parameter and the two hand rows; nothing else moves");
  assert.equal((arm.match(/pressed \? 25 : 24, 3, 3, SKIN/g) ?? []).length, 2, "each hand alone is lowered one row");
  // The keyboard is its own wide block, clear of the monitor stand, and the monitor sits to the side in every state.
  const desk = page.slice(page.indexOf("function drawDesk"), page.indexOf("function drawImageBoard"));
  assert.match(page, /const MONITOR_DX = -14;/);
  assert.match(page, /const PAPER_DX = -5;/);
  assert.match(desk, /const mx = x \+ MONITOR_DX;/);
  assert.match(desk, /const paper = PAPER_DX;/);
  const keyboard = desk.indexOf("box(x + 1, y + 24, 25, 5, ");
  assert.ok(keyboard > 0 && keyboard < desk.indexOf("drawArm(x, y, project, -1"), "the keyboard is drawn in every state; only the arms wait for typing");
  assert.doesNotMatch(desk.slice(0, desk.indexOf("const head")), /typing \?/, "no equipment coordinate depends on the pose");
  assert.doesNotMatch(desk.slice(desk.indexOf("box(x - 32, y + 9"), desk.indexOf("// A wide keyboard")), /typing \?|typing &&/, "monitor, stand, paper and desk ignore the pose");
  // A stale or unavailable connection is "unknown", never "running", so the pose ends with the next redraw.
  assert.match(page, /connection === "connected" \? snapshot!\.desks\[room\.watchKey\]\.state : "unknown"/);
});
