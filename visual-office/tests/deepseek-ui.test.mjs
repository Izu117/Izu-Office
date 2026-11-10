import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { deepSeekResult, enqueue, readQueue, recoverInterruptedRuns, saveDeepSeekRun, progressLabels } from "../src/task-queue.ts";

const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
class Node {
  children = []; dataset = {}; listeners = {}; value = ""; content = "";
  constructor(tag) { this.tag = tag; }
  set textContent(value) { this.content = value; this.children = []; }
  get textContent() { return this.content + this.children.map((child) => child.textContent).join(""); }
  set innerHTML(_) { assert.fail("Untrusted result must use textContent"); }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.append(node); }
  setAttribute() {}
  addEventListener(event, callback) { this.listeners[event] = callback; }
}
function harness(fetch) {
  const items = new Map(), elements = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    get length() { return items.size; }, key: (index) => [...items.keys()][index],
    getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value),
  } });
  const element = (id) => { if (!elements.has(id)) elements.set(id, new Node(id)); return elements.get(id); };
  const context = vm.createContext({ fetch, crypto, Error, deepSeekResult, saveDeepSeekRun, progressLabels,
    document: { createElement: (tag) => new Node(tag) }, agents: [], element,
    clock: new Intl.DateTimeFormat("vi-VN"), selectedTask: undefined, showQueue() {}, openTask() {},
  });
  const evaluate = (start, end) => vm.runInContext(stripTypeScriptTypes(source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)))), context);
  evaluate("type TaskAcknowledgment =", "function renderTaskThread");
  evaluate("async function deepSeekRequest", "function setupQueue()");
  return { context, items, element, close() { if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage); else delete globalThis.localStorage; } };
}
const success = { ok: true, exitCode: 0, elapsedMs: 1250, text: '<img src=x onerror="attack()"> Câu trả lời',
  tokens: { input: 12, output: 34, reasoning: 5 }, cost: null, toolEvents: 0, stderrTail: "", timedOut: false, cancelled: false };
const response = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data });

test("startup recovery marks every stored running run as interrupted with evidence path and finish time", async () => {
  const h = harness(() => assert.fail("Recovery must not fetch"));
  try {
    const ids = [];
    for (let index = 0; index < 2; index++) {
      const task = enqueue("hoc", "deepseek", "Synthetic interrupted run");
      ids.push(task.id);
      await saveDeepSeekRun(task.id, { ...deepSeekResult({}), runId: crypto.randomUUID(), status: "running" });
    }
    const before = readQueue();
    const startedAt = Date.now();
    assert.equal(await recoverInterruptedRuns(), 2);
    for (const id of ids) {
      const original = before.find((task) => task.id === id);
      const saved = readQueue().find((task) => task.id === id);
      assert.equal(saved.run.status, "failed");
      assert.equal(saved.run.ok, false);
      assert.ok(Date.parse(saved.run.finishedAt) >= startedAt);
      assert.ok(Date.parse(saved.run.finishedAt) <= Date.now());
      assert.equal(saved.run.error, "Trang đã tải lại khi đang chạy. Kết quả (nếu có) nằm trong runs/deepseek-runs/" + original.run.runId);
      assert.deepEqual(saved, { ...original, run: { ...original.run, status: "failed", ok: false,
        finishedAt: saved.run.finishedAt, error: saved.run.error } });
    }
  } finally { h.close(); }
});

test("startup recovery leaves succeeded, failed and tasks without runs unchanged in storage", async () => {
  const h = harness(() => assert.fail("Recovery must not fetch"));
  try {
    enqueue("hoc", "claude", "Synthetic task without run");
    for (const status of ["succeeded", "failed"]) {
      const task = enqueue("hoc", "deepseek", "Synthetic finished run");
      await saveDeepSeekRun(task.id, { ...success, ok: status === "succeeded", status,
        runId: crypto.randomUUID(), finishedAt: new Date().toISOString() });
    }
    const before = [...h.items];
    assert.equal(await recoverInterruptedRuns(), 0);
    assert.deepEqual([...h.items], before);
  } finally { h.close(); }
});

test("startup recovery is idempotent", async () => {
  const h = harness(() => assert.fail("Recovery must not fetch"));
  try {
    const task = enqueue("hoc", "deepseek", "Synthetic interrupted run");
    await saveDeepSeekRun(task.id, { ...deepSeekResult({}), runId: crypto.randomUUID(), status: "running" });
    assert.equal(await recoverInterruptedRuns(), 1);
    const before = [...h.items];
    assert.equal(await recoverInterruptedRuns(), 0);
    assert.deepEqual([...h.items], before);
  } finally { h.close(); }
});

