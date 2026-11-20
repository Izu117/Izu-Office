import "./office-2d.css";
import { officeSnapshot, type Connection, type DeskState, type OfficeSnapshot } from "./office-snapshot";
import { cursorActive, cursorLit, BLINK_HALF_MS } from "./desk-cursor";
import { claudeActivityText } from "./claude-activity";
import { CORRIDOR_HEIGHT, ROOM_HEIGHT, ROOM_WIDTH, pixelScale, planFloor, roomAt, rooms, type RoomConfig } from "./office-rooms";

type RoomState = DeskState | "unknown" | "unassigned";
const floor = planFloor(rooms);
const roomById = new Map(rooms.map((room) => [room.id, room]));
const slotById = new Map(floor.rooms.map((slot) => [slot.id, slot]));

const statusText: Record<DeskState, string> = {
  quiet: "Yên tĩnh",
  recent: "Có hoạt động gần đây",
  running: "Có tác vụ đang chạy",
  partial: "Chưa đọc đủ dữ liệu",
};
const roomStatusText: Record<DeskState, string> = {
  quiet: statusText.quiet,
  recent: "Hoạt động gần đây",
  running: "Đang chạy tác vụ",
  partial: "Chưa đọc đủ dữ liệu",
};
const connectionText: Record<Connection, string> = {
  connecting: "Đang kết nối",
  connected: "Đã kết nối",
  stale: "Dữ liệu đã cũ",
  unavailable: "Không đọc được dữ liệu",
};

document.title = "Izu Office · Văn phòng 2D";
document.body.className = "office-2d";
document.body.innerHTML = `
  <header class="office-header">
    <a class="office-brand" href="./"><span class="office-mark" aria-hidden="true"></span>Izu Office</a>
    <a class="office-nav" href="./">Bảng giao việc</a>
  </header>
  <main class="office-shell">
    <div class="office-heading">
      <h1>Văn phòng 2D</h1>
      <div class="office-connection" data-state="connecting" role="status"><i></i><span>Đang kết nối</span></div>
    </div>
    <div class="office-layout">
      <section class="office-floor" aria-label="Sơ đồ văn phòng">
        <canvas id="office-map" width="${floor.width}" height="${floor.height}" aria-label="Bản đồ nhìn từ trên xuống. Dùng các nút dự án bên dưới để chọn bàn."></canvas>
        <div class="office-projects" role="group" aria-label="Chọn bàn dự án">
          ${rooms.map((room) => `
            <button type="button" data-project="${room.id}" data-state="${room.watchKey ? "unknown" : "unassigned"}" aria-pressed="false">
              <span class="office-room-name">${room.name}</span>
              <span class="office-room-status"><i aria-hidden="true"></i><span>${room.watchKey ? "Chưa có dữ liệu" : "Chưa chọn dự án"}</span></span>
            </button>`).join("")}
        </div>
      </section>
      <section class="office-inspector" aria-labelledby="office-project-title">
        <h2 id="office-project-title"></h2>
        <p id="office-project-state"></p>
        <dl class="office-facts">
          <div><dt>Hoạt động Claude gần nhất</dt><dd id="office-claude">—</dd></div>
          <div><dt>Agent con đang chạy</dt><dd id="office-workers">—</dd></div>
          <div><dt>Giao việc đang chạy</dt><dd id="office-delegations">—</dd></div>
        </dl>
        <p id="office-last-update" class="office-updated">Chưa nhận dữ liệu.</p>
      </section>
    </div>
  </main>`;

