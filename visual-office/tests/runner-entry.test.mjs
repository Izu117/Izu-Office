import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

// Executes the real runner-ui.ts against a minimal fake DOM: the runner must be reachable without any task UI.
function load() {
  const nodes = new Map();
  const make = (id) => ({
    id, hidden: true, disabled: false, value: "60", valueAsNumber: 60, textContent: "", children: [],
    addEventListener() {}, prepend(child) { this.children.unshift(child); }, setAttribute() {}, append() {},
  });
  const document = {
    getElementById: (id) => { if (!nodes.has(id)) nodes.set(id, make(id)); return nodes.get(id); },
    createElement: () => make("created"),
  };
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ state: "DRAFT" }) };
  };
  const source = stripTypeScriptTypes(readFileSync(new URL("../src/runner-ui.ts", import.meta.url), "utf8"), { mode: "strip" })
    .replace("export function setupRunner", "function setupRunner");
  const context = vm.createContext({ document, fetch, crypto, setTimeout, clearTimeout, Date });
  const { setupRunner } = vm.runInContext(source + "\n({ setupRunner })", context);
  return { setupRunner, nodes, calls };
}

test("the runner card opens from prepareFixture with no composer or task in the page", async () => {
  const { setupRunner, nodes, calls } = load();
  const runner = setupRunner();
  assert.equal(nodes.get("runner-card").hidden, true);
  runner.prepareFixture();
  assert.equal(nodes.get("runner-card").hidden, false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const status = calls.find((call) => call.url === "/__izu/runner/status");
  assert.ok(status, "the card polls the runner backend");
  assert.match(status.body.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(runner.show, undefined);
});

test("selecting a character restores the detail card hidden by the runner screens", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const select = main.slice(main.indexOf("function selectAgent"), main.indexOf("function updateState"));
  assert.match(select, /if \(showDetails\) \{\s*element\("agent-detail"\)\.hidden = false;\s*setPanel\("detail"\);/);
  assert.match(main, /flags\.has\("phase4a-runner"\)/);
});
