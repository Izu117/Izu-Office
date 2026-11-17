import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { stripTypeScriptTypes } from "node:module";
import { officeSnapshot, projectIds } from "../src/office-snapshot.ts";

const makePayload = () => ({
  observedAt: "2026-11-17T06:30:00Z",
  projects: Object.fromEntries(projectIds.map((id) => [id, { claude: { active: false }, agents: [], delegations: [] }])),
});

test("the office projects genuine per-project signals into distinct states", () => {
  const payload = makePayload();
  payload.projects.lora.claude.active = true;
  payload.projects.hoc.agents = [{ state: "stopped" }, { state: "running" }];
  payload.projects.auto.delegations = [{ state: "ended" }, { state: "running" }];
  const detail = officeSnapshot(payload, 0);
  assert.equal(detail.at, Date.parse(payload.observedAt));
  assert.deepEqual(detail.desks.lora, { state: "recent", recent: true, workers: 0, delegations: 0 });
  assert.deepEqual(detail.desks.hoc, { state: "running", recent: false, workers: 1, delegations: 0 });
  assert.deepEqual(detail.desks.auto, { state: "running", recent: false, workers: 0, delegations: 1 });
  assert.equal(detail.desks.izu.state, "quiet");
});

test("missing projects and malformed signals produce no snapshot", () => {
  const payload = makePayload();
  delete payload.projects.izu;
  assert.equal(officeSnapshot(payload, 0), null);
  const malformed = makePayload();
  malformed.projects.lora.agents = [null];
  assert.equal(officeSnapshot(malformed, 0), null);
  assert.equal(officeSnapshot({ projects: null }, 0), null);
});

test("the older watch shape marks missing worker counts unknown", () => {
  const payload = makePayload();
  delete payload.projects.lora.agents;
  payload.observedAt = "invalid";
  const detail = officeSnapshot(payload, 123);
  assert.equal(detail.at, 123);
  assert.equal(detail.desks.lora.workers, null);
});

// Run the real entry.ts for a URL search string. Dynamic imports are replaced by a recorder.
function route(search) {
  const source = stripTypeScriptTypes(readFileSync(new URL("../src/entry.ts", import.meta.url), "utf8"), { mode: "strip" })
    .replace(/void import\("\.\/(office-2d|main)"\)/g, 'load("$1")');
  let loaded;
  new Function("location", "load", source)({ search }, (name) => { loaded = name; });
  return loaded;
}

test("the normal HTML loads the entry that routes / to the 2D office", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /src="\/src\/entry\.ts"/);
  for (const search of ["", "?scene=2d", "?scene=unknown", "?scene="]) assert.equal(route(search), "office-2d", search);
});

test("?scene=v2 and ?scene=v1 open the chibi scenes", () => {
  assert.equal(route("?scene=v2"), "main");
  assert.equal(route("?scene=v1"), "main");
});

test("both runner flags keep precedence over every scene flag", () => {
  for (const search of ["?phase4a-runner", "?phase4a-smoke", "?scene=2d&phase4a-runner", "?scene=2d&phase4a-smoke", "?phase4a-runner&scene=v1", "?phase4a-smoke&scene=v2"]) {
    assert.equal(route(search), "main", search);
  }
});

test("the 2D page links back to the chibi scene by its explicit flag", () => {
  const page = readFileSync(new URL("../src/office-2d.ts", import.meta.url), "utf8");
  assert.match(page, /class="office-back" href="\?scene=v2"/);
});