const canvas = document.querySelector<HTMLCanvasElement>("#office-map")!;
const context = canvas.getContext("2d", { alpha: false })!;
const connectionStatus = document.querySelector<HTMLElement>(".office-connection")!;
const connectionLabel = connectionStatus.querySelector("span")!;
const projectTitle = document.querySelector<HTMLElement>("#office-project-title")!;
const projectState = document.querySelector<HTMLElement>("#office-project-state")!;
const claudeSignal = document.querySelector<HTMLElement>("#office-claude")!;
const workersSignal = document.querySelector<HTMLElement>("#office-workers")!;
const delegationsSignal = document.querySelector<HTMLElement>("#office-delegations")!;
const lastUpdate = document.querySelector<HTMLElement>("#office-last-update")!;
const facts = document.querySelector<HTMLElement>(".office-facts")!;
const shell = document.querySelector<HTMLElement>(".office-shell")!;
const layout = document.querySelector<HTMLElement>(".office-layout")!;
const floorPanel = document.querySelector<HTMLElement>(".office-floor")!;
const inspector = document.querySelector<HTMLElement>(".office-inspector")!;
const projectList = document.querySelector<HTMLElement>(".office-projects")!;
const projectButtons = new Map(rooms.map((room) =>
  [room.id, document.querySelector<HTMLButtonElement>(`button[data-project="${room.id}"]`)!]));
const projectLabels = new Map(rooms.map((room) => [room.id, projectButtons.get(room.id)!.querySelector(".office-room-status span")!]));
const formatTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
let selected = rooms[0].id;
let connection: Connection = "connecting";
let snapshot: OfficeSnapshot | null = null;
let receivedAt = 0;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let blinkTimer = 0;
let cursorOn = false;
let pending = false;
let painted = "";
let scale = 1;

const roomWidth = ROOM_WIDTH;
const roomHeight = ROOM_HEIGHT;

function box(x: number, y: number, w: number, h: number, color: string): void {
  context.fillStyle = color;
  context.fillRect(x, y, w, h);
}

function plant(x: number, y: number): void {
  box(x, y + 10, 16, 10, "#875b4a");
  box(x + 2, y + 12, 12, 6, "#c48c65");
  box(x + 5, y + 2, 5, 12, "#2f5541");
  box(x, y + 5, 8, 6, "#48745a");
  box(x + 9, y + 1, 8, 7, "#537f5d");
  box(x + 3, y, 5, 5, "#799874");
}

/** "hold": both hands rest on the keys (reduced motion). "left"/"right": that hand is the one pressing. */
type Typing = "hold" | "left" | "right";

/** Any watched room, only on proven running activity (so stale or unknown ends it at once). Keys alternate on the cursor phase; otherwise the pose is held. */
function typingPose(room: RoomConfig, state: RoomState): Typing | null {
  if (!room.watchKey || state !== "running") return null;
  return cursorActive(cursorInput(room)) ? (cursorOn ? "left" : "right") : "hold";
}

const SKIN = "#edbc96";
/** Fixed desk layout shared by every watched room, in floor units relative to the desk anchor. */
const MONITOR_DX = -14;
const PAPER_DX = -5;

/** One arm: sleeve from the shoulder, then a forearm bent in toward the keyboard, ending in a hand. Only the hand moves. */
function drawArm(x: number, y: number, project: RoomConfig["palette"], side: -1 | 1, pressed: boolean): void {
  const part = (dx: number, top: number, w: number, h: number, color: string) => box(x + dx, y + top, w, h, color);
  if (side < 0) {
    part(-6, 3, 4, 7, project.accent); // upper arm
    part(-7, 10, 4, 5, project.accent); // elbow
    part(-6, 15, 3, 3, SKIN); // forearm, bending toward the keys
    part(-4, 17, 4, 3, SKIN);
    part(-1, 19, 4, 3, SKIN);
    part(2, 21, 4, 3, SKIN);
    part(4, 23, 4, 1, SKIN);
    part(6, pressed ? 25 : 24, 3, 3, SKIN); // hand
  } else {
    part(15, 3, 4, 7, project.accent);
    part(16, 10, 4, 5, project.accent);
    part(17, 15, 3, 4, SKIN);
    part(18, 19, 3, 4, SKIN);
    part(19, 23, 3, 1, SKIN);
    part(19, pressed ? 25 : 24, 3, 3, SKIN);
  }
}

