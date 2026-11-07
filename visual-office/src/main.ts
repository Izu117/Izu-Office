import "./style.css";
import { agents, rooms, stateNames, type DemoState } from "./demo";
import { confirmHandoff, currentStatus, enqueue, progressLabels, readLegacyNotes, readQueue, updateTask,
  type LocalTask, type Progress } from "./task-queue";
import { OfficeScene } from "./vendor/office-ai/renderer/OfficeScene";

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = element("agent-list");
const tabs = element("room-tabs");
const actions = element("state-actions");
const composer = element<HTMLFormElement>("task-composer");
const project = element<HTMLSelectElement>("task-project");
const recipient = element<HTMLSelectElement>("task-recipient");
const draft = element<HTMLTextAreaElement>("task-draft");
const send = element<HTMLButtonElement>("task-save");
const openSaved = element<HTMLButtonElement>("open-saved-task");
const progress = element<HTMLSelectElement>("task-progress");
const result = element<HTMLTextAreaElement>("task-result");
const statuses = new Map<string, DemoState>(agents.map((agent) => [agent.id, agent.state]));
let selectedAgent: string = "claude";
let selectedTask: string | undefined;
let lastSaved: string | undefined;
let tasks: LocalTask[] = [];

const roomName = (id: string) => rooms.find((room) => room.id === id)?.name ?? "Điều phối";
const agentName = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id;
const actionNames: Record<DemoState, string> = { idle: "Nghỉ", walking: "Đi bộ", working: "Làm việc", reviewing: "Review" };
const clock = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
const scene = new OfficeScene(selectAgent, updateState);
const shortId = (id: string) => "IZU-" + id.slice(0, 8).toUpperCase();
const solByRoom: Record<string, string> = { cotk: "sol-game", hoc: "sol-web", trainer: "sol-lab" };
const cliClient = (task: LocalTask) => task.recipient === "claude" ? "claude"
  : task.recipient === solByRoom[task.room] ? "codex" : undefined;
const cliStatus = element("cli-status");

async function requestCli(operation: "open" | "status"): Promise<void> {
  const task = tasks.find((item) => item.id === selectedTask);
  const client = task && cliClient(task);
  if (!task || !client || task.room === "trainer") return;
  const button = element<HTMLButtonElement>(operation === "open" ? "open-cli" : "check-cli");
  button.disabled = true;
  cliStatus.textContent = operation === "open" ? "Đang mở terminal…" : "Đang đọc dấu vết phiên…";
  try {
    const params = new URLSearchParams({ project: task.room, client });
    const response = await fetch("/__izu/cli/" + operation + "?" + params, {
      method: "POST", headers: { "X-Izu-Cli": "1" },
    });
    const data = await response.json();
    if (selectedTask !== task.id) return;
    if (!response.ok) {
      cliStatus.textContent = data.error ?? "UNKNOWN · Không đọc được CLI.";
    } else if (operation === "open") {
      cliStatus.textContent = "Đã yêu cầu mở terminal. Nhập OPEN trong cửa sổ đó để vào CLI. Chưa gửi task.";
    } else {
      cliStatus.textContent = data.source
        ? "UNKNOWN · " + data.source + " · File cập nhật " + new Date(data.lastActivity).toLocaleString("vi-VN")
          + ". Dấu vết dự án, chưa gắn với task."
        : "UNKNOWN · Chưa thấy dấu vết phiên phù hợp.";
    }
  } catch {
    if (selectedTask === task.id) cliStatus.textContent = "UNKNOWN · Bridge chưa sẵn sàng. Hãy sao chép contract.";
  } finally {
    button.disabled = false;
  }
}

function setPanel(panel: "feed" | "detail"): void {
  element("feed-panel").hidden = panel !== "feed";
  element("detail-panel").hidden = panel !== "detail";
  element("tab-feed").setAttribute("aria-pressed", String(panel === "feed"));
  element("tab-detail").setAttribute("aria-pressed", String(panel === "detail"));
}

