import "./style.css";
import { agents, deepSeekPool, rooms, stateNames, type DemoState } from "./demo";
import { readAssignments, setAssignment } from "./worker-pool";
import { setupRunner } from "./runner-ui";
import { bindSession, confirmHandoff, currentStatus, deepSeekResult, enqueue, progressLabels, readLegacyNotes, readQueue, recoverInterruptedRuns, saveDeepSeekRun, updateTask,
  type LocalTask, type Progress } from "./task-queue";
import { OfficeScene } from "./vendor/office-ai/renderer/OfficeScene";
import { BackdropScene } from "./vendor/office-ai/renderer/BackdropScene";

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = element("agent-list");
const tabs = element("room-tabs");
const actions = element("state-actions");
const workerForm = element<HTMLFormElement>("worker-form");
const workerProject = element<HTMLSelectElement>("worker-project");
const workerTask = element<HTMLTextAreaElement>("worker-task");
const workerFeedback = element("worker-feedback");
const workerClear = element<HTMLButtonElement>("worker-clear");
let workerAssignments: ReturnType<typeof readAssignments> = {};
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

const projectRoom = (id: string) => rooms.find((room) => room.id === id);
const roomName = (id: string) => projectRoom(id)?.name ?? (id === "hub" ? "Điều phối" : "Dự án cũ · ngoài phạm vi");
const agentName = (id: string) => id === "deepseek" ? "DeepSeek · Flash" : agents.find((agent) => agent.id === id)?.name ?? id;
const actionNames: Record<DemoState, string> = { idle: "Nghỉ", walking: "Đi bộ", working: "Làm việc", reviewing: "Review" };
const clock = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
const Scene = new URLSearchParams(location.search).get("scene") === "v2" ? BackdropScene : OfficeScene;
if (Scene === BackdropScene) document.body.classList.add("scene-v2");
const scene = new Scene(selectAgent, updateState);
const shortId = (id: string) => "IZU-" + id.slice(0, 8).toUpperCase();
const cliClient = (task: LocalTask) => {
  const room = projectRoom(task.room);
  if (!room) return;
  return task.recipient === "claude" ? "claude" : task.recipient === room.sol ? "codex" : undefined;
};
const cliStatus = element("cli-status");
const sessionBinding = element("session-binding");
const sessionOptions = element<HTMLSelectElement>("cli-sessions");

type Observation = {
  id?: string;
  state: "ACTIVE VERIFIED" | "LAST SEEN" | "UNKNOWN";
  source?: string;
  lastActivity?: string;
  observedAt?: string;
  sessions?: Observation[];
};