function drawDesk(x: number, y: number, project: RoomConfig["palette"], state: RoomState, typing: Typing | null = null): void {
  // Working pose: head 2 px and shoulders 1 px lower, leaning toward the monitor. Chair and desk do not move.
  const head = typing ? 2 : 0;
  const shoulders = typing ? 1 : 0;
  // One shared layout in every state: the monitor sits off to the left and the paper moves aside, so the arms and a separate
  // keyboard have room. Only the actor changes with the state, never the equipment.
  const mx = x + MONITOR_DX;
  const paper = PAPER_DX;
  box(x - 7, y - 20, 27, 23, "#504c42");
  box(x - 4, y - 19, 21, 15, "#7e7866");
  // One pixel portrait per desk. The monitor conveys state without swapping the character.
  box(x - 1, y - 14 + head, 15, 16, "#45382f");
  box(x + 1, y - 16 + head, 11, 15, project.hair);
  box(x, y - 9 + head, 13, 9, "#bd8469");
  box(x + 2, y - 9 + head, 9, 7, "#edbc96");
  box(x + 2, y - 6 + head, 2, 2, "#47382e");
  box(x + 9, y - 6 + head, 2, 2, "#47382e");
  box(x - 3, y + shoulders, 19, 9, project.accent);
  box(x - 1, y + 1 + shoulders, 15, 2, project.light);
  box(x - 32, y + 9, 78, 25, "#6f4937");
  box(x - 32, y + 9, 78, 20, "#a77350");
  box(x - 30, y + 10, 74, 3, "#d6a77d");
  box(x - 26 + paper, y + 15, 14, 9, "#e2d1af");
  box(x - 24 + paper, y + 17, 10, 1, "#9d896e");
  box(x + 28, y + 15, 7, 7, "#e6dcc7");
  box(x + 30, y + 16, 3, 3, "#805d49");
  box(mx - 6, y + 7, 25, 15, "#373b36");
  const lit = state === "running" || state === "recent";
  box(mx - 4, y + 8, 21, 10, lit ? "#7cd2a0" : "#6a7976");
  box(mx - 1, y + 11, lit ? 13 : 7, 1, lit ? "#e1f6ce" : "#8b9b93");
  if (lit) box(mx - 1, y + 14, 8, 1, "#336554");
  if (typing) {
    // Short static work lines around the existing ones.
    box(mx - 2, y + 9, 7, 1, "#336554");
    box(mx - 2, y + 16, 11, 1, "#c4e8d0");
  }
  // Only a running desk gets the cursor; recent, quiet and unassigned rooms stay still.
  if (state === "running" && cursorOn) box(mx + 9, y + 13, 2, 3, "#e1f6ce");
  box(mx + 4, y + 22, 5, 3, "#53554e");
  box(mx + 1, y + 25, 11, 1, "#373b36");
  // A wide keyboard of its own, clear of the monitor stand.
  box(x + 1, y + 24, 25, 5, "#3b3d37");
  box(x + 2, y + 25, 23, 1, "#d9d4c2");
  box(x + 2, y + 27, 23, 1, "#d9d4c2");
  if (typing) {
    drawArm(x, y, project, -1, typing === "left");
    drawArm(x, y, project, 1, typing === "right");
  }
}

