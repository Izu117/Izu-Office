import assert from "node:assert/strict";
import { test } from "node:test";
import { cliBridge } from "../cli-bridge.mjs";
import { confirmHandoff, currentStatus, enqueue, readQueue, updateTask } from "../src/task-queue.ts";

test("a handoff preserves older tasks and records no inferred result", async () => {
  const items = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() { return items.size; },
      key: (index) => [...items.keys()][index],
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, value),
    },
  });
  const task = enqueue("hoc", "sol-web", "Text only: `$(do-not-run)`");
  assert.equal(readQueue()[0].handedOffAt, undefined);
  const saved = await confirmHandoff(task.id);
  assert.ok(saved.handedOffAt);
  assert.equal((await confirmHandoff(task.id)).handedOffAt, saved.handedOffAt);
  assert.equal(currentStatus(saved), "queued");
  assert.deepEqual(saved.updates, []);
  const updated = await updateTask(task.id, "done", "Manual test evidence");
  assert.equal(updated.handedOffAt, saved.handedOffAt);
  assert.equal(readQueue()[0].body, task.body);
});

test("the bridge denies cross-origin, unknown clients, arbitrary paths and Himoe launches", async () => {
  let handler;
  cliBridge().configureServer({ middlewares: { use: (_, callback) => { handler = callback; } } });
  const origin = "http://127.0.0.1:4173";
  const headers = { host: "127.0.0.1:4173", origin, "x-izu-cli": "1" };
  async function call(url, overrides = {}) {
    let code, body;
    await handler({ url, method: "POST", headers, socket: { remoteAddress: "127.0.0.1" }, ...overrides }, {
      writeHead: (status) => { code = status; },
      end: (data) => { body = JSON.parse(data); },
    });
    return { code, body };
  }
  assert.equal((await call("/open?project=hoc&client=codex", { headers: { ...headers, origin: "http://other" } })).code, 403);
  assert.equal((await call("/open?project=hoc&client=codex", { method: "GET" })).code, 403);
  assert.equal((await call("/open?project=hoc&client=codex", { socket: { remoteAddress: "192.0.2.1" } })).code, 403);
  assert.equal((await call("/open?project=hoc&client=powershell")).code, 400);
  assert.equal((await call("/open?project=C%3A%5CWindows&client=codex")).code, 409);
  assert.equal((await call("/open?project=trainer&client=claude")).code, 409);
  assert.deepEqual(await call("/status?project=trainer&client=claude"), { code: 200, body: { state: "UNKNOWN" } });
});