test("startup recovery tolerates malformed runs without rewriting them", async () => {
  const h = harness(() => assert.fail("Recovery must not fetch"));
  try {
    const task = enqueue("hoc", "deepseek", "Synthetic malformed run");
    for (const [index, run] of [null, [], "bad", { status: "running" }, { runId: "bad", status: "running" }].entries()) {
      const id = "malformed-recovery-" + index;
      h.items.set("izu-office:queue:v1:" + id, JSON.stringify({ ...task, id, run }));
    }
    const before = [...h.items];
    assert.equal(await recoverInterruptedRuns(), 0);
    assert.deepEqual([...h.items], before);
  } finally { h.close(); }
});

test("mocked DeepSeek success saves capped result and renders inert text, usage and elapsed without handoff or acknowledgment", async () => {
  const calls = [];
  const h = harness(async (url, options) => { calls.push([url, options]); return response(success); });
  try {
    const task = enqueue("hoc", "deepseek", "Synthetic prompt");
    await h.context.runDeepSeek(task, ["README.md"]);
    const saved = readQueue()[0];
    assert.equal(saved.run.status, "succeeded");
    assert.ok(saved.run.finishedAt);
    assert.deepEqual(saved.updates, []);
    assert.equal(saved.handedOffAt, undefined);
    const [url, options] = calls[0], payload = JSON.parse(options.body);
    assert.equal(url, "/__izu/ds/run"); assert.equal(options.method, "POST");
    assert.equal(options.headers["x-izu-cli"], "1");
    assert.deepEqual(payload, { project: "hoc", prompt: task.body, files: ["README.md"], runId: saved.run.runId });
    const events = h.context.taskFeedEvents({ ...saved, handedOffAt: task.createdAt }, [{ kind: "acknowledgment", taskId: task.id, verified: true }]);
    assert.equal(events.some((event) => ["handoff", "acknowledgment"].includes(event.kind)), false);
    const event = events.find((event) => event.kind === "deepseek-run");
    assert.equal(event.source, "OpenCode · DeepSeek Flash");
    const node = h.context.renderFeedEvent(event, "deepseek");
    assert.ok(node.textContent.includes(success.text));
    assert.match(node.textContent, /vào 12 · ra 34 · suy luận 5/);
    assert.match(node.textContent, /1\.3 giây/); assert.match(node.textContent, /Chi phí: không rõ/);
    assert.doesNotMatch(node.textContent, /Đã nhận|Đã bàn giao/);
    const flatten = (node) => [node, ...node.children.flatMap(flatten)];
    assert.equal(flatten(node).some((node) => node.tag === "img"), false);
    await saveDeepSeekRun(task.id, { ...saved.run, text: "漢🙂".repeat(20000) });
    assert.ok(Buffer.byteLength(readQueue()[0].run.text) <= 32768);
  } finally { h.close(); }
});

test("DeepSeek failures, network and HTTP errors expose reasons with no success or received label; no retries", async () => {
  for (const [data, reason] of [
    [{ ...success, ok: false, timedOut: true }, /Hết thời gian/],
    [{ ...success, ok: false, cancelled: true }, /Đã hủy/],
    [{ ...success, ok: false, toolEvents: 1 }, /công cụ bị từ chối/],
    [{ ...success, ok: false, exitCode: 2, stderrTail: "synthetic stderr" }, /Mã thoát 2.*synthetic stderr/],
    [{ ...success, ok: false, error: "synthetic bridge error", tokens: null, cost: "unknown" }, /synthetic bridge error/],
    [null, /synthetic offline/], ["http", /synthetic HTTP error/],
  ]) {
    let calls = 0;
    const h = harness(async () => { calls++; if (!data) throw new Error("synthetic offline"); return data === "http" ? response({ error: "synthetic HTTP error" }, false) : response(data); });
    try {
      const task = enqueue("hoc", "deepseek", "Synthetic failure");
      await h.context.runDeepSeek(task, []);
      const saved = readQueue()[0];
      assert.equal(saved.run.status, "failed"); assert.equal(calls, 1);
      const event = h.context.taskFeedEvents(saved).find((event) => event.kind === "deepseek-run");
      const text = h.context.renderFeedEvent(event, "deepseek").textContent;
      assert.match(text, reason); assert.doesNotMatch(text, /Hoàn tất|Kết quả DeepSeek|Đã nhận|Đã bàn giao/);
      if (!data || data.tokens === null) assert.match(text, /chưa có số liệu/);
    } finally { h.close(); }
  }
});

