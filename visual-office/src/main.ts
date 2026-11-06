import "./style.css";
import { agents, rooms, stateNames, type DemoState } from "./demo";
import { OfficeScene } from "./vendor/office-ai/renderer/OfficeScene";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const statuses = new Map<string, DemoState>(agents.map((agent) => [agent.id, agent.state]));
const tabs = byId("room-tabs");
const list = byId("agent-list");
const actions = byId("state-actions");
const message = byId("scene-message");
let selected = "claude";
let roomId = "all";

const roomName = (id: string) => rooms.find((room) => room.id === id)?.name ?? "Điều phối trung tâm";
const actionNames: Record<DemoState, string> = { idle: "Nghỉ", walking: "Đi bộ", working: "Làm việc", reviewing: "Review" };
const monograms: Record<string, string> = { Claude: "CL", Sol: "CS", DeepSeek: "DS", Gemini: "GE" };
const scene = new OfficeScene(select, updateState);

function select(id: string): void {
  const agent = agents.find((item) => item.id === id);
  if (!agent) return;
  selected = id;
  scene.selectAgent(id);
  byId("agent-name").textContent = agent.name;
  byId("agent-role").textContent = agent.role;
  const icon = byId("agent-monogram");
  icon.textContent = monograms[agent.short];
  icon.dataset.tier = agent.tier;
  byId("agent-room").textContent = roomName(agent.room);
  byId("task-title").textContent = agent.task;
  byId("task-detail").textContent = agent.detail;
  for (const button of list.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.agent === selected));
  }
  updateState(id, statuses.get(id)!);
}

function updateState(id: string, state: DemoState): void {
  statuses.set(id, state);
  const row = Array.from(list.querySelectorAll("button")).find((button) => button.dataset.agent === id);
  if (row) {
    row.dataset.state = state;
    row.querySelector("small")!.textContent = stateNames[state];
  }
  if (id !== selected) return;
  const badge = byId("agent-status");
  badge.textContent = stateNames[state];
  badge.dataset.state = state;
  for (const button of actions.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.state === state));
  }
}

function showRoster(): void {
  const visible = agents.filter((agent) => roomId === "all" || agent.room === roomId);
  byId("roster-heading").textContent = roomId === "all" ? "Agent trên sàn" : roomName(roomId);
  byId("agent-count").textContent = String(visible.length).padStart(2, "0");
  list.replaceChildren(...visible.map((agent) => {
    const row = document.createElement("button");
    row.type = "button";
    row.dataset.agent = agent.id;
    row.dataset.state = statuses.get(agent.id);
    row.innerHTML = `<i class="status-dot"></i><span>${agent.name}</span><small>${stateNames[statuses.get(agent.id)!]}</small>`;
    row.setAttribute("aria-pressed", String(agent.id === selected));
    row.addEventListener("click", () => select(agent.id));
    return row;
  }));
}

function focus(id: string): void {
  roomId = id;
  scene.focus(id);
  byId("scene-label").textContent = id === "all" ? "TỔNG QUAN" : roomName(id).toUpperCase();
  for (const button of tabs.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.room === id));
  }
  showRoster();
  if (id !== "all" && !agents.some((agent) => agent.id === selected && agent.room === id)) {
    select(agents.find((agent) => agent.room === id)!.id);
  }
}

async function start(): Promise<void> {
  await scene.init(byId("office-canvas"));
  const zones = [{ id: "all", number: "⌗", name: "Toàn cảnh", color: "#e9cc96" }, ...rooms];
  for (const zone of zones) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.room = zone.id;
    button.style.setProperty("--zone-color", zone.color);
    button.innerHTML = `<span>${zone.number}</span>${zone.name}`;
    button.addEventListener("click", () => focus(zone.id));
    tabs.appendChild(button);
  }
  for (const [state, label] of Object.entries(actionNames)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.state = state;
    button.textContent = label;
    button.addEventListener("click", () => scene.setDemoState(selected, state as DemoState));
    actions.appendChild(button);
  }
  byId("fit").addEventListener("click", () => focus("all"));
  byId("zoom-in").addEventListener("click", () => scene.zoomBy(0.15));
  byId("zoom-out").addEventListener("click", () => scene.zoomBy(-0.15));
  focus("all");
  select(selected);
  message.hidden = true;
  scene.setDemoState("deepseek", "working");
}

start().catch((error: unknown) => {
  message.textContent = "Không thể mở cảnh 2.5D. Kiểm tra WebGL và các asset cục bộ.";
  console.error(error);
});
if (import.meta.hot) import.meta.hot.dispose(() => scene.destroy());
