import "./office-2d.css";
import { officeSnapshot, projectIds, type Connection, type DeskState, type OfficeSnapshot, type ProjectId } from "./office-snapshot";

const projects = {
  lora: { name: "LoRA", x: 18, y: 20, accent: "#8063a0", light: "#d0aed9", hair: "#42313f", rug: "#b69bc8" },
  hoc: { name: "Hốc List", x: 270, y: 20, accent: "#367568", light: "#98c9a3", hair: "#3b3633", rug: "#95b49d" },
  auto: { name: "Auto", x: 18, y: 171, accent: "#af6c42", light: "#f2ba76", hair: "#53382f", rug: "#d4a477" },
  izu: { name: "Izu Office", x: 270, y: 171, accent: "#4d719d", light: "#a3c5e1", hair: "#273e56", rug: "#a1b4ca" },
} satisfies Record<ProjectId, { name: string; x: number; y: number; accent: string; light: string; hair: string; rug: string }>;

const statusText: Record<DeskState, string> = {
  quiet: "Yên tĩnh",
  recent: "Có hoạt động gần đây",
  running: "Có tác vụ đang chạy",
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
    <a class="office-brand" href="?scene=2d"><span class="office-mark" aria-hidden="true"></span>Izu Office</a>
    <a class="office-back" href="?scene=v2">Cảnh chibi <span aria-hidden="true">↗</span></a>
  </header>
  <main class="office-shell">
    <div class="office-heading">
      <h1>Văn phòng 2D</h1>
      <div class="office-connection" data-state="connecting" role="status"><i></i><span>Đang kết nối</span></div>
    </div>
    <div class="office-layout">
      <section class="office-floor" aria-label="Sơ đồ văn phòng">
        <canvas id="office-map" width="512" height="312" aria-label="Bản đồ nhìn từ trên xuống. Dùng các nút dự án bên dưới để chọn bàn."></canvas>
        <div class="office-projects" role="group" aria-label="Chọn bàn dự án">
          ${projectIds.map((id) => `<button type="button" data-project="${id}" data-state="unknown" aria-pressed="false"><i></i>${projects[id].name}</button>`).join("")}
        </div>
      </section>
      <section class="office-inspector" aria-labelledby="office-project-title">
        <h2 id="office-project-title"></h2>
        <p id="office-project-state"></p>
        <dl class="office-facts">
          <div><dt>Claude gần đây</dt><dd id="office-claude">—</dd></div>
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
const projectButtons = Object.fromEntries(projectIds.map((id) =>
  [id, document.querySelector<HTMLButtonElement>(`button[data-project="${id}"]`)!])) as Record<ProjectId, HTMLButtonElement>;
const formatTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
let selected: ProjectId = "lora";
let connection: Connection = "connecting";
let snapshot: OfficeSnapshot | null = null;
let receivedAt = 0;
let pending = false;
let painted = "";

const roomWidth = 224;
const roomHeight = 120;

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

function drawDesk(x: number, y: number, project: typeof projects[ProjectId], state: DeskState | "unknown"): void {
  box(x - 7, y - 20, 27, 23, "#504c42");
  box(x - 4, y - 19, 21, 15, "#7e7866");
  // One pixel portrait per desk. The monitor conveys state without swapping the character.
  box(x - 1, y - 14, 15, 16, "#45382f");
  box(x + 1, y - 16, 11, 15, project.hair);
  box(x, y - 9, 13, 9, "#bd8469");
  box(x + 2, y - 9, 9, 7, "#edbc96");
  box(x + 2, y - 6, 2, 2, "#47382e");
  box(x + 9, y - 6, 2, 2, "#47382e");
  box(x - 3, y, 19, 9, project.accent);
  box(x - 1, y + 1, 15, 2, project.light);
  box(x - 32, y + 9, 78, 25, "#6f4937");
  box(x - 32, y + 9, 78, 20, "#a77350");
  box(x - 30, y + 10, 74, 3, "#d6a77d");
  box(x - 26, y + 15, 14, 9, "#e2d1af");
  box(x - 24, y + 17, 10, 1, "#9d896e");
  box(x + 28, y + 15, 7, 7, "#e6dcc7");
  box(x + 30, y + 16, 3, 3, "#805d49");
  box(x - 6, y + 7, 25, 15, "#373b36");
  const lit = state === "running" || state === "recent";
  box(x - 4, y + 8, 21, 10, lit ? "#7cd2a0" : "#6a7976");
  box(x - 1, y + 11, lit ? 13 : 7, 1, lit ? "#e1f6ce" : "#8b9b93");
  if (lit) box(x - 1, y + 14, 8, 1, "#336554");
  box(x + 4, y + 22, 5, 3, "#53554e");
  box(x + 1, y + 25, 11, 1, "#373b36");
}

function drawRoom(id: ProjectId, state: DeskState | "unknown"): void {
  const project = projects[id];
  const { x, y } = project;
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
  box(x + 78, y + 4, 76, 11, "#364f4e");
  box(x + 81, y + 5, 70, 8, "#a4c2b8");
  box(x + 114, y + 5, 4, 8, "#536d64");
  box(x + 8, y + 51, 27, 47, "#8c674b");
  box(x + 9, y + 53, 25, 13, "#644e40");
  box(x + 9, y + 68, 25, 13, "#644e40");
  box(x + 9, y + 83, 25, 13, "#644e40");
  for (let book = 0; book < 4; book++) {
    const color = book % 2 ? project.light : project.accent;
    box(x + 12 + book * 5, y + 55, 3, 9 - book % 2, color);
    box(x + 12 + book * 5, y + 70, 3, 8 + book % 2, color);
  }
  box(x + 63, y + 40, 105, 65, project.rug);
  box(x + 66, y + 43, 99, 1, project.light);
  box(x + 66, y + 101, 99, 1, project.light);
  plant(x + 190, y + 34);
  drawDesk(x + 108, y + 60, project, state);
  box(x + 85, y + roomHeight - 4, 53, 4, "#927755");
  context.font = "bold 10px system-ui";
  context.fillStyle = "#e7eee5";
  context.fillText(project.name, x + 10, y + 14);
}

function drawFloor(): void {
  box(0, 0, canvas.width, canvas.height, "#334840");
  box(0, 148, canvas.width, 15, "#56695e");
  box(245, 0, 22, canvas.height, "#56695e");
  for (let x = 5; x < canvas.width; x += 14) box(x, 154, 7, 2, "#74867a");
  for (const id of projectIds) {
    const state = connection === "connected" ? snapshot!.desks[id].state : "unknown";
    drawRoom(id, state);
  }
}

function render(): void {
  if (connectionStatus.dataset.state !== connection) {
    connectionStatus.dataset.state = connection;
    connectionLabel.textContent = connectionText[connection];
  }
  for (const id of projectIds) {
    const button = projectButtons[id];
    const state = connection === "connected" ? snapshot!.desks[id].state : "unknown";
    button.dataset.state = state;
    button.setAttribute("aria-pressed", String(id === selected));
    button.setAttribute("aria-label", `${projects[id].name} · ${state === "unknown" ? "Chưa có dữ liệu hiện tại" : statusText[state]}`);
  }
  const desk = snapshot?.desks[selected];
  projectTitle.textContent = projects[selected].name;
  projectState.textContent = desk ? (connection === "stale" ? "Lần cuối · " : "") + statusText[desk.state]
    : connection === "connecting" ? "Đang đợi dữ liệu" : "Chưa có dữ liệu";
  claudeSignal.textContent = desk ? (desk.recent ? "Có" : "Không") : "—";
  workersSignal.textContent = desk?.workers?.toString() ?? "—";
  delegationsSignal.textContent = desk?.delegations.toString() ?? "—";
  lastUpdate.textContent = snapshot ? `Cập nhật lúc ${formatTime.format(snapshot.at)} (GMT+7)` : "Chưa nhận dữ liệu.";
  const drawing = selected + projectIds.map((id) => projectButtons[id].dataset.state).join(",");
  if (drawing !== painted) {
    drawFloor();
    painted = drawing;
  }
}

function select(id: ProjectId): void {
  selected = id;
  render();
}

for (const id of projectIds) projectButtons[id].addEventListener("click", () => select(id));
canvas.addEventListener("click", (event) => {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * canvas.width / bounds.width;
  const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
  const hit = projectIds.find((id) => {
    const room = projects[id];
    return x >= room.x && x < room.x + roomWidth && y >= room.y && y < room.y + roomHeight;
  });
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
  if (document.hidden) return;
  if (snapshot && Date.now() - receivedAt >= 9000) {
    connection = "stale";
    render();
  }
  void poll();
});
render();
void poll();
window.setInterval(() => void poll(), 3000);