function drawImageBoard(x: number, y: number, palette: RoomConfig["palette"]): void {
  // LoRA: a standing board of image samples, three by three.
  box(x + 15, y + 92, 3, 10, "#5c4636");
  box(x + 41, y + 92, 3, 10, "#5c4636");
  box(x + 8, y + 40, 46, 54, "#5c4636");
  box(x + 10, y + 42, 42, 50, "#e3d9c0");
  const skies = ["#8fb4d9", palette.light, "#e9c27a", "#9fc6a7", "#c9a5d6", "#d9a08a", palette.accent, "#a9c8d9", "#e3b8c6"];
  const grounds = ["#5e8a62", "#6d7a5a", "#8d6e55", "#4d6f78", "#6b5a7c", "#7b5d4e", "#3d4a64", "#5f7f6b", "#8a6a74"];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const tx = x + 12 + col * 13;
      const ty = y + 44 + row * 16;
      const n = row * 3 + col;
      box(tx, ty, 11, 13, skies[n]);
      box(tx, ty + 8, 11, 5, grounds[n]);
      box(tx + 4, ty + 3 + (n % 3), 3, 6 - (n % 3), "#3f3a44");
    }
  }
  box(x + 29, y + 40, 4, 3, "#c0564a");
}

function drawTaskBoard(x: number, y: number, palette: RoomConfig["palette"]): void {
  // Hốc List: a wall board of task cards in three columns.
  box(x + 6, y + 42, 54, 50, "#4b5a50");
  box(x + 8, y + 44, 50, 46, "#e6e0cc");
  const tabs = [palette.accent, "#d79b45", "#5c8fb0"];
  const counts = [3, 2, 1];
  for (let col = 0; col < 3; col++) {
    const cx = x + 10 + col * 17;
    box(cx, y + 46, 15, 4, tabs[col]);
    if (col) box(cx - 1, y + 46, 1, 42, "#c8c1ab");
    for (let card = 0; card < counts[col]; card++) {
      const cy = y + 52 + card * 12;
      box(cx + 1, cy, 13, 9, "#fbf7e8");
      box(cx + 1, cy, 13, 2, tabs[(col + card) % 3]);
      box(cx + 3, cy + 4, 8, 1, "#9d9a8a");
      box(cx + 3, cy + 6, 5, 1, "#b9b5a2");
    }
  }
  box(x + 6, y + 92, 54, 3, "#6f5a46");
}

function drawMonitorBank(x: number, y: number): void {
  // Auto: a station of several monitors. Screens stay dim; only the desk monitor shows state.
  box(x + 4, y + 84, 58, 14, "#6f4937");
  box(x + 4, y + 84, 58, 10, "#a77350");
  box(x + 6, y + 85, 54, 2, "#d6a77d");
  box(x + 17, y + 89, 32, 4, "#d9d2bd");
  const screen = (mx: number, my: number, w: number, h: number): void => {
    box(mx, my, w, h, "#2f332f");
    box(mx + 2, my + 2, w - 4, h - 4, "#566a76");
    box(mx + 3, my + 4, Math.max(3, w - 9), 1, "#8fa6b2");
    box(mx + 3, my + 7, Math.max(3, w - 12), 1, "#7a909c");
  };
  screen(x + 21, y + 56, 24, 19);
  screen(x + 4, y + 60, 16, 14);
  screen(x + 46, y + 60, 16, 14);
  screen(x + 24, y + 42, 18, 11);
  box(x + 31, y + 53, 4, 3, "#4a4d47");
  box(x + 31, y + 75, 4, 6, "#4a4d47");
  box(x + 10, y + 74, 4, 8, "#4a4d47");
  box(x + 52, y + 74, 4, 8, "#4a4d47");
  box(x + 26, y + 81, 14, 3, "#373b36");
}