async function cliRequest(task: LocalTask, operation: "open" | "status", session?: string): Promise<Observation> {
  const client = cliClient(task);
  if (!client) throw new Error("CLI chưa kết nối.");
  const params = new URLSearchParams({ project: task.room, client });
  if (session) params.set("session", session);
  const response = await fetch("/__izu/cli/" + operation + "?" + params, {
    method: "POST", headers: { "X-Izu-Cli": "1" },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showBinding(task: LocalTask, observation?: Observation): void {
  const observedAt = observation?.observedAt ?? task.sessionObservedAt;
  sessionBinding.textContent = task.sessionId
    ? "Phiên " + task.sessionId + " · " + (observation?.state ?? "UNKNOWN") +
      (observation?.lastActivity
        ? " · " + observation.source + " · File cập nhật " + new Date(observation.lastActivity).toLocaleString("vi-VN")
        : "") + (observedAt ? " · Quan sát " + new Date(observedAt).toLocaleString("vi-VN") : "")
    : "";
}

async function checkSessions(task: LocalTask): Promise<void> {
  const button = element<HTMLButtonElement>("check-cli");
  button.disabled = true;
  cliStatus.textContent = "Đang đọc dấu vết phiên…";
  try {
    const listing = await cliRequest(task, "status");
    const bound = task.sessionId ? await cliRequest(task, "status", task.sessionId) : undefined;
    if (selectedTask !== task.id) return;
    const sessions = listing.sessions ?? [];
    sessionOptions.replaceChildren(...sessions.map((entry) =>
      new Option(entry.id!.slice(0, 8) + " · " + new Date(entry.lastActivity!).toLocaleString("vi-VN"), entry.id)));
    if (task.sessionId && sessions.some((entry) => entry.id === task.sessionId)) sessionOptions.value = task.sessionId;
    element("session-actions").hidden = !sessions.length;
    cliStatus.textContent = sessions.length ? "Chọn phiên theo thời điểm quan sát. Liên kết không xác nhận kết quả task."
      : "UNKNOWN · Chưa thấy phiên phù hợp.";
    showBinding(task, bound);
  } catch {
    if (selectedTask === task.id) {
      cliStatus.textContent = "UNKNOWN · Chưa đọc được phiên CLI.";
      element("session-actions").hidden = true;
      showBinding(task);
    }
  } finally {
    button.disabled = false;
  }
}

async function openCli(task: LocalTask): Promise<void> {
  const button = element<HTMLButtonElement>("open-cli");
  button.disabled = true;
  try {
    await cliRequest(task, "open");
    if (selectedTask === task.id) cliStatus.textContent =
      "Đã yêu cầu mở terminal. Nhập OPEN, rồi tự dán và gửi contract trong CLI.";
  } catch (error) {
    if (selectedTask === task.id) cliStatus.textContent =
      "Chưa mở được terminal. Task đã lưu. " + (error instanceof Error ? error.message : "");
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

function refreshAssignments(): void {
  try { workerAssignments = readAssignments(); } catch { return; }
  for (const row of list.querySelectorAll<HTMLButtonElement>('button[data-pool="true"]')) {
    const assignment = workerAssignments[row.dataset.agent!];
    row.querySelector("small")!.textContent = assignment ? roomName(assignment.project) : "Chưa phân công";
  }
}

function showWorkerPolicy(): void {
  element("worker-policy").textContent = workerProject.value === "hoc"
    ? "Hốc List: chỉ đọc. Giữ giới hạn và quy trình phê duyệt riêng của repo. OpenCode Go chưa kết nối."
    : "Chỉ đọc theo quy tắc dự án. OpenCode Go chưa kết nối.";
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
  const assignment = isWorker ? workerAssignments[id] : undefined;
  element("agent-room").textContent = isWorker
    ? assignment ? "Nhóm dùng chung · " + roomName(assignment.project) : "Nhóm dùng chung"
    : roomName(agent.room);
  element("agent-task-label").textContent = isWorker ? "PHÂN CÔNG CỤC BỘ" : "NHIỆM VỤ MÔ PHỎNG";
  element("task-title").textContent = assignment?.task ?? agent.task;
  element("task-detail").textContent = agent.detail;
  actions.hidden = isWorker;
  workerForm.hidden = !isWorker;
  if (isWorker) {
    workerProject.value = assignment?.project ?? "";
    workerTask.value = assignment?.task ?? "";
    workerClear.disabled = !assignment;
    workerFeedback.textContent = "";
    showWorkerPolicy();
  }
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
  const disconnected = row?.dataset.pool === "true";
  if (row) {
    row.dataset.state = disconnected ? "blocked" : state;
    row.querySelector<HTMLElement>(".agent-state")!.textContent = disconnected ? "Chưa kết nối" : stateNames[state];
  }
  if (id !== selectedAgent) return;
  const badge = element("agent-status");
  badge.textContent = disconnected ? "Chưa kết nối" : stateNames[state] + " · Mô phỏng";
  badge.dataset.state = disconnected ? "blocked" : state;
  for (const button of actions.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.state === state));
  }
}

function showRoster(): void {
  element("agent-count").textContent = String(agents.length).padStart(2, "0");
  for (const group of [{ id: "hub", name: "Điều phối", color: "#db9a39" }, ...rooms,
    { id: "pool", name: "DeepSeek dùng chung · tối đa " + deepSeekPool.maxActive, color: "#45988e" }]) {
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
      row.innerHTML = '<i class="portrait" aria-hidden="true"></i><span class="agent-copy"><strong></strong><small></small><span class="agent-state"></span></span><span class="agent-queued" hidden></span>';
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

type TaskAcknowledgment = {
  taskId: string;
  kind: "acknowledgment";
  verified: boolean;
  actor?: string;
  at?: string;
};
type TaskFeedEvent = {
  kind: "queued" | "handoff" | "session" | "acknowledgment" | "progress" | "result" | "deepseek-run";
  label: string;
  source: "Thủ công" | "CLI" | "Demo" | "OpenCode · DeepSeek Flash";
  at?: string;
  actor?: string;
  description: string;
};

function deepSeekDescription(task: LocalTask): string {
  const run = task.run;
  if (!run) return "Chưa chạy";
  if (run.status === "running") return "Đang chạy · chỉ đọc";
  const reasons = [run.timedOut ? "Hết thời gian" : "", run.cancelled ? "Đã hủy" : "",
    run.toolEvents ? "Sự kiện công cụ bị từ chối" : "",
    run.exitCode !== null && run.exitCode !== 0 ? "Mã thoát " + run.exitCode : "",
    run.stderrTail, run.error].filter(Boolean);
  return [run.ok ? "Hoàn tất" : "Thất bại: " + (reasons.join(" · ") || "Bridge không trả kết quả hợp lệ"),
    run.text, run.tokens ? `Token: vào ${run.tokens.input} · ra ${run.tokens.output} · suy luận ${run.tokens.reasoning}`
      : "Token: chưa có số liệu", `Thời gian: ${(run.elapsedMs / 1000).toFixed(1)} giây`,
    "Chi phí: " + (typeof run.cost === "number" ? run.cost : "không rõ")].join("\n");
}

function taskFeedEvents(task: LocalTask, acknowledgments: readonly TaskAcknowledgment[] = []): TaskFeedEvent[] {
  const events: TaskFeedEvent[] = [{
    kind: "queued", label: task.recipient === "deepseek" || task.handedOffAt ? "Đã lưu cục bộ" : "Đã lưu — chưa gửi AI",
    source: "Thủ công", at: task.createdAt, description: task.body,
  }];
  if (task.recipient !== "deepseek" && task.handedOffAt) events.push({
    kind: "handoff", label: "Đã bàn giao", source: "Thủ công", at: task.handedOffAt,
    description: "Người dùng xác nhận đã gửi trong CLI. Bàn giao không phải xác nhận nhận việc từ AI.",
  });
  if (task.recipient !== "deepseek" && task.sessionId) events.push({
    kind: "session", label: "Phiên CLI đã quan sát", source: "CLI", at: task.sessionObservedAt,
    description: "Session " + task.sessionId + " · Liên kết phiên không xác nhận AI đã nhận task.",
  });
  // No current producer supplies these. This presentation-only input is exercised by test fixtures;
  // never derive acknowledgment from saved updates, handoff, session or runner activity.
  for (const ack of acknowledgments) {
    if (task.recipient === "deepseek" || ack.kind !== "acknowledgment" || ack.verified !== true || ack.taskId !== task.id) continue;
    events.push({ kind: "acknowledgment", label: "Đã nhận", source: "CLI", at: ack.at,
      actor: ack.actor, description: "Xác nhận nhận việc đã được xác minh cho đúng task ID." });
  }
  for (const update of task.updates) {
    events.push({ kind: "progress", label: "Tiến độ · " + progressLabels[update.status],
      source: "Thủ công", at: update.at, description: "Trạng thái do người dùng ghi lại." });
    if (update.result) events.push({ kind: "result", label: "Kết quả / ghi chú",
      source: "Thủ công", at: update.at, description: update.result });
  }
  if (task.recipient === "deepseek" && task.run) events.push({
    kind: "deepseek-run", label: task.run.status === "running" ? "Đang chạy" : task.run.ok ? "Kết quả DeepSeek" : "DeepSeek thất bại",
    source: "OpenCode · DeepSeek Flash", at: task.run.finishedAt ?? task.createdAt,
    description: deepSeekDescription(task),
  });
  const timestamp = (at?: string) => at && Number.isFinite(Date.parse(at)) ? Date.parse(at) : 0;
  return events.sort((first, second) => timestamp(first.at) - timestamp(second.at));
}

function renderFeedEvent(event: TaskFeedEvent, recipientId?: string): HTMLElement {
  const entry = document.createElement("div");
  entry.className = "feed-entry";
  entry.dataset.kind = event.kind;
  entry.dataset.source = event.source;
  const avatar = document.createElement("span");
  avatar.className = "feed-avatar";
  avatar.setAttribute("aria-hidden", "true");
  const actor = agents.find((agent) => agent.id === event.actor);
  if (actor) {
    avatar.className += " portrait";
    avatar.dataset.tier = actor.tier;
    if (actor.room === "pool") avatar.dataset.workerAvatar = actor.avatar;
  } else avatar.textContent = "?";
  const content = document.createElement("div");
  content.className = "feed-copy";
  const identity = document.createElement("p");
  identity.className = "feed-identity";
  identity.textContent = (actor?.name ?? "Người gửi chưa rõ") + " → " +
    (recipientId === "deepseek" ? "DeepSeek · Flash" : agents.find((agent) => agent.id === recipientId)?.name ?? "Người nhận chưa rõ");
  const label = document.createElement("strong");
  label.textContent = event.label;
  const description = document.createElement("p");
  description.textContent = event.description;
  const meta = document.createElement("div");
  meta.className = "feed-meta";
  const badge = document.createElement("span");
  badge.className = "feed-source";
  badge.textContent = event.source;
  const time = document.createElement("time");
  const date = new Date(event.at ?? "");
  if (Number.isNaN(date.getTime())) time.textContent = "Giờ chưa rõ";
  else {
    time.dateTime = date.toISOString();
    time.textContent = clock.format(date);
    time.title = date.toLocaleString("vi-VN");
  }
  meta.append(badge, time);
  content.append(identity, label, description, meta);
  entry.append(avatar, content);
  return entry;
}

function renderTaskThread(task: LocalTask, events = taskFeedEvents(task)): HTMLElement {
  const thread = document.createElement("section");
  thread.className = "feed-thread";
  thread.dataset.taskId = task.id;
  thread.setAttribute("aria-label", "Task " + task.id);
  const heading = document.createElement("h3");
  heading.className = "feed-thread-heading";
  const link = document.createElement("a");
  link.href = "#task-" + encodeURIComponent(task.id);
  link.textContent = shortId(task.id);
  link.title = "Mở task " + task.id;
  link.addEventListener("click", (event) => { event.preventDefault(); openTask(task.id); });
  const room = document.createElement("span");
  room.textContent = projectRoom(task.room)?.name ?? "Phòng chưa rõ";
  heading.append(link, room);
  thread.appendChild(heading);
  for (const event of events) thread.appendChild(renderFeedEvent(event, task.recipient));
  return thread;
}

function showQueue(): void {
  const feed = element("feed");
  try {
    tasks = readQueue();
  } catch {
    feed.textContent = "Không thể mở dữ liệu cục bộ trong trình duyệt.";
    return;
  }
  const activeTasks = tasks.filter((task) => projectRoom(task.room));
  for (const status of Object.keys(progressLabels) as Progress[]) {
    element(status + "-count").textContent = String(activeTasks.filter((task) =>
      currentStatus(task) === status && (status !== "queued" || !task.handedOffAt)).length);
  }
  for (const row of list.querySelectorAll("button")) {
    const counter = row.querySelector<HTMLElement>(".agent-queued")!;
    const queued = activeTasks.filter((task) => task.recipient === row.dataset.agent && currentStatus(task) === "queued" && !task.handedOffAt).length;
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
  for (const task of tasks) feed.appendChild(renderTaskThread(task));
  if (!tasks.length) {
    const empty = document.createElement("p");
    empty.className = "feed-empty";
    empty.textContent = "Việc bạn giao sẽ xuất hiện ở đây.";
    feed.appendChild(empty);
  }
  heading("Hoạt động mô phỏng");
  for (const agent of agents.filter((item) => ["claude", "sol-game", "gemini"].includes(item.id))) {
    const demo = renderFeedEvent({ kind: "progress", label: stateNames[agent.state], source: "Demo",
      actor: agent.id, description: agent.task });
    demo.className += " feed-demo";
    const room = document.createElement("small");
    room.textContent = projectRoom(agent.room)?.name ?? "Điều phối";
    demo.appendChild(room);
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
  element<HTMLButtonElement>("confirm-handoff").hidden = Boolean(task.handedOffAt);
  element("handoff-state").textContent = task.recipient === "deepseek" ? "DeepSeek · chỉ đọc"
    : task.handedOffAt ? "Đã bàn giao · Ghi tay" : "Chưa gửi AI";
  element("deepseek-detail").hidden = task.recipient !== "deepseek";
  element("deepseek-result").textContent = deepSeekDescription(task);
  element("deepseek-cancel").hidden = task.recipient !== "deepseek" || task.run?.status !== "running";
  element("copy-contract").hidden = task.recipient === "deepseek";
  cliStatus.hidden = task.recipient === "deepseek";
  cliStatus.textContent = !projectRoom(task.room) ? "Task cũ được giữ nguyên. Đích CLI đã ngừng sử dụng."
    : client ? "UNKNOWN · Chưa kiểm tra phiên CLI." : "CLI chưa kết nối cho người nhận này.";
  progress.value = currentStatus(task);
  result.value = task.updates.at(-1)?.result ?? "";
  element("contract-text").hidden = true;
  element("session-actions").hidden = true;
  if (client) showBinding(task);
  else sessionBinding.textContent = task.sessionId ? "Phiên đã lưu · không kiểm tra lại cho task này." : "";
  element("detail-feedback").textContent = "";
  element("task-detail-card").hidden = false;
  element("agent-detail").hidden = true;
  setPanel("detail");
  runner.show(cliClient(task) === "codex" ? { id, project: task.room, prompt: taskContract(task) } : undefined);
}

function taskContract(task: LocalTask): string {
  return [
    "IZU OFFICE / TASK CONTRACT", "Task ID: " + task.id,
    "Dự án: " + roomName(task.room),
    "Người nhận: " + agentName(task.recipient), "Nguồn: bàn giao thủ công từ Izu Office",
    "Đọc hướng dẫn dự án và xác minh worktree, nhánh, HEAD trước khi làm.",
    "Chỉ phân tích cho đến khi chủ dự án duyệt phạm vi, quyền sửa và bước kiểm tra theo quy tắc repo.",
    "", "Yêu cầu", task.body,
    "", "Trả về kết quả, bằng chứng kiểm tra và phần còn vướng.",
  ].join("\n");
}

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

async function copyContract(task: LocalTask): Promise<void> {
  const contract = taskContract(task);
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
}

async function deepSeekRequest(operation: "run" | "cancel", payload: object): Promise<unknown> {
  const response = await fetch("/__izu/ds/" + operation, {
    method: "POST", headers: { "x-izu-cli": "1", "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Bridge HTTP " + response.status);
  return data;
}

async function runDeepSeek(task: LocalTask, files: string[]): Promise<void> {
  const runId = crypto.randomUUID();
  const refresh = () => { showQueue(); if (selectedTask === task.id) openTask(task.id); };
  const started = Date.now();
  try {
    await saveDeepSeekRun(task.id, { ...deepSeekResult({}), runId, status: "running" });
    refresh();
    let result;
    try {
      result = deepSeekResult(await deepSeekRequest("run", { project: task.room, prompt: task.body, files, runId }));
      if (result.timedOut || result.cancelled || result.toolEvents || result.exitCode !== 0 || !result.text.trim()) result.ok = false;
    } catch (error) {
      result = deepSeekResult({ error: error instanceof Error ? error.message : "Lỗi kết nối bridge", elapsedMs: Date.now() - started });
    }
    await saveDeepSeekRun(task.id, { ...result, runId, status: result.ok ? "succeeded" : "failed", finishedAt: new Date().toISOString() });
    element("task-feedback").dataset.state = result.ok ? "done" : "blocked";
    element("task-feedback").textContent = (result.ok ? "DeepSeek hoàn tất · " : "DeepSeek thất bại · ") + task.id.slice(0, 8);
    refresh();
  } catch {
    element("task-feedback").textContent = "Chưa lưu được trạng thái DeepSeek. Kiểm tra dữ liệu cục bộ.";
  }
}

async function cancelDeepSeek(task: LocalTask): Promise<void> {
  if (task.run?.status !== "running") return;
  const button = element<HTMLButtonElement>("deepseek-cancel");
  button.disabled = true;
  try {
    await deepSeekRequest("cancel", { runId: task.run.runId });
    if (selectedTask === task.id) element("deepseek-result").textContent = "Đã yêu cầu hủy · Đang chờ kết quả";
  } catch (error) {
    if (selectedTask === task.id) element("deepseek-result").textContent = "Chưa hủy được: " + (error instanceof Error ? error.message : "Lỗi bridge");
  } finally { button.disabled = false; }
}

function setupQueue(): void {
  for (const room of rooms) project.add(new Option(room.name, room.id));
  const updateSubmitLabel = () => {
    send.textContent = recipient.value === "deepseek" ? "Chạy DeepSeek"
      : recipient.value === "claude" ? "Lưu task · Mở CLI" : "Lưu task · Xem phê duyệt";
    element("deepseek-files-label").hidden = recipient.value !== "deepseek";
  };
  const setRecipients = () => {
    const wasSol = recipient.value.startsWith("sol-");
    const wasDeepSeek = recipient.value === "deepseek";
    const room = projectRoom(project.value);
    if (!room) return;
    recipient.replaceChildren(new Option("Claude Opus · Claude Code", "claude"),
      new Option("Codex Sol · Codex CLI", room.sol), new Option("DeepSeek · Flash · chỉ đọc", "deepseek"));
    if (wasSol) recipient.selectedIndex = 1;
    if (wasDeepSeek) recipient.value = "deepseek";
    updateSubmitLabel();
  };
  setRecipients();
  project.addEventListener("change", setRecipients);
  recipient.addEventListener("change", updateSubmitLabel);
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
    if (!body || !projectRoom(project.value)) return;
    const files = recipient.value === "deepseek" ? element<HTMLTextAreaElement>("deepseek-files").value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
    if (files.length > 5 || files.some((file) => /^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(file))) {
      element("task-feedback").textContent = "Chọn tối đa 5 đường dẫn tương đối trong dự án, mỗi dòng một tệp.";
      return;
    }
    let task: LocalTask;
    try {
      task = enqueue(project.value, recipient.value, body);
      lastSaved = task.id;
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
    if (task.recipient === "deepseek") {
      element("task-feedback").textContent = "Đã lưu · Đang chạy DeepSeek · " + shortId(task.id);
      void runDeepSeek(task, files);
    } else if (cliClient(task) === "codex") void runner.review();
    else void copyContract(task).then(() => {
      if (cliClient(task)) return openCli(task);
    });
  });
  openSaved.addEventListener("click", () => { if (lastSaved) openTask(lastSaved); });
  element("deepseek-cancel").addEventListener("click", () => {
    const task = tasks.find((item) => item.id === selectedTask);
    if (task) void cancelDeepSeek(task);
  });
  element("tab-feed").addEventListener("click", () => setPanel("feed"));
  element("tab-detail").addEventListener("click", () => setPanel("detail"));
  element("open-cli").addEventListener("click", () => {
    const task = tasks.find((item) => item.id === selectedTask);
    if (task) void copyContract(task).then(() => openCli(task));
  });
  element("check-cli").addEventListener("click", () => {
    const task = tasks.find((item) => item.id === selectedTask);
    if (task) void checkSessions(task);
  });
  element("bind-session").addEventListener("click", async () => {
    const task = tasks.find((item) => item.id === selectedTask);
    const id = sessionOptions.value;
    if (!task || !id) return;
    const button = element<HTMLButtonElement>("bind-session");
    button.disabled = true;
    try {
      const observation = await cliRequest(task, "status", id);
      if (observation.id !== id || observation.state === "UNKNOWN" || !observation.observedAt) throw new Error();
      const saved = await bindSession(task.id, id, observation.observedAt);
      showQueue();
      if (selectedTask === task.id) showBinding(saved, observation);
    } catch {
      if (selectedTask === task.id) cliStatus.textContent = "UNKNOWN · Phiên chưa được xác minh hoặc chưa lưu được.";
    } finally {
      button.disabled = false;
    }
  });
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
    if (task) await copyContract(task);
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
  const interrupted = await recoverInterruptedRuns();
  if (interrupted > 0) {
    element("task-feedback").dataset.state = "blocked";
    element("task-feedback").textContent = `Đã đánh dấu ${interrupted} lượt DeepSeek bị gián đoạn do tải lại trang.`;
  }
  setupQueue();
  workerProject.add(new Option("Chọn dự án", ""));
  for (const room of rooms) workerProject.add(new Option(room.name, room.id));
  workerProject.addEventListener("change", showWorkerPolicy);
  async function saveWorker(clear = false): Promise<void> {
    const id = selectedAgent;
    try {
      await setAssignment(id, clear ? null : { project: workerProject.value, task: workerTask.value.trim() });
      refreshAssignments();
      if (selectedAgent === id) {
        selectAgent(id);
        workerFeedback.textContent = clear ? "Đã bỏ phân công." : "Đã lưu cục bộ · Chưa gửi OpenCode Go.";
      }
    } catch (error) {
      if (selectedAgent === id) workerFeedback.textContent = error instanceof Error ? error.message : "Chưa lưu được.";
    }
  }
  workerForm.addEventListener("submit", (event) => { event.preventDefault(); void saveWorker(); });
  workerClear.addEventListener("click", () => void saveWorker(true));
  window.addEventListener("storage", refreshAssignments);
  showRoster();
  refreshAssignments();
  showQueue();
  selectAgent("claude", false);
  await scene.init(element("office-canvas"));
  scene.selectAgent(selectedAgent);
  const motion = element<HTMLButtonElement>("reduce-motion");
  const setMotion = (reduced: boolean) => {
    motion.setAttribute("aria-pressed", String(reduced));
    motion.textContent = reduced ? "▶" : "Ⅱ";
    motion.title = reduced ? "Bật lại chuyển động demo" : "Giảm chuyển động demo";
    scene.setReducedMotion(reduced);
  };
  setMotion(matchMedia("(prefers-reduced-motion: reduce)").matches);
  motion.addEventListener("click", () => setMotion(motion.getAttribute("aria-pressed") !== "true"));
  if (new URLSearchParams(location.search).has("phase4a-smoke")) {
    element("agent-detail").hidden = true;
    setPanel("detail");
    void runner.prepareSmoke();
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