function selectAgent(id: string, showDetails = true): void {
  const agent = agents.find((item) => item.id === id);
  if (!agent) return;
  selectedAgent = id;
  scene.selectAgent(id);
  element("agent-portrait").dataset.tier = agent.tier;
  element("agent-name").textContent = agent.name;
  element("agent-role").textContent = agent.role;
  element("agent-room").textContent = roomName(agent.room);
  element("task-title").textContent = agent.task;
  element("task-detail").textContent = agent.detail;
  const legacy = element("legacy-notes");
  const notes = legacy.querySelector("ul")!;
  notes.replaceChildren();
  try {
    for (const note of readLegacyNotes(id)) {
      const item = document.createElement("li");
      item.textContent = note;
      notes.appendChild(item);
    }
  } catch {
    // The demo stays usable even if older browser storage is unavailable.
  }
  legacy.hidden = !notes.childElementCount;
  for (const row of list.querySelectorAll("button")) {
    row.setAttribute("aria-pressed", String(row.dataset.agent === id));
  }
  updateState(id, statuses.get(id) ?? "idle");
  if (showDetails) {
    selectedTask = undefined;
    element("task-detail-card").hidden = true;
    element("agent-detail").hidden = false;
    setPanel("detail");
  }
}

function updateState(id: string, state: DemoState): void {
  statuses.set(id, state);
  const row = Array.from(list.querySelectorAll("button")).find((button) => button.dataset.agent === id);
  if (row) {
    row.dataset.state = state;
    row.querySelector<HTMLElement>(".agent-state")!.textContent = stateNames[state];
  }
  if (id !== selectedAgent) return;
  const badge = element("agent-status");
  badge.textContent = stateNames[state] + " · Mô phỏng";
  badge.dataset.state = state;
  for (const button of actions.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.state === state));
  }
}

function showRoster(): void {
  for (const group of [{ id: "hub", name: "Điều phối", color: "#db9a39" }, ...rooms]) {
    const title = document.createElement("h3");
    title.className = "team-group";
    title.style.setProperty("--zone", group.color);
    title.textContent = group.name;
    list.appendChild(title);
    for (const agent of agents.filter((item) => item.room === group.id)) {
      const row = document.createElement("button");
      row.type = "button";
      row.dataset.agent = agent.id;
      row.dataset.state = statuses.get(agent.id);
      row.innerHTML = '<i class="portrait" aria-hidden="true"></i><span class="agent-copy"><strong></strong><small></small><span class="agent-state"></span></span><span class="agent-queued" hidden></span>';
      row.querySelector<HTMLElement>(".portrait")!.dataset.tier = agent.tier;
      row.querySelector("strong")!.textContent = agent.name;
      row.querySelector("small")!.textContent = agent.role;
      row.querySelector(".agent-state")!.textContent = stateNames[statuses.get(agent.id)!];
      row.addEventListener("click", () => selectAgent(agent.id));
      list.appendChild(row);
    }
  }
}

function showQueue(): void {
  const feed = element("feed");
  try {
    tasks = readQueue();
  } catch {
    feed.textContent = "Không thể mở dữ liệu cục bộ trong trình duyệt.";
    return;
  }
  for (const status of Object.keys(progressLabels) as Progress[]) {
    element(status + "-count").textContent = String(tasks.filter((task) =>
      currentStatus(task) === status && (status !== "queued" || !task.handedOffAt)).length);
  }
  for (const row of list.querySelectorAll("button")) {
    const counter = row.querySelector<HTMLElement>(".agent-queued")!;
    const queued = tasks.filter((task) => task.recipient === row.dataset.agent && currentStatus(task) === "queued" && !task.handedOffAt).length;
    counter.hidden = !queued;
    counter.textContent = String(queued);
    counter.title = "Việc đang chờ gửi";
  }
  feed.replaceChildren();
  const heading = (label: string) => {
    const title = document.createElement("h3");
    title.className = "feed-heading";
    title.textContent = label;
    feed.appendChild(title);
  };
  heading("Hàng đợi cục bộ");
  const events = tasks.flatMap((task) => [
    { task, at: task.createdAt, status: "queued" as const, manual: false, description: task.body },
    ...task.updates.map((update) => ({
      task, at: update.at, status: update.status, manual: true, description: update.result || task.body,
    })),
  ]).sort((first, second) => second.at.localeCompare(first.at));
  for (const event of events) {
    const entry = document.createElement("button");
    entry.type = "button";
    entry.className = "feed-entry";
    entry.dataset.taskId = event.task.id;
    entry.dataset.state = event.status;
    entry.innerHTML = "<strong></strong><p></p><small></small>";
    entry.querySelector("strong")!.textContent = event.manual
      ? progressLabels[event.status] + " · Ghi tay"
      : event.task.handedOffAt ? "Đã bàn giao · Ghi tay" : "Đã lưu — chưa gửi AI";
    entry.querySelector("p")!.textContent = event.description;
    const date = new Date(event.at);
    const time = Number.isNaN(date.getTime()) ? "" : " · " + clock.format(date);
    entry.querySelector("small")!.textContent =
      shortId(event.task.id) + " · " + roomName(event.task.room) + " · " + agentName(event.task.recipient) + time;
    entry.addEventListener("click", () => openTask(event.task.id));
    feed.appendChild(entry);
  }
  if (!events.length) {
    const empty = document.createElement("p");
    empty.className = "feed-empty";
    empty.textContent = "Việc bạn giao sẽ xuất hiện ở đây.";
    feed.appendChild(empty);
  }
  heading("Hoạt động mô phỏng");
  for (const agent of [agents[0], agents[1], agents[4]]) {
    const demo = document.createElement("div");
    demo.className = "feed-entry feed-demo";
    demo.dataset.state = agent.state;
    demo.innerHTML = "<strong></strong><p></p>";
    demo.querySelector("strong")!.textContent = agent.name + " · " + stateNames[agent.state];
    demo.querySelector("p")!.textContent = agent.task;
    feed.appendChild(demo);
  }
}