test("pending run is stored and cancel posts the identical runId", async () => {
  let finish, started;
  const ready = new Promise((resolve) => { started = resolve; });
  const calls = [];
  const h = harness(async (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    if (url.endsWith("/run")) { started(); return new Promise((resolve) => { finish = resolve; }); }
    return response({ ok: true });
  });
  try {
    const task = enqueue("lora", "deepseek", "Synthetic cancel");
    const pending = h.context.runDeepSeek(task, []);
    await ready;
    const running = readQueue()[0]; assert.equal(running.run.status, "running");
    assert.match(h.context.taskFeedEvents(running).find((event) => event.kind === "deepseek-run").label, /Đang chạy/);
    await h.context.cancelDeepSeek(running);
    assert.equal(calls[1][0], "/__izu/ds/cancel"); assert.equal(calls[1][1].runId, calls[0][1].runId);
    finish(response({ ...success, ok: false, cancelled: true })); await pending;
    assert.equal(readQueue()[0].run.status, "failed");
  } finally { h.close(); }
});

test("old tasks and malformed optional run metadata all load without rewriting storage", () => {
  const h = harness(() => assert.fail("No fetch on storage read"));
  try {
    const old = enqueue("hoc", "claude", "Synthetic old task");
    for (const [index, run] of [null, [], "bad", { status: "running" }, { runId: "bad", tokens: {} }].entries()) {
      const id = "malformed-" + index;
      h.items.set("izu-office:queue:v1:" + id, JSON.stringify({ ...old, id, run }));
    }
    const before = [...h.items]; const tasks = readQueue();
    assert.equal(tasks.length, 6); assert.ok(tasks.every((task) => task.run === undefined));
    assert.deepEqual([...h.items], before);
  } finally { h.close(); }
});

test("composer selects DeepSeek, validates attachments, enqueues and runs without CLI or handoff", async () => {
  const calls = [];
  const h = harness(async (url, options) => { calls.push([url, JSON.parse(options.body)]); return response(success); });
  try {
    const nodes = Object.fromEntries(["project", "recipient", "draft", "send", "composer", "openSaved", "progress"]
      .map((id) => [id, new Node(id)]));
    nodes.project.value = "hoc"; nodes.recipient.value = "deepseek";
    nodes.project.add = nodes.progress.add = () => {};
    nodes.recipient.replaceChildren = (...options) => { nodes.recipient.options = options; };
    Object.assign(h.context, nodes, { rooms: [{ id: "hoc", name: "Hốc List", sol: "sol-web" }],
      projectRoom: (id) => id === "hoc", enqueue, tasks: [], window: { addEventListener() {} },
      shortId: (id) => id, Option: class { constructor(text, value) { this.text = text; this.value = value; } },
      cliClient() { assert.fail("DeepSeek must bypass CLI"); },
      copyContract() { assert.fail("DeepSeek must bypass manual handoff"); },
    });
    const begin = source.indexOf("function setupQueue()");
    vm.runInContext(stripTypeScriptTypes(source.slice(begin, source.indexOf("function focus(", begin))), h.context);
    h.context.setupQueue();
    assert.equal(nodes.send.textContent, "Chạy DeepSeek");
    assert.equal(h.element("deepseek-files-label").hidden, false);
    assert.ok(nodes.recipient.options.some((option) => option.value === "deepseek" && option.text.includes("chỉ đọc")));
    nodes.draft.value = "Synthetic composer";
    h.element("deepseek-files").value = "a\nb\nc\nd\ne\nf";
    nodes.composer.listeners.submit({ preventDefault() {} }); assert.equal(readQueue().length, 0);
    h.element("deepseek-files").value = "../escape";
    nodes.composer.listeners.submit({ preventDefault() {} }); assert.equal(readQueue().length, 0);
    h.element("deepseek-files").value = "README.md";
    nodes.composer.listeners.submit({ preventDefault() {} });
    for (let index = 0; index < 20 && readQueue()[0]?.run?.status !== "succeeded"; index++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(readQueue()[0].run.status, "succeeded");
    assert.equal(calls.length, 1); assert.deepEqual(calls[0][1].files, ["README.md"]);
    assert.equal(readQueue()[0].handedOffAt, undefined);
  } finally { h.close(); }
});
