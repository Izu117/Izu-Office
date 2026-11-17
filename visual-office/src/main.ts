import "./style.css";
import { agents, deepSeekPool, rooms, stateNames, type DemoState } from "./demo";
import { setupRailToggles } from "./rail-toggle";
import { ActivityCues, agentBoard, claudePresence, desiredStates, feedRows, isWatchPayload, type Desired, type WatchPayload } from "./presence";
import { setupRunner } from "./runner-ui";
import { sceneWorkers, workerKey, workerStatus } from "./activity-scene";
import { OfficeScene } from "./vendor/office-ai/renderer/OfficeScene";
import { BackdropScene } from "./vendor/office-ai/renderer/BackdropScene";

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = element("agent-list");
const tabs = element("room-tabs");
const actions = element("state-actions");
const statuses = new Map<string, DemoState>(agents.map((agent) => [agent.id, agent.state]));
let selectedAgent: string = "claude";
let live = false;
let lastDesired: Desired = {};
const cues = new ActivityCues();

const projectRoom = (id: string) => rooms.find((room) => room.id === id);
/** Rooms with watcher activity: the three projects plus the hub, whose event key stays "izu". */
const activityRooms = [...rooms.map((room) => ({ id: room.id as string })), { id: "izu" }];
const roomName = (id: string) => projectRoom(id)?.name ?? (id === "hub" ? "Điều phối" : id === "izu" ? "Izu Office" : "Dự án cũ · ngoài phạm vi");
const actionNames: Record<DemoState, string> = { idle: "Nghỉ", walking: "Đi bộ", working: "Làm việc", reviewing: "Review" };
// entry.ts opens this module for ?scene=v2, ?scene=v1 and the runner flags. Anything but v1 gets Scene V2; ?scene=v1 keeps the old scene.
const Scene = new URLSearchParams(location.search).get("scene") === "v1" ? OfficeScene : BackdropScene;
if (Scene === BackdropScene) document.body.classList.add("scene-v2");
if (Scene === BackdropScene) setupRailToggles();
const scene = new Scene(selectAgent, updateState);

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
  element("agent-portrait").dataset.workerAvatar = agent.room === "pool" ? agent.avatar : "";
  element("agent-name").textContent = agent.name;
  element("agent-role").textContent = agent.role;
  const isWorker = agent.room === "pool";
  element("agent-room").textContent = isWorker ? "Nhóm dùng chung" : roomName(agent.room);
  element("agent-task-label").textContent = "NHIỆM VỤ MÔ PHỎNG";
  element("task-title").textContent = agent.task;
  element("task-detail").textContent = agent.detail;
  actions.hidden = isWorker;
  for (const row of list.querySelectorAll("button")) {
    row.setAttribute("aria-pressed", String(row.dataset.agent === id));
  }
  updateState(id, statuses.get(id) ?? "idle");
  if (showDetails) {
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
  badge.textContent = stateNames[state] + (live ? " · Trực tiếp" : " · Mô phỏng");
  badge.dataset.state = state;
  for (const button of actions.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.state === state));
  }
}

function showRoster(): void {
  element("agent-count").textContent = String(agents.length).padStart(2, "0");
  for (const group of [{ id: "hub", name: "Điều phối", color: "#db9a39" }, ...rooms,
    { id: "pool", name: "DeepSeek · tối đa " + deepSeekPool.maxActive, color: "#45988e" }]) {
    const title = document.createElement("h3");
    title.className = "team-group";
    title.style.setProperty("--zone", group.color);
    title.textContent = group.name;
    list.appendChild(title);
    for (const agent of agents.filter((item) => item.room === group.id)) {
      const row = document.createElement("button");
      row.type = "button";
      row.dataset.agent = agent.id;
      const isWorker = agent.room === "pool";
      row.dataset.pool = String(isWorker);
      row.innerHTML = '<i class="portrait" aria-hidden="true"></i><span class="agent-copy"><strong></strong><small></small><span class="agent-state"></span></span>';
      row.querySelector<HTMLElement>(".portrait")!.dataset.tier = agent.tier;
      if (isWorker) row.querySelector<HTMLElement>(".portrait")!.dataset.workerAvatar = agent.avatar;
      row.querySelector("strong")!.textContent = agent.name;
      row.querySelector("small")!.textContent = agent.role;
      row.addEventListener("click", () => selectAgent(agent.id));
      list.appendChild(row);
      updateState(agent.id, agent.state);
    }
  }
}

const targetNames = { sol: "Codex Sol", deepseek: "DeepSeek", gemini: "Gemini" } as const;
const outcomeNames = { running: "Đang chạy", ended: "Đã kết thúc", failed: "Lỗi hoặc bị ngắt" } as const;
const clock = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });

// Spec 006a: subagent status per project room, grouped by parent session (up to 3 workers per room, +N overflow).
function showWorkers(feed: HTMLElement, payload: WatchPayload): void {
  const boards = agentBoard(payload, activityRooms).filter((board) => board.workers.length);
  if (!boards.length) return;
  const heading = document.createElement("h3");
  heading.className = "feed-heading";
  heading.textContent = "Agent con đang theo dõi";
  feed.appendChild(heading);
  for (const board of boards) {
    const group = document.createElement("div");
    group.className = "worker-room";
    group.dataset.room = board.room;
    const name = document.createElement("p");
    name.className = "feed-identity";
    name.textContent = "Claude · " + roomName(board.room);
    group.appendChild(name);
    let session = "";
    for (const worker of board.workers) {
      if (worker.sessionId !== session) {
        session = worker.sessionId;
        const parent = document.createElement("small");
        parent.className = "worker-session";
        parent.dataset.session = worker.sessionId;
        parent.textContent = "Phiên " + worker.sessionId.slice(0, 8);
        group.appendChild(parent);
      }
      const row = document.createElement("div");
      row.className = "worker-row";
      row.dataset.status = worker.status;
      row.dataset.agent = worker.agentId;
      row.dataset.session = worker.sessionId;
      row.dataset.delivered = String(worker.delivered);
      const who = document.createElement("span");
      who.textContent = worker.agentType + " · " + worker.agentId.slice(0, 8);
      const status = document.createElement("strong");
      status.textContent = worker.text + (worker.delivered ? " · đã báo cáo" : "");
      row.append(who, status);
      group.appendChild(row);
    }
    if (board.overflow) {
      const more = document.createElement("small");
      more.className = "worker-overflow";
      more.textContent = "+" + board.overflow;
      group.appendChild(more);
    }
    feed.appendChild(group);
  }
}

function showLiveFeed(payload: WatchPayload): void {
  const feed = element("feed");
  feed.replaceChildren();
  showWorkers(feed, payload);
  const title = document.createElement("h3");
  title.className = "feed-heading";
  title.textContent = "Ủy quyền gần đây";
  feed.appendChild(title);
  const rows = feedRows(payload);
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "feed-empty";
    empty.textContent = "Chưa thấy phiên Claude Code nào ủy quyền trong các phòng.";
    feed.appendChild(empty);
    return;
  }
  for (const row of rows) {
    const entry = document.createElement("div");
    entry.className = "feed-entry";
    entry.dataset.outcome = row.outcome;
    const copy = document.createElement("div");
    copy.className = "feed-copy";
    const identity = document.createElement("p");
    identity.className = "feed-identity";
    identity.textContent = "Claude · " + roomName(row.project) + " → " + targetNames[row.target];
    const label = document.createElement("strong");
    label.textContent = outcomeNames[row.outcome];
    const description = document.createElement("p");
    description.textContent = row.label;
    const time = document.createElement("small");
    const date = new Date(row.at ?? "");
    time.textContent = Number.isNaN(date.getTime()) ? "Giờ chưa rõ" : clock.format(date);
    copy.append(identity, label, description, time);
    entry.appendChild(copy);
    feed.appendChild(entry);
  }
}

function applyWatch(payload: WatchPayload): void {
  const workerIds = agents.filter((agent) => agent.room === "pool").map((agent) => agent.id);
  const desired = desiredStates(payload, rooms, workerIds);
  if (!live) {
    live = true;
    document.querySelector(".local b")!.textContent = "TRỰC TIẾP";
    const foot = document.querySelector(".rail.team .rail-foot");
    if (foot?.lastChild) foot.lastChild.textContent = " Trực tiếp từ phiên Claude Code";
  }
  for (const [id, state] of Object.entries(desired)) {
    if (lastDesired[id] === state) continue;
    lastDesired[id] = state;
    scene.setDemoState(id, state);
  }
  if ("setPresence" in scene) {
    for (const [id, present] of Object.entries(claudePresence(payload, rooms))) scene.setPresence(id, present);
  }
  showLiveFeed(payload);
  // One-shot cues: nothing on first load or after a server restart; only fresh, verified events afterwards.
  if ("setWorkers" in scene) {
    const roomIds = activityRooms.map((room) => room.id);
    // One-shot beats first (a reporting worker keeps its slot), then persistent status from the snapshot.
    for (const cue of cues.accept(payload, roomIds)) {
      if (cue.kind === "handoff") scene.queueVisit(cue.room, cue.sessionId ?? "", cue.promptId ?? String(cue.seq));
      else {
        const agent = payload.projects[cue.room]?.agents?.find((item) => item.agentId === cue.agentId && item.parentSessionId === cue.sessionId);
        if (agent && cue.agentId && cue.sessionId) scene.reportBack(workerKey(cue.room, cue.sessionId, cue.agentId), cue.room, workerStatus(agent));
      }
      // Observable trace of accepted cues (count and last), used by the browser check; carries no content.
      document.body.dataset.cueCount = String(Number(document.body.dataset.cueCount ?? 0) + 1);
      document.body.dataset.lastCue = cue.kind + ":" + cue.room + ":" + cue.seq;
    }
    scene.setWorkers(sceneWorkers(payload, roomIds));
  }
  updateState(selectedAgent, statuses.get(selectedAgent) ?? "idle");
}