function drawWorkshop(x: number, y: number): void {
  // Xưởng thử nghiệm: a whiteboard, a long workbench and a small equipment shelf. No person, no signal.
  box(x + 8, y + 24, 56, 30, "#7d807a");
  box(x + 10, y + 26, 52, 26, "#ecebe1");
  box(x + 13, y + 29, 24, 1, "#4d719d");
  box(x + 13, y + 33, 12, 8, "#c9d6e3");
  box(x + 14, y + 34, 10, 6, "#ecebe1");
  box(x + 25, y + 36, 7, 1, "#b0574a");
  box(x + 32, y + 33, 12, 8, "#e6d3a8");
  box(x + 33, y + 34, 10, 6, "#ecebe1");
  box(x + 44, y + 36, 6, 1, "#b0574a");
  box(x + 49, y + 33, 10, 8, "#c9d9c3");
  box(x + 50, y + 34, 8, 6, "#ecebe1");
  box(x + 13, y + 45, 30, 1, "#8d908a");
  box(x + 13, y + 48, 18, 1, "#8d908a");
  box(x + 14, y + 53, 30, 2, "#6c6f69");
  box(x + 34, y + 72, 152, 12, "#76583f");
  box(x + 34, y + 66, 152, 6, "#b08a5f");
  box(x + 36, y + 67, 148, 1, "#cfa979");
  box(x + 38, y + 84, 4, 16, "#5a4535");
  box(x + 178, y + 84, 4, 16, "#5a4535");
  box(x + 42, y + 92, 136, 2, "#5a4535");
  box(x + 44, y + 60, 18, 6, "#3f7a5a");
  box(x + 47, y + 62, 4, 3, "#2c4d3c");
  box(x + 54, y + 62, 6, 2, "#d0c27a");
  box(x + 70, y + 62, 24, 4, "#d8c9a0");
  box(x + 100, y + 57, 12, 9, "#d8b04a");
  box(x + 102, y + 59, 8, 3, "#53584f");
  box(x + 122, y + 58, 8, 8, "#8a8f96");
  box(x + 134, y + 60, 6, 6, "#6f8fa9");
  box(x + 146, y + 61, 20, 5, "#77828a");
  box(x + 188, y + 26, 30, 52, "#6b5240");
  for (let shelf = 0; shelf < 3; shelf++) box(x + 190, y + 28 + shelf * 16, 26, 13, "#3e3a33");
  box(x + 192, y + 32, 7, 9, "#c9a24f");
  box(x + 201, y + 34, 6, 7, "#6f8fa9");
  box(x + 209, y + 30, 5, 11, "#b36a4a");
  box(x + 192, y + 49, 11, 8, "#8a8f96");
  box(x + 206, y + 47, 8, 10, "#7c9a7a");
  box(x + 192, y + 66, 9, 9, "#6f8fa9");
  box(x + 203, y + 68, 11, 7, "#c9a24f");
}
function drawRoom(id: string, state: RoomState): void {
  const room = roomById.get(id)!;
  const project = room.palette;
  const { x, y } = slotById.get(id)!;
  box(x + 2, y + 4, roomWidth, roomHeight, "#253934");
  box(x, y, roomWidth, roomHeight, id === selected ? project.light : "#496156");
  box(x + 3, y + 3, roomWidth - 6, roomHeight - 6, "#d4be98");
  for (let row = 20; row < roomHeight - 4; row += 8) {
    box(x + 4, y + row, roomWidth - 8, 1, "#bfa682");
    for (let col = 16 + (row % 16 === 12 ? 12 : 0); col < roomWidth - 4; col += 36) {
      box(x + col, y + row, 1, 8, "#c8af8b");
    }
  }
  box(x + 3, y + 3, roomWidth - 6, 16, "#5c6c60");
  box(x + 3, y + 18, roomWidth - 6, 2, "#998a72");
  // The window moves right when a long room name would run into it.
  context.font = "bold 10px system-ui";
  const windowX = Math.max(78, Math.ceil(context.measureText(room.name).width) + 20);
  box(x + windowX, y + 4, 76, 11, "#364f4e");
  box(x + windowX + 3, y + 5, 70, 8, "#a4c2b8");
  box(x + windowX + 36, y + 5, 4, 8, "#536d64");
  if (room.props === "workshop") {
    drawWorkshop(x, y);
  } else {
    if (room.props === "image-board") drawImageBoard(x, y, project);
    else if (room.props === "task-board") drawTaskBoard(x, y, project);
    else drawMonitorBank(x, y);
    box(x + 63, y + 40, 105, 65, project.rug);
    box(x + 66, y + 43, 99, 1, project.light);
    box(x + 66, y + 101, 99, 1, project.light);
    plant(x + 190, y + 34);
    drawDesk(x + 108, y + 60, project, state, typingPose(room, state));
  }
  box(x + 85, y + roomHeight - 4, 53, 4, "#927755");
  context.fillStyle = "#e7eee5";
  context.fillText(room.name, x + 10, y + 14);
  // Static, and only for a state proven running on live data (a stale connection reads as "unknown").
  if (state === "running") {
    const label = "Đang chạy";
    const width = Math.ceil(context.measureText(label).width) + 8;
    const left = x + roomWidth - 6 - width;
    box(left, y + 4, width, 11, "#7cd2a0");
    context.fillStyle = "#1f3a2e";
    context.fillText(label, left + 4, y + 13);
  }
}