function openTask(id: string): void {
  const task = tasks.find((item) => item.id === id);
  if (!task) return;
  selectedTask = id;
  element("saved-title").textContent = shortId(id);
  element("saved-meta").textContent = roomName(task.room) + " · " + agentName(task.recipient);
  element("saved-body").textContent = task.body;
  const client = cliClient(task);
  element("cli-actions").hidden = !client;
  element<HTMLButtonElement>("open-cli").hidden = task.room === "trainer";
  element<HTMLButtonElement>("check-cli").hidden = task.room === "trainer";
  element<HTMLButtonElement>("confirm-handoff").hidden = Boolean(task.handedOffAt) || task.room === "trainer";
  element("handoff-state").textContent = task.handedOffAt ? "Đã bàn giao · Ghi tay" : "Chưa gửi AI";
  cliStatus.textContent = task.room === "trainer" ? "UNKNOWN · Himoe chưa kết nối."
    : client ? "UNKNOWN · Chưa kiểm tra phiên CLI." : "CLI chưa kết nối cho người nhận này.";
  progress.value = currentStatus(task);
  result.value = task.updates.at(-1)?.result ?? "";
  element("contract-text").hidden = true;
  element("detail-feedback").textContent = "";
  element("task-detail-card").hidden = false;
  element("agent-detail").hidden = true;
  setPanel("detail");
}

