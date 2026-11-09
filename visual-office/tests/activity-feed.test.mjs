import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { agents, rooms } from "../src/demo.ts";
import { currentStatus, progressLabels, readQueue } from "../src/task-queue.ts";

// Test-only fixtures and DOM: never access a browser profile or real task storage.
const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
class TestElement {
  children = [];
  dataset = {};
  attributes = {};
  listeners = {};
  content = "";
  constructor(tagName) { this.tagName = tagName; }
  set textContent(value) { this.content = value; this.children = []; }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(""); }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); }
  replaceChildren(...children) { this.content = ""; this.children = children; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  querySelectorAll() { return []; }
}
const projectRoom = (id) => rooms.find((room) => room.id === id);
const elements = new Map();
const opened = [];
let providerRequests = 0;
const context = vm.createContext({
  document: { createElement: (tag) => new TestElement(tag) }, agents, projectRoom,
  agentName: (id) => agents.find((agent) => agent.id === id)?.name ?? id,
  shortId: (id) => "IZU-" + id.slice(0, 8).toUpperCase(),
  clock: new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" }),
  progressLabels, currentStatus, readQueue, tasks: [], list: new TestElement("div"),
  element: (id) => {
    if (!elements.has(id)) elements.set(id, new TestElement("div"));
    return elements.get(id);
  },
  openTask: (id) => opened.push(id), stateNames: { working: "Đang làm", reviewing: "Review" },
  fetch: () => { providerRequests++; throw new Error("Feed must not request any backend or provider"); },
});
const start = source.indexOf("type TaskAcknowledgment =");
assert.ok(start >= 0, "presentation boundary exists in main.ts");
vm.runInContext(stripTypeScriptTypes(source.slice(start, source.indexOf("function openTask", start))), context);
const fixture = (overrides = {}) => ({
  id: "test-only-task-a", room: "hoc", recipient: "sol-web", body: "TEST ONLY · review the local UI",
  createdAt: "2026-11-09T01:00:00Z", updates: [], ...overrides,
});
const flatten = (element) => [element, ...element.children.flatMap(flatten)];
const rows = (task, acks = []) => context.taskFeedEvents(task, acks);
const render = (task, acks = []) => context.renderTaskThread(task, rows(task, acks));

test("queued task renders one thread, task link and neutral sender with no receipt", () => {
  const task = fixture();
  const thread = render(task);
  assert.equal(thread.dataset.taskId, task.id);
  assert.match(thread.textContent, /Đã lưu — chưa gửi AI/);
  assert.match(thread.textContent, /Người gửi chưa rõ → Codex Sol/);
  assert.match(thread.textContent, /Hốc List/);
  assert.match(thread.textContent, /Thủ công/);
  assert.doesNotMatch(thread.textContent, /Đã nhận/);
  const link = flatten(thread).find((node) => node.tagName === "a");
  link.listeners.click({ preventDefault() {} });
  assert.equal(opened.at(-1), task.id);
  assert.ok(flatten(thread).some((node) => node.tagName === "time" && node.dateTime === new Date(task.createdAt).toISOString()));
});

test("unconfirmed handoff, session and manual progress/result never imply receipt", () => {
  const task = fixture({
    sessionId: "TEST-ONLY-SESSION", sessionObservedAt: "2026-11-09T01:03:00Z",
    updates: [{ at: "2026-11-09T01:04:00Z", status: "working", result: "TEST ONLY · progress note" }],
  });
  assert.doesNotMatch(render(task).textContent, /Đã nhận|Đã bàn giao/);
  const handed = { ...task, handedOffAt: "2026-11-09T01:02:00Z" };
  assert.deepEqual(Array.from(rows(handed), (event) => event.kind), ["queued", "handoff", "session", "progress", "result"]);
  const text = render(handed).textContent;
  for (const label of ["Đã bàn giao", "Phiên CLI đã quan sát", "Tiến độ · Đang làm", "Kết quả / ghi chú", "CLI", "Thủ công"]) {
    assert.ok(text.includes(label), label);
  }
  assert.doesNotMatch(text, /Đã nhận/);
});

test("only an explicitly verified acknowledgment of exactly this task renders received", () => {
  const task = fixture();
  const ack = { taskId: task.id, kind: "acknowledgment", verified: true, actor: "sol-web", at: "2026-11-09T01:05:00Z" };
  assert.match(render(task, [ack]).textContent, /Đã nhận/);
  for (const invalid of [
    { ...ack, taskId: "test-only-DIFFERENT-task" }, { ...ack, verified: false },
    { ...ack, kind: "session" }, { ...ack, verified: "true" },
  ]) assert.doesNotMatch(render(task, [invalid]).textContent, /Đã nhận/);
  // No production evidence argument: even extra fields on a saved task are ignored.
  assert.doesNotMatch(render({ ...task, acknowledgment: ack }).textContent, /Đã nhận/);
});