/** An unassigned room never reads the watcher, whatever the other keys report. */
function roomState(room: RoomConfig): RoomState {
  if (!room.watchKey) return "unassigned";
  return connection === "connected" ? snapshot!.desks[room.watchKey].state : "unknown";
}

function drawFloor(): void {
  // Draw in floor units; the transform turns each one into an exact block of device pixels.
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.imageSmoothingEnabled = false;
  box(0, 0, floor.width, floor.height, "#334840");
  box(floor.aisleX, 0, 22, floor.height, "#56695e");
  for (const y of floor.hallways) {
    box(0, y, floor.width, CORRIDOR_HEIGHT, "#56695e");
    for (let x = 5; x < floor.width; x += 14) box(x, y + 6, 7, 2, "#74867a");
  }
  for (const room of rooms) drawRoom(room.id, roomState(room));
}

function render(): void {
  if (connectionStatus.dataset.state !== connection) {
    connectionStatus.dataset.state = connection;
    connectionLabel.textContent = connectionText[connection];
  }
  for (const room of rooms) {
    const button = projectButtons.get(room.id)!;
    const state = roomState(room);
    button.dataset.state = state;
    button.setAttribute("aria-pressed", String(room.id === selected));
    const status = state === "unknown" ? "Chưa có dữ liệu" : state === "unassigned" ? "Chưa chọn dự án" : roomStatusText[state];
    const label = projectLabels.get(room.id)!;
    if (label.textContent !== status) label.textContent = status;
  }
  const room = roomById.get(selected)!;
  const desk = room.watchKey ? snapshot?.desks[room.watchKey] : undefined;
  projectTitle.textContent = room.name;
  projectState.textContent = !room.watchKey ? "Chưa chọn dự án"
    : desk ? (connection === "stale" ? "Lần cuối · " : "") + statusText[desk.state]
    : connection === "connecting" ? "Đang đợi dữ liệu" : "Chưa có dữ liệu";
  claudeSignal.textContent = claudeActivityText(desk, Date.now());
  // A positive count next to a failed source is only a lower bound.
  workersSignal.textContent = desk ? (desk.workers === null ? (desk.partial?.agents ? "Không đọc được" : "—")
    : (desk.atLeast?.workers ? "Ít nhất " : "") + desk.workers) : "—";
  delegationsSignal.textContent = desk ? (desk.delegations === null ? "Không đọc được"
    : (desk.atLeast?.delegations ? "Ít nhất " : "") + desk.delegations) : "—";
  facts.hidden = lastUpdate.hidden = !room.watchKey;
  lastUpdate.textContent = snapshot ? `Đồng bộ lúc ${formatTime.format(snapshot.at)} (GMT+7)` : "Chưa nhận dữ liệu.";
  const running = rooms.some((item) => cursorActive(cursorInput(item)));
  cursorOn = running && cursorLit(Date.now());
  const drawing = scale + selected + rooms.map((item) => projectButtons.get(item.id)!.dataset.state).join(",") + (running ? (cursorOn ? "+" : "-") : "");
  if (drawing !== painted) {
    drawFloor();
    painted = drawing;
  }
  syncBlink(running);
}

