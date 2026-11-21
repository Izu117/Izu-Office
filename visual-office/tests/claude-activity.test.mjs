import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { activityTime, claudeActivityText } from "../src/claude-activity.ts";
import { watchKeys } from "../src/office-rooms.ts";
import { officeSnapshot } from "../src/office-snapshot.ts";

// 2026-11-18 09:45 GMT+7 is 02:45Z.
const NOW = Date.parse("2026-11-18T02:45:00Z");
const payload = (lora, observedAt) => ({
  observedAt,
  projects: Object.fromEntries([...watchKeys, "izu"].map((id) => [id, id === "lora" ? lora : { claude: { active: false }, agents: [], delegations: [] }])),
});
const loraDesk = (project, observedAt = "2026-11-18T02:45:00Z") =>
  officeSnapshot(payload({ agents: [], delegations: [], ...project }, observedAt), 0).desks.lora;

test("the shown time is the source timestamp: two polls with the same activity do not advance it", () => {
  const source = "2026-11-18T01:07:00Z"; // 08:07 GMT+7
  const first = loraDesk({ claude: { active: false, lastActivity: source } }, "2026-11-18T02:44:00Z");
  const second = loraDesk({ claude: { active: false, lastActivity: source } }, "2026-11-18T02:44:30Z");
  assert.equal(claudeActivityText(first, NOW), "08:07");
  assert.equal(claudeActivityText(second, NOW + 30000), "08:07", "a newer poll alone changes nothing");
  const changed = loraDesk({ claude: { active: true, lastActivity: "2026-11-18T02:30:00Z" } });
  assert.equal(claudeActivityText(changed, NOW + 30000), "09:30", "only a new source timestamp moves it");
});

test("today shows HH:mm; an older day shows the date, with the year only when it differs", () => {
  assert.equal(activityTime(Date.parse("2026-11-18T01:07:00Z"), NOW), "08:07");
  assert.equal(activityTime(Date.parse("2026-11-16T23:30:00Z"), NOW), "17/11 06:30", "the GMT+7 day, not the UTC day");
  assert.equal(activityTime(Date.parse("2026-11-17T20:30:00Z"), NOW), "03:30", "past UTC midnight is already today in GMT+7");
  assert.equal(activityTime(Date.parse("2025-12-31T10:00:00Z"), NOW), "31/12/2025 17:00");
  const quiet = loraDesk({ claude: { active: false, lastActivity: "2026-11-10T03:00:00Z" } });
  assert.equal(quiet.state, "quiet");
  assert.equal(claudeActivityText(quiet, NOW), "10/11 10:00", "a quiet room keeps its last observed time");
});

test("partial transcripts: a known time is flagged incomplete, an unknown one is unreadable", () => {
  const known = loraDesk({ claude: { active: false, lastActivity: "2026-11-18T01:07:00Z" }, partial: ["transcripts"] });
  assert.equal(claudeActivityText(known, NOW), "08:07 (mới nhất đã thấy, có thể chưa đủ)");
  const unknown = loraDesk({ claude: { active: false, lastActivity: null }, partial: ["transcripts"] });
  assert.equal(claudeActivityText(unknown, NOW), "Không đọc được");
  const agentsOnly = loraDesk({ claude: { active: false, lastActivity: "2026-11-18T01:07:00Z" }, partial: ["agents"] });
  assert.equal(claudeActivityText(agentsOnly, NOW), "08:07", "transcripts were read, so the time is not flagged");
});

test("missing, null or unparsable timestamps render safely", () => {
  assert.equal(claudeActivityText(loraDesk({ claude: { active: false, lastActivity: null } }), NOW), "Chưa ghi nhận", "healthy and never used");
  assert.equal(claudeActivityText(loraDesk({ claude: { active: false } }), NOW), "Chưa ghi nhận", "older payload without the field");
  assert.equal(claudeActivityText(loraDesk({ claude: { active: false, lastActivity: "not a date" } }), NOW), "Chưa ghi nhận");
  assert.equal(claudeActivityText(loraDesk({ claude: { active: false, lastActivity: 5 } }), NOW), "Chưa ghi nhận");
  assert.equal(claudeActivityText(undefined, NOW), "—", "no data yet keeps the dash");
  assert.deepEqual(loraDesk({ claude: { active: false } }), { state: "quiet", recent: false, workers: 0, delegations: 0 }, "desk shape is unchanged without a timestamp");
});

test("the board detail uses the new labels and keeps the workshop empty state", () => {
  const model = readFileSync(new URL("../src/board-model.ts", import.meta.url), "utf8");
  const shared = readFileSync(new URL("../src/studio-live.ts", import.meta.url), "utf8");
  assert.match(model, /\["Hoạt động Claude gần nhất", facts\.claude\]/);
  assert.doesNotMatch(model + shared, /Claude gần đây/);
  assert.match(shared, /`Đồng bộ lúc \$\{formatTime\.format\(snapshot\.at\)\} \(GMT\+7\)`/);
  assert.match(shared, /claude: claudeActivityText\(desk, now\)/);
  assert.match(shared, /"Chưa chọn dự án"/);
  assert.match(shared, /if \(!room\.watchKey\) return null/, "the workshop has no facts");
});