test("legacy metadata stays neutral and task text is rendered as text", () => {
  const task = fixture({ room: "retired-room", recipient: "", createdAt: "", body: "<script>TEST ONLY</script>" });
  const thread = render(task);
  for (const label of ["Người gửi chưa rõ", "Người nhận chưa rõ", "Phòng chưa rõ", "Giờ chưa rõ"]) {
    assert.ok(thread.textContent.includes(label), label);
  }
  assert.ok(thread.textContent.includes(task.body));
  assert.equal(flatten(thread).some((node) => node.tagName === "script"), false);
});

test("opening and reloading the local feed preserves storage bytes and groups by task", () => {
  const task = fixture();
  const other = fixture({ id: "test-only-task-b", handedOffAt: "2026-11-09T01:02:00Z" });
  const stored = new Map([task, other].map((entry) => ["izu-office:queue:v1:" + entry.id, JSON.stringify(entry)]));
  const before = [...stored];
  let writes = 0;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    get length() { return stored.size; }, key: (index) => [...stored.keys()][index],
    getItem: (key) => stored.get(key) ?? null, setItem() { writes++; throw new Error("Read-only test fixture"); },
  } });
  try {
    context.showQueue();
    const feed = elements.get("feed");
    const first = feed.textContent;
    context.showQueue(); // Same localStorage after a fresh read, as on reload.
    assert.equal(feed.textContent, first);
    assert.deepEqual(feed.children.filter((child) => child.className === "feed-thread").map((child) => child.dataset.taskId).sort(), [task.id, other.id]);
    assert.match(first, /Demo/);
    assert.equal(writes, 0);
    assert.equal(providerRequests, 0);
    assert.deepEqual([...stored], before);
  } finally { delete globalThis.localStorage; }
});

test("composer keeps Enter, Shift+Enter, IME and submission review boundaries", () => {
  const nodes = Object.fromEntries(["project", "recipient", "draft", "send", "composer", "openSaved", "progress"]
    .map((id) => [id, new TestElement(id)]));
  nodes.project.value = "hoc";
  nodes.project.add = nodes.progress.add = () => {};
  nodes.recipient.value = "sol-web";
  const saved = [], reviews = [], openedCli = [];
  nodes.composer.requestSubmit = () => nodes.composer.listeners.submit({ preventDefault() {} });
  const queueContext = vm.createContext({
    ...nodes, rooms, projectRoom, progressLabels, tasks: [], selectedTask: undefined,
    element: context.element, window: { addEventListener() {} },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    enqueue: (room, recipient, body) => {
      const task = fixture({ room, recipient, body }); saved.push(task); return task;
    },
    shortId: context.shortId, showQueue() {}, openTask() {},
    cliClient: (task) => task.recipient === "claude" ? "claude" : "codex",
    runner: { review() { reviews.push("review only"); } },
    copyContract: async () => {}, openCli: async () => { openedCli.push("open"); },
  });
  const begin = source.indexOf("function setupQueue()");
  vm.runInContext(stripTypeScriptTypes(source.slice(begin, source.indexOf("function focus(", begin))), queueContext);
  queueContext.setupQueue();
  assert.equal(nodes.send.textContent, "Lưu task · Xem phê duyệt");
  nodes.draft.value = "   ";
  nodes.draft.listeners.input();
  assert.equal(nodes.send.disabled, true);
  nodes.draft.value = "TEST ONLY · keep approval gate";
  nodes.draft.listeners.input();
  assert.equal(nodes.send.disabled, false);
  for (const extra of [{ shiftKey: true }, { isComposing: true }]) {
    nodes.draft.listeners.keydown({ key: "Enter", preventDefault() { assert.fail("Must preserve newline/IME"); }, ...extra });
    assert.equal(saved.length, 0);
  }
  let prevented = false;
  nodes.draft.listeners.keydown({ key: "Enter", preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].body, "TEST ONLY · keep approval gate");
  assert.deepEqual(reviews, ["review only"]);
  assert.deepEqual(openedCli, []);
  assert.equal(nodes.draft.value, "");
  assert.equal(nodes.send.disabled, true);
  nodes.recipient.value = "claude";
  nodes.recipient.listeners.change();
  assert.equal(nodes.send.textContent, "Lưu task · Mở CLI");
});
