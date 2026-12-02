import assert from "node:assert/strict";
import test from "node:test";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { rooms, watchKeys } from "../src/office-rooms.ts";

// The dedicated 2D view is retired; these cases keep the snapshot projection it shared with the work board.
const makePayload = () => ({
  observedAt: "2026-11-17T06:30:00Z",
  projects: Object.fromEntries(watchKeys.map((id) => [id, { claude: { active: false }, agents: [], delegations: [] }])),
});

test("the office projects genuine per-project signals into distinct states", () => {
  const payload = makePayload();
  payload.projects.cotk.claude.active = true;
  payload.projects.hoc.agents = [{ state: "stopped" }, { state: "running" }];
  payload.projects.auto.delegations = [{ state: "ended" }, { state: "running" }];
  const detail = officeSnapshot(payload, 0);
  assert.equal(detail.at, Date.parse(payload.observedAt));
  assert.deepEqual(detail.desks.cotk, { state: "recent", recent: true, workers: 0, delegations: 0 });
  assert.deepEqual(detail.desks.hoc, { state: "running", recent: false, workers: 1, delegations: 0 });
  assert.deepEqual(detail.desks.auto, { state: "running", recent: false, workers: 0, delegations: 1 });
  assert.deepEqual(Object.keys(detail.desks), ["hoc", "cotk", "davinci", "auto", "ocr", "izu"]);
});

test("Izu Office is its own project desk, and the empty room has no watch key", () => {
  const payload = makePayload();
  payload.projects.izu = { claude: { active: true }, agents: [{ state: "running" }], delegations: [{ state: "running" }] };
  const detail = officeSnapshot(payload, 0);
  assert.deepEqual(detail.desks.izu, { state: "running", recent: true, workers: 1, delegations: 1 });
  assert.deepEqual(detail.desks.cotk, { state: "quiet", recent: false, workers: 0, delegations: 0 }, "izu activity stays on the izu desk");
  const empty = rooms.find((room) => room.id === "unassigned");
  assert.equal(empty.watchKey, null);
  assert.equal(empty.name, "Xưởng thử nghiệm");
  assert.equal(officeSnapshot(makePayload(), 0).desks[empty.id], undefined);
  const withoutIzu = makePayload();
  delete withoutIzu.projects.izu;
  assert.equal(officeSnapshot(withoutIzu, 0), null, "izu is a required watch key now");
});

test("missing projects and malformed signals produce no snapshot", () => {
  const payload = makePayload();
  delete payload.projects.auto;
  assert.equal(officeSnapshot(payload, 0), null);
  const malformed = makePayload();
  malformed.projects.cotk.agents = [null];
  assert.equal(officeSnapshot(malformed, 0), null);
  assert.equal(officeSnapshot({ projects: null }, 0), null);
});

test("the older watch shape marks missing worker counts unknown", () => {
  const payload = makePayload();
  delete payload.projects.cotk.agents;
  payload.observedAt = "invalid";
  const detail = officeSnapshot(payload, 123);
  assert.equal(detail.at, 123);
  assert.equal(detail.desks.cotk.workers, null);
});

test("the room list keeps stable ids and the six active workstation projects; cancelled LoRA is gone", () => {
  assert.deepEqual(rooms.map((room) => room.id), ["hoc", "cotk", "davinci", "auto", "ocr", "izu", "unassigned"]);
  assert.deepEqual(rooms.filter((room) => room.watchKey).map((room) => [room.id, room.name, room.watchKey]), [
    ["hoc", "Hốc List", "hoc"], ["cotk", "COTK", "cotk"], ["davinci", "Davinci-Edit", "davinci"],
    ["auto", "Auto Bot", "auto"], ["ocr", "OCR", "ocr"], ["izu", "Izu Office", "izu"],
  ]);
  assert.deepEqual(watchKeys, ["hoc", "cotk", "davinci", "auto", "ocr", "izu"]);
  assert.equal(rooms.some((room) => /lora/i.test(room.id + room.name)), false);
});

test("a malformed partial marker is never read as healthy", () => {
  const payload = makePayload();
  payload.projects.auto.partial = "oops";
  const desks = officeSnapshot(payload, 0).desks;
  assert.equal(desks.auto.state, "partial");
  const unexpected = makePayload();
  unexpected.projects.auto.partial = ["unexpected"];
  assert.deepEqual(officeSnapshot(unexpected, 0).desks.auto.partial, { agents: true, transcripts: true }, "an unknown source name is not healthy");
  assert.equal(officeSnapshot(unexpected, 0).desks.auto.state, "partial");
  assert.equal(desks.cotk.state, "quiet");
});

test("the running state follows a positively observed worker, including next to partial data", () => {
  const payload = makePayload();
  payload.projects.hoc.agents = [{ state: "running" }];
  payload.projects.hoc.partial = ["transcripts"];
  payload.projects.cotk.claude.active = true;
  payload.projects.auto.partial = ["agents", "transcripts"];
  const { desks } = officeSnapshot(payload, 1);
  assert.equal(desks.hoc.state, "running", "partial data does not hide a positively observed running worker");
  assert.equal(desks.cotk.state, "recent", "recent is not running");
  assert.equal(desks.auto.state, "partial", "unverified is not running");
});