function setupQueue(): void {
  for (const room of rooms) project.add(new Option(room.name, room.id));
  const setRecipients = () => {
    const wasSol = recipient.value.startsWith("sol-");
    recipient.replaceChildren(new Option("Claude Opus · Claude Code", "claude"),
      new Option("Codex Sol · Codex CLI", solByRoom[project.value]));
    if (wasSol) recipient.selectedIndex = 1;
  };
  setRecipients();
  project.addEventListener("change", setRecipients);
  for (const [id, name] of Object.entries(progressLabels)) progress.add(new Option(name, id));

  draft.addEventListener("input", () => { send.disabled = !draft.value.trim(); });
  draft.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!send.disabled) composer.requestSubmit();
    }
  });
  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    const body = draft.value.trim();
    if (!body) return;
    try {
      lastSaved = enqueue(project.value, recipient.value, body).id;
    } catch {
      element("task-feedback").dataset.state = "blocked";
      element("task-feedback").textContent = "Chưa lưu được. Nội dung vẫn ở ô nhập.";
      return;
    }
    draft.value = "";
    send.disabled = true;
    element("task-feedback").dataset.state = "done";
    element("task-feedback").textContent = "Đã lưu — chưa gửi AI · " + shortId(lastSaved);
    openSaved.hidden = false;
    showQueue();
    openTask(lastSaved);
  });
  openSaved.addEventListener("click", () => { if (lastSaved) openTask(lastSaved); });
  element("tab-feed").addEventListener("click", () => setPanel("feed"));
  element("tab-detail").addEventListener("click", () => setPanel("detail"));
  element("open-cli").addEventListener("click", () => void requestCli("open"));
  element("check-cli").addEventListener("click", () => void requestCli("status"));
  element("confirm-handoff").addEventListener("click", async () => {
    const id = selectedTask;
    if (!id || !window.confirm("Bạn đã tự gửi task trong CLI tương ứng?")) return;
    try {
      await confirmHandoff(id);
      showQueue();
      if (selectedTask === id) openTask(id);
    } catch {
      if (selectedTask === id) element("detail-feedback").textContent = "Chưa lưu được xác nhận.";
    }
  });
  element("copy-contract").addEventListener("click", async () => {
    const task = tasks.find((item) => item.id === selectedTask);
    if (!task) return;
    const contract = [
      "IZU OFFICE / TASK CONTRACT", "Task ID: " + task.id, "Dự án: " + roomName(task.room),
      "Người nhận: " + agentName(task.recipient), "Nguồn: bàn giao thủ công từ Izu Office",
      "Đọc hướng dẫn dự án và xác minh worktree, nhánh, HEAD trước khi làm.",
      "Chỉ phân tích cho đến khi chủ dự án duyệt phạm vi, quyền sửa và bước kiểm tra theo quy tắc repo.",
      "", "Yêu cầu", task.body,
      "", "Trả về kết quả, bằng chứng kiểm tra và phần còn vướng.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(contract);
      if (selectedTask === task.id) {
        element("contract-text").hidden = true;
        element("detail-feedback").textContent = "Đã sao chép task contract.";
      }
    } catch {
      if (selectedTask !== task.id) return;
      const text = element<HTMLTextAreaElement>("contract-text");
      text.value = contract;
      text.hidden = false;
      text.focus();
      text.select();
      element("detail-feedback").textContent = "Bấm Ctrl+C để sao chép nội dung đã chọn.";
    }
  });
  element<HTMLFormElement>("progress-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = selectedTask;
    if (!id) return;
    const save = element<HTMLButtonElement>("save-progress");
    save.disabled = true;
    try {
      await updateTask(id, progress.value as Progress, result.value.trim());
      showQueue();
      if (selectedTask === id) element("detail-feedback").textContent = "Đã lưu cập nhật ghi tay.";
    } catch {
      if (selectedTask === id) element("detail-feedback").textContent = "Chưa lưu được cập nhật.";
    } finally {
      save.disabled = false;
    }
  });
  window.addEventListener("storage", showQueue);
}

function focus(id: string): void {
  scene.focus(id);
  element("scene-label").textContent = id === "all" ? "TOÀN CẢNH" : roomName(id).toUpperCase();
  for (const button of tabs.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.room === id));
  }
}

async function start(): Promise<void> {
  setupQueue();
  showRoster();
  showQueue();
  selectAgent("claude", false);
  await scene.init(element("office-canvas"));
  scene.selectAgent(selectedAgent);
  for (const zone of [{ id: "all", number: "⌗", name: "Toàn cảnh", color: "#5782c6" }, ...rooms]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.room = zone.id;
    button.style.setProperty("--zone", zone.color);
    button.innerHTML = '<span></span>';
    button.querySelector("span")!.textContent = zone.number;
    button.append(zone.name);
    button.addEventListener("click", () => focus(zone.id));
    tabs.appendChild(button);
  }
  for (const [state, label] of Object.entries(actionNames)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.state = state;
    button.textContent = label;
    button.setAttribute("aria-pressed", String(statuses.get(selectedAgent) === state));
    button.addEventListener("click", () => scene.setDemoState(selectedAgent, state as DemoState));
    actions.appendChild(button);
  }
  element("fit").addEventListener("click", () => focus("all"));
  element("zoom-in").addEventListener("click", () => scene.zoomBy(0.15));
  element("zoom-out").addEventListener("click", () => scene.zoomBy(-0.15));
  focus("all");
  element("scene-message").hidden = true;
  scene.setDemoState("deepseek", "working");
}

start().catch((error: unknown) => {
  element("scene-message").textContent = "Không thể mở cảnh 2.5D. Kiểm tra WebGL và các asset cục bộ.";
  console.error(error);
});
if (import.meta.hot) import.meta.hot.dispose(() => scene.destroy());
