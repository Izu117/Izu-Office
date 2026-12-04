import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentActivity } from "../agent-activity.mjs";
import { BRAIN_PROJECTS, MAX_ITEM, MAX_ITEMS, MAX_RAW_LINE, MAX_STATUS, createBrainDiscovery, createSharedBrainCache, parseHandoff, parseRouter, readSharedBrain, sanitize } from "../shared-brain-reader.mjs";
import { watchProjects } from "../session-watch.mjs";

// Synthetic Shared Brain trees under os.tmpdir() only; the real G:\AI-Workstation\SHARED_BRAIN is never read here.
const PRIVATE = "_" + "private";
const DECODE = "pha10_" + "decode";
const ROUTER = `# Router bàn giao theo dự án

| Dự án | Snapshot | Trạng thái |
| --- | --- | --- |
| COTK Restoration | [COTK](handoffs/COTK.md) | Slice #8 nghiệm thu; \`4173\` đang chạy. |
| Hoc-List | [Hoc-List](handoffs/Hoc-List.md) | **LOCAL** \`80a3e50a\`, chờ Owner duyệt commit. |
| LoRA | [LoRA](handoffs/LoRA.md) | Đã hủy. |
| Izu-Office | [Izu-Office](handoffs/Izu-Office.md) | \`main\` @ \`1f27487\`, liên hệ owner@example.com. |

Chỉ ghi đè nguyên tử handoffs/<Project>.md.
`;
const IZU = `# Izu-Office — Snapshot bàn giao

- **Cập nhật:** 2026-12-02
- **Workspace:** \`G:\\AI-Workstation\\Izu Office\`
- **Trạng thái:** Đã commit cục bộ \`1f27487\`, đồng bộ routing.

## Phép kiểm đã xác minh

- verify_brain PASS.

## Cổng đang chờ

- Push \`1f27487\` cần Owner duyệt.
- Dọn 4 tệp cục bộ.
- Gate ba.
- Gate bốn bị cắt.

## 1–3 bước tiếp theo

1. Quyết định push.
2. Quyết định 4 tệp.
`;
const HOC = `# Hoc-List · VNEXT

## Trạng thái LOCAL (Claude kiểm trực tiếp 01/12)

- HEAD \`80a3e50a\`, D1 id 0f1e2d3c-4b5a-4697-8a7b-6c5d4e3f2a1b, account 0123456789abcdef0123456789abcdef.
  - nested detail is not an item
- Token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 và sk-live-abcdef123456.
- Dữ liệu ở G:\\data\\${PRIVATE}\\users.json và runs/${DECODE}/out.

## Lệnh chờ (Neon ghi; Claude cập nhật trạng thái)

- Lệnh này không phải trạng thái.

## Chờ Owner (Neon trình)

- ${"Rất dài ".repeat(60)}

## Bước kế đề xuất (mỗi bước một packet)

- Packet nhỏ.
`;

