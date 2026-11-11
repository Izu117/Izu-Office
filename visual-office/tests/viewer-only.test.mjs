import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const html = read("index.html");

test("the page has no composer, CLI launcher, task queue or DeepSeek run controls", () => {
  for (const gone of ["task-composer", "task-draft", "task-save", "open-cli", "check-cli", "bind-session", "confirm-handoff",
    "deepseek-cancel", "deepseek-files", "worker-form", "task-detail-card", "legacy-notes", "queued-count"]) {
    assert.doesNotMatch(html, new RegExp('id="' + gone + '"'), gone + " must stay removed");
  }
  const main = read("src/main.ts");
  assert.doesNotMatch(main, /task-queue|worker-pool|__izu\/(cli|ds)|localStorage|enqueue|recoverInterruptedRuns/);
});

test("every element id the page scripts look up exists in index.html", () => {
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
  const lookups = [];
  for (const match of read("src/main.ts").matchAll(/(?:element(?:<[^>(]*>)?|getElementById)\("([^"]+)"\)/g)) lookups.push(match[1]);
  for (const match of read("src/runner-ui.ts").matchAll(/getElementById\("([^"]+)"\)/g)) lookups.push(match[1]);
  for (const match of read("src/runner-ui.ts").matchAll(/node(?:<[^>(]*>)?\("([^"]+)"\)/g)) lookups.push("runner-" + match[1]);
  assert.ok(lookups.length > 20);
  for (const id of lookups) assert.ok(ids.has(id), "index.html is missing #" + id);
});

test("the runner (spec 001) keeps its markup and its feed anchor", () => {
  for (const id of ["feed-panel", "detail-panel", "runner-card", "runner-review", "runner-approve", "runner-reject", "runner-stop"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
});