function cursorInput(room: RoomConfig) {
  return { state: roomState(room), connection, hidden: document.hidden, reducedMotion: reducedMotion.matches };
}

/** The timer exists only while some room is running on live data; it is cleared the moment that stops being true. */
function syncBlink(running: boolean): void {
  if (running && !blinkTimer) blinkTimer = window.setInterval(render, BLINK_HALF_MS);
  else if (!running && blinkTimer) { window.clearInterval(blinkTimer); blinkTimer = 0; }
}
reducedMotion.addEventListener("change", render);

/**
 * At wide viewports the canvas gets a whole-number scale in device pixels (backing store = floor x scale, CSS size = backing / DPR),
 * so the floor is never stretched. Narrow viewports keep the fluid 100% width.
 */
function fitFloor(): void {
  const dpr = window.devicePixelRatio || 1;
  const sideBySide = inspector.offsetTop === layout.offsetTop;
  let next = 0;
  if (sideBySide) {
    const gap = parseFloat(getComputedStyle(layout).columnGap) || 0;
    const frame = floorPanel.offsetWidth - floorPanel.clientWidth;
    // Measure the shell, not the layout: the centered group is sized from this scale, so resize can still scale up.
    const width = (shell.clientWidth - inspector.offsetWidth - gap - frame) * dpr;
    const height = (window.innerHeight - floorPanel.getBoundingClientRect().top - projectList.offsetHeight - frame - 24) * dpr;
    next = pixelScale(floor, width, height);
  }
  const device = next || 1;
  if (next) { layout.dataset.fit = "integer"; shell.dataset.fit = "integer"; } else { delete layout.dataset.fit; delete shell.dataset.fit; }
  const gapPx = parseFloat(getComputedStyle(layout).columnGap) || 0;
  // One centered group: heading, floor and inspector share this width.
  if (next) shell.style.setProperty("--group", `${floor.width * next / dpr + 2 + gapPx + inspector.offsetWidth}px`);
  else shell.style.removeProperty("--group");
  floorPanel.style.width = next ? `${floor.width * next / dpr + 2}px` : "";
  canvas.style.width = next ? `${floor.width * next / dpr}px` : "";
  canvas.style.height = next ? `${floor.height * next / dpr}px` : "";
  if (canvas.width !== floor.width * device || canvas.height !== floor.height * device || scale !== device) {
    canvas.width = floor.width * device;
    canvas.height = floor.height * device;
    scale = device;
    painted = "";
    render();
  }
}
window.addEventListener("resize", fitFloor);

function select(id: string): void {
  selected = id;
  render();
}

for (const room of rooms) projectButtons.get(room.id)!.addEventListener("click", () => select(room.id));
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * floor.width / bounds.width;
  const y = (event.clientY - bounds.top) * floor.height / bounds.height;
  const hit = roomAt(floor, x, y);
  if (hit) select(hit);
});

async function poll(): Promise<void> {
  if (pending || document.hidden) return;
  pending = true;
  try {
    const response = await fetch("/__izu/watch", { cache: "no-store", signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error("Watch HTTP " + response.status);
    const next = officeSnapshot(await response.json(), Date.now());
    if (!next) throw new Error("Invalid watch snapshot");
    snapshot = next;
    receivedAt = Date.now();
    connection = "connected";
  } catch {
    connection = snapshot ? "stale" : "unavailable";
  } finally {
    pending = false;
    render();
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { render(); return; }
  if (snapshot && Date.now() - receivedAt >= 9000) {
    connection = "stale";
    render();
  }
  void poll();
});
render();
fitFloor();
void poll();
window.setInterval(() => void poll(), 3000);