function brain(files) {
  const root = mkdtempSync(join(tmpdir(), "izu-brain-"));
  mkdirSync(join(root, "handoffs"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  return root;
}

test("the router row and bounded handoff sections are parsed per project", () => {
  const root = brain({ "ACTIVE_HANDOFF.md": ROUTER, "handoffs/Izu-Office.md": IZU, "handoffs/Hoc-List.md": HOC });
  try {
    const mtime = new Date("2026-12-01T10:00:00Z");
    utimesSync(join(root, "handoffs/Hoc-List.md"), mtime, mtime);
    const out = readSharedBrain({ root });
    assert.equal(out.available, true);
    assert.deepEqual(Object.keys(out.projects), [...BRAIN_PROJECTS.keys()]);
    assert.deepEqual(out.projects.izu, {
      status: "main @ 1f27487, liên hệ [đã ẩn].",
      updatedAt: "2026-12-02",
      summary: ["Đã commit cục bộ 1f27487, đồng bộ routing."],
      gates: ["Push 1f27487 cần Owner duyệt.", "Dọn 4 tệp cục bộ.", "Gate ba."],
      nextSteps: ["Quyết định push.", "Quyết định 4 tệp."],
    });
    const hoc = out.projects.hoc;
    assert.equal(hoc.status, "LOCAL 80a3e50a, chờ Owner duyệt commit.");
    assert.equal(hoc.updatedAt, mtime.toISOString(), "no header date: the file mtime");
    assert.equal(hoc.summary.length, 3);
    assert.equal(hoc.nextSteps[0], "Packet nhỏ.");
    assert.equal(hoc.gates.length, 1, "the 'Lệnh chờ' list is not a gate");
    assert.doesNotMatch(JSON.stringify(hoc), /nested detail|Lệnh này/);
    // COTK has a router row (linked as COTK, named "COTK Restoration") and no handoff file; the others have nothing.
    // No handoff: gates and next steps are unknown (null), never a claimed empty list.
    assert.deepEqual(out.projects.cotk, { status: "Slice #8 nghiệm thu; 4173 đang chạy.", updatedAt: null, summary: [], gates: null, nextSteps: null });
    for (const key of ["davinci", "auto", "ocr"]) assert.equal(out.projects[key], null, key);
    assert.equal(JSON.stringify(out).includes("LoRA"), false, "an unwatched router row is never returned");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("secrets, emails, D1/account ids and private paths never leave the reader", () => {
  const root = brain({ "ACTIVE_HANDOFF.md": ROUTER, "handoffs/Hoc-List.md": HOC });
  try {
    const text = JSON.stringify(readSharedBrain({ root }));
    for (const leak of ["owner@example.com", "0f1e2d3c-4b5a", "0123456789abcdef0123456789abcdef", "ghp_ABC", "sk-live", PRIVATE, DECODE, "users.json"]) {
      assert.equal(text.includes(leak), false, leak);
    }
    assert.match(text, /\[đường dẫn riêng\]/);
    assert.match(text, /\[đã ẩn\]/);
  } finally { rmSync(root, { recursive: true, force: true }); }
  for (const [input, leak] of [
    ["key api_key=abc123def", "abc123def"], ["Bearer eyJhbGciOi.x.y", "eyJhbGciOi"], ["mail a.b+c@mail.example.vn now", "mail.example.vn"],
    ["log C:\\Users\\admin\\.codex\\auth.json", "admin"], ["cfg ~/.config/opencode/opencode.json", ".config"], ["password: hunter2", "hunter2"],
    [`at \`G:\\AI\\${PRIVATE.toUpperCase()}\\x\``, PRIVATE.toUpperCase()],
  ]) {
    assert.equal(sanitize(input).includes(leak), false, input);
  }
  assert.equal(sanitize("commit `1f27487` on main"), "commit `1f27487` on main", "short commit hashes stay");
});

test("Authorization headers, prefixed UUIDs, quoted-local-part emails and ;-glued profile paths are redacted", () => {
  for (const [input, leaks] of [
    ["Authorization: Basic dXNlcjpwYXNz", ["dXNlcjpwYXNz"]],
    ['authorization: Digest username="jane", realm="corp", response="6629fae49393a053"', ["jane", "corp", "6629fae4"]],
    ["curl -H 'Authorization: Token abc def'", ["abc def", "Token"]],
    ["header Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ== sent", ["QWxhZGRpbjpvcGVuIHNlc2FtZQ"]],
    ["Digest nonce=dcd98b7102dd2f0e8b11d0f600bfb0c093", ["dcd98b71"]],
    ["run session_0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b ok", ["0f1e2d3c", "4a5b"]],
    ["id x0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5bz", ["0f1e2d3c"]],
    ['mail "jane doe"@corp.example now', ["jane", "corp.example"]],
    ["log C:\\Users\\a;jane\\secret.txt end", ["jane", "secret.txt"]],
    ["log C:\\Users\\a,jane\\notes.md end", ["jane", "notes.md"]],
  ]) {
    const out = sanitize(input);
    for (const leak of leaks) assert.equal(out.includes(leak), false, `${input} → ${out}`);
    assert.match(out, /\[đã ẩn\]|\[đường dẫn riêng\]/, input);
  }
  assert.equal(sanitize("Basic setup done"), "Basic setup done", "a plain word after Basic stays");
  assert.equal(sanitize("Hồ sơ C:\\Users\\Jane Doe\\plan.md; xong."), "Hồ sơ [đường dẫn riêng]; xong.", "a ; followed by a space still ends the path");
});

test("quoted spaced secrets, spaced private and profile paths, and dotless emails are redacted whole", () => {
  const root = brain({
    "ACTIVE_HANDOFF.md": `| Dự án | Snapshot | Trạng thái |\n| --- | --- | --- |\n| OCR | [OCR](handoffs/OCR.md) | password: "my secret pass" rồi token='a b c'; xong. |\n`,
    "handoffs/OCR.md": [
      "# OCR", "",
      "## Trạng thái", "",
      `- Ở \`G:\\AI-Workstation\\my folder\\${PRIVATE}\\secret file.md\` | còn lại.`,
      `- Log C:\\Users\\my name\\${PRIVATE}\\file.txt`,
      "- Hồ sơ C:\\Users\\Jane Doe\\Documents\\plan.md; xong.",
      "", "## Bước tiếp theo", "",
      "- Báo user@localhost và admin@local, giữ v1.2.",
      `- api_key = "k e y" và ${DECODE} at /home/jane doe/run notes.txt`,
      "",
    ].join("\n"),
  });
  try {
    const text = JSON.stringify(readSharedBrain({ root }));
    for (const leak of ["my secret pass", "secret pass", "a b c", "my folder", PRIVATE, "secret file", "file.txt", "my name", "Jane", "Doe", "plan.md",
      "user@localhost", "localhost", "admin@local", "k e y", DECODE, "jane", "run notes"]) {
      assert.equal(text.includes(leak), false, leak);
    }
    const ocr = readSharedBrain({ root }).projects.ocr;
    assert.match(ocr.status, /^\[đã ẩn\] rồi \[đã ẩn\]; xong\.$/);
    assert.match(ocr.summary[0], /^Ở \[đường dẫn riêng\] \| còn lại\.$/, "a backtick ends the path, the rest of the line stays");
    assert.match(ocr.nextSteps[0], /^Báo \[đã ẩn\] và \[đã ẩn\], giữ v1\.2\.$/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a 64 KiB adversarial line finishes fast, leaks nothing, and an over-long raw line is dropped", () => {
  const tail = ` C:\\Users\\Jane Doe\\x ${PRIVATE} password: "p w" ops@corp.example sk-live-abcdef123456`;
  const inputs = [
    "a".repeat(64 * 1024) + tail,
    "a.".repeat(32 * 1024) + tail,
    "[".repeat(64 * 1024) + tail,
    (PRIVATE + " ").repeat(9000) + tail,
    "x/".repeat(32 * 1024) + "@" + tail,
    "a@".repeat(32 * 1024) + tail,
  ];
  for (const input of inputs) {
    const started = performance.now();
    const out = sanitize(input);
    const took = performance.now() - started;
    assert.ok(took < 100, `sanitize took ${took.toFixed(1)} ms on ${input.slice(0, 8)}…`);
    for (const leak of ["Jane", "Doe", PRIVATE, "p w", "ops@corp", "sk-live"]) assert.equal(out.includes(leak), false, leak);
  }
  const root = brain({
    "ACTIVE_HANDOFF.md": `| Dự án | Snapshot | Trạng thái |\n| --- | --- | --- |\n| OCR | [OCR](handoffs/OCR.md) | ${"a".repeat(MAX_RAW_LINE)} password: "p w" |\n`,
    "handoffs/OCR.md": `# OCR\n\n- Ngắn.\n- ${"b".repeat(MAX_RAW_LINE)} ${PRIVATE}\n`,
  });
  try {
    const started = performance.now();
    const ocr = readSharedBrain({ root }).projects.ocr;
    assert.ok(performance.now() - started < 100);
    assert.equal(ocr.status, null, "the over-long router row is dropped whole, not cut");
    assert.deepEqual(ocr.summary, ["Ngắn."]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a router row whose name and link disagree is dropped and never contaminates either project", () => {
  const rows = parseRouter([
    "| Dự án | Snapshot | Trạng thái |", "| --- | --- | --- |",
    "| OCR | [Auto](handoffs/COTK-Auto-Bot.md) | sai hàng |",
    "| OCR | [OCR](handoffs/OCR.md) | OCR đúng |",
    "| COTK-Auto-Bot | [Auto](handoffs/COTK-Auto-Bot.md) | Auto đúng |",
    "| Auto Bot | [Auto](handoffs/COTK-Auto-Bot.md) | Auto nhắc lại |",
  ].join("\n"));
  assert.equal(rows.get("OCR"), "OCR đúng");
  assert.equal(rows.get("COTK-Auto-Bot"), "Auto đúng", "the contradictory row neither claimed it nor blocked the valid row");
  assert.equal([...rows.values()].includes("sai hàng"), false);
  assert.equal(rows.has("Auto Bot"), false, "a linked row is keyed by its link only");
});

test("fenced code is skipped, and a garbage handoff yields no date and no gate claim", () => {
  const parsed = parseHandoff([
    "# Izu", "", "## Cổng đang chờ", "", "```md", "## Bước tiếp theo", "- Ví dụ trong fence", "```", "- Cổng thật.", "",
    "## Bước tiếp theo", "", "~~~", "1. Bước giả", "~~~", "1. Bước thật.", "",
  ].join("\n"));
  assert.deepEqual(parsed.gates, ["Cổng thật."]);
  assert.deepEqual(parsed.nextSteps, ["Bước thật."]);
  assert.doesNotMatch(JSON.stringify(parsed), /Ví dụ|giả/);
  assert.equal(parseHandoff("\u0000\u0001 random bytes\nno heading at all\n- not a handoff"), null);
  assert.equal(parseHandoff("```\n# Title inside a fence\n## Cổng\n- x\n```\n"), null, "only fenced content is not a handoff");

  const root = brain({
    "ACTIVE_HANDOFF.md": "| Dự án | Snapshot | Trạng thái |\n| --- | --- | --- |\n| OCR | [OCR](handoffs/OCR.md) | Đang chạy. |\n",
    "handoffs/OCR.md": "garbage\n- a\n\u0000",
    "handoffs/COTK.md": "garbage only\n",
  });
  try {
    const out = readSharedBrain({ root });
    assert.deepEqual(out.projects.ocr, { status: "Đang chạy.", updatedAt: null, summary: [], gates: null, nextSteps: null }, "router status kept, nothing invented");
    assert.equal(out.projects.cotk, null, "garbage alone is no note");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("lengths are capped: status, item text and at most three items per list", () => {
  const long = "x ".repeat(400);
  const root = brain({
    "ACTIVE_HANDOFF.md": `| Dự án | Snapshot | Trạng thái |\n| --- | --- | --- |\n| OCR | [OCR](handoffs/OCR.md) | ${long} |\n`,
    "handoffs/OCR.md": `# OCR\n\n- a\n- b\n- c\n- d\n\n## Bước tiếp theo\n\n${["1", "2", "3", "4", "5"].map((n) => `${n}. ${long}`).join("\n")}\n`,
  });
  try {
    const ocr = readSharedBrain({ root }).projects.ocr;
    assert.ok(ocr.status.length <= MAX_STATUS && ocr.status.endsWith("…"));
    assert.deepEqual(ocr.summary, ["a", "b", "c"], "no headed summary: the first top-level bullets");
    assert.equal(ocr.nextSteps.length, MAX_ITEMS);
    for (const item of ocr.nextSteps) assert.ok(item.length <= MAX_ITEM && item.endsWith("…"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a missing or unreadable Shared Brain is unavailable and never throws", () => {
  assert.deepEqual(readSharedBrain({ root: join(tmpdir(), "izu-brain-does-not-exist-" + Date.now()) }), { available: false, projects: {} });
  const file = join(mkdtempSync(join(tmpdir(), "izu-brain-file-")), "not-a-dir");
  writeFileSync(file, "x");
  assert.deepEqual(readSharedBrain({ root: file }), { available: false, projects: {} });
  // Only the handoffs folder: still available, from the files alone.
  const root = brain({ "handoffs/OCR.md": "# OCR\n\n- Giữ tập riêng.\n" });
  try {
    const out = readSharedBrain({ root });
    assert.equal(out.available, true);
    assert.deepEqual(out.projects.ocr.summary, ["Giữ tập riêng."]);
    assert.equal(out.projects.ocr.status, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.doesNotThrow(() => parseRouter(undefined));
  assert.doesNotThrow(() => parseHandoff(null));
});

test("the environment variable overrides the default root, and the cache rereads only after its window", () => {
  const root = brain({ "handoffs/OCR.md": "# OCR\n\n- Một.\n" });
  const saved = process.env.IZU_SHARED_BRAIN_ROOT;
  try {
    process.env.IZU_SHARED_BRAIN_ROOT = root;
    assert.deepEqual(readSharedBrain().projects.ocr.summary, ["Một."]);
    let reads = 0;
    const cached = createSharedBrainCache({ ttlMs: 5000, read: (options) => { reads += 1; return readSharedBrain(options); }, root });
    cached(1000); cached(4000);
    assert.equal(reads, 1);
    writeFileSync(join(root, "handoffs/OCR.md"), "# OCR\n\n- Hai.\n");
    assert.deepEqual(cached(4999).projects.ocr.summary, ["Một."]);
    cached.invalidate();
    assert.deepEqual(cached(5000).projects.ocr.summary, ["Hai."]);
    assert.equal(reads, 2);
    cached(9999);
    assert.equal(reads, 2);
    cached(10000);
    assert.equal(reads, 3);
    const throwing = createSharedBrainCache({ read: () => { throw new Error("boom"); } });
    assert.deepEqual(throwing(0), { available: false, projects: {} });
  } finally {
    if (saved === undefined) delete process.env.IZU_SHARED_BRAIN_ROOT; else process.env.IZU_SHARED_BRAIN_ROOT = saved;
    rmSync(root, { recursive: true, force: true });
  }
});

test("discovery invalidation reloads the index and retired statuses inside the TTL", (t) => {
  const root = brain({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const index = join(root, "BRAIN_INDEX.md");
  const router = join(root, "ACTIVE_HANDOFF.md");
  const row = "| `Synthetic` | [Synthetic](handoffs/Synthetic.md) |";
  const discover = createBrainDiscovery({ root, exists: () => true });
  assert.deepEqual(discover(1000), []);
  writeFileSync(index, row + "\n");
  assert.deepEqual(discover(1001), []);
  discover.invalidate();
  assert.deepEqual(discover(1002).map(({ id }) => id), ["synthetic"]);
  writeFileSync(router, row + " Retired |\n");
  discover.invalidate();
  assert.deepEqual(discover(1003), []);
});

test("the watcher attaches each project's own note and keeps every live field when Shared Brain fails", () => {
  const roots = new Map([...BRAIN_PROJECTS.keys()].map((id) => [id, id + "-project"]));
  const claudeHome = mkdtempSync(join(tmpdir(), "izu-brain-claude-"));
  const base = { roots, claudeHome, now: Date.parse("2026-12-02T03:00:00Z"), listWorktrees: () => [] };
  const plainRun = watchProjects({ ...base, activity: new AgentActivity() });
  assert.equal(Object.values(plainRun.projects).some((project) => "sharedBrain" in project), false, "off for injected test activity");

  const root = brain({ "ACTIVE_HANDOFF.md": ROUTER, "handoffs/Izu-Office.md": IZU });
  try {
    const withBrain = watchProjects({ ...base, activity: new AgentActivity(), sharedBrain: () => readSharedBrain({ root }) });
    assert.equal(withBrain.projects.izu.sharedBrain.updatedAt, "2026-12-02");
    assert.equal(withBrain.projects.hoc.sharedBrain.status, "LOCAL 80a3e50a, chờ Owner duyệt commit.");
    assert.equal("sharedBrain" in withBrain.projects.ocr, false, "no note, no field");
    assert.doesNotMatch(JSON.stringify(withBrain.projects.hoc), /1f27487/, "Hốc List never carries Izu Office's note");
    for (const failing of [() => { throw new Error("disk gone"); }, () => ({ available: false, projects: {} }), () => null, () => ({ available: true, projects: "junk" })]) {
      const out = watchProjects({ ...base, activity: new AgentActivity(), sharedBrain: failing });
      for (const id of roots.keys()) {
        assert.equal("sharedBrain" in out.projects[id], false, id);
        assert.deepEqual(out.projects[id], plainRun.projects[id], id + " live fields unchanged");
      }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