// Read-only poll of the local watch endpoint. Any failure keeps the last view (or the demo before the first success).
function startWatch(): void {
  let busy = false;
  const poll = async () => {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const response = await fetch("/__izu/watch" + cues.query(), { cache: "no-store" });
      const data: unknown = await response.json();
      if (response.ok && isWatchPayload(data)) applyWatch(data);
    } catch {
      // Endpoint unavailable (not on the local dev server): the demo view stays.
    } finally {
      busy = false;
    }
  };
  void poll();
  setInterval(() => void poll(), 3000);
}

function showFeed(): void {
  const feed = element("feed");
  feed.replaceChildren();
  const title = document.createElement("h3");
  title.className = "feed-heading";
  title.textContent = "Hoạt động mô phỏng";
  feed.appendChild(title);
  for (const agent of agents.filter((item) => ["claude", "sol-game", "gemini"].includes(item.id))) {
    const entry = document.createElement("div");
    entry.className = "feed-entry feed-demo";
    const avatar = document.createElement("span");
    avatar.className = "feed-avatar portrait";
    avatar.setAttribute("aria-hidden", "true");
    avatar.dataset.tier = agent.tier;
    const copy = document.createElement("div");
    copy.className = "feed-copy";
    const identity = document.createElement("p");
    identity.className = "feed-identity";
    identity.textContent = agent.name;
    const label = document.createElement("strong");
    label.textContent = stateNames[agent.state];
    const description = document.createElement("p");
    description.textContent = agent.task;
    const room = document.createElement("small");
    room.textContent = projectRoom(agent.room)?.name ?? "Điều phối";
    copy.append(identity, label, description, room);
    entry.append(avatar, copy);
    feed.appendChild(entry);
  }
}

// The Codex background runner (spec 001) is left as it was. Its entry points are ?phase4a-runner (fixture or BLOCKED review) and ?phase4a-smoke.
const runningRooms = new Set<string>();
const runner = setupRunner((project, state) => {
  const room = projectRoom(project);
  if (!room) return;
  if (state !== "RUNNING") {
    if (runningRooms.delete(room.id)) scene.setDemoState(room.sol, "idle");
  } else if (!runningRooms.has(room.id)) {
    runningRooms.add(room.id);
    scene.setDemoState(room.sol, "working");
  }
});

function focus(id: string): void {
  scene.focus(id);
  element("scene-label").textContent = id === "all" ? "TOÀN CẢNH" : roomName(id).toUpperCase();
  for (const button of tabs.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.room === id));
  }
}

async function start(): Promise<void> {
  showRoster();
  showFeed();
  element("tab-feed").addEventListener("click", () => setPanel("feed"));
  element("tab-detail").addEventListener("click", () => setPanel("detail"));
  selectAgent("claude", false);
  await scene.init(element("office-canvas"));
  scene.selectAgent(selectedAgent);
  startWatch();
  const motion = element<HTMLButtonElement>("reduce-motion");
  const setMotion = (reduced: boolean) => {
    motion.setAttribute("aria-pressed", String(reduced));
    motion.textContent = reduced ? "▶" : "Ⅱ";
    motion.title = reduced ? "Bật lại chuyển động demo" : "Giảm chuyển động demo";
    scene.setReducedMotion(reduced);
  };
  setMotion(matchMedia("(prefers-reduced-motion: reduce)").matches);
  motion.addEventListener("click", () => setMotion(motion.getAttribute("aria-pressed") !== "true"));
  const flags = new URLSearchParams(location.search);
  if (flags.has("phase4a-smoke") || flags.has("phase4a-runner")) {
    element("agent-detail").hidden = true;
    setPanel("detail");
    if (flags.has("phase4a-smoke")) void runner.prepareSmoke(); else runner.prepareFixture();
  }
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
}

start().catch((error: unknown) => {
  element("scene-message").textContent = "Không thể mở cảnh 2.5D. Kiểm tra WebGL và các asset cục bộ.";
  console.error(error);
});
if (import.meta.hot) import.meta.hot.dispose(() => scene.destroy());
