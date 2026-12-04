import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentActivity } from "../agent-activity.mjs";
import { DISCOVERY_TTL_MS, DISPATCH_LABELS, FOCUS_LABELS, GEMINI_MODEL, MAX_LINE, analyzeCommand, antigravityModelLane, createAntigravityActivity, dispatchTarget, isCoreAntigravityModel, matchRoots, parseAntigravityTail, readAntigravityActivity } from "../antigravity-activity.mjs";
import { watchProjects } from "../session-watch.mjs";

// Synthetic Antigravity homes only, under os.tmpdir(); the host ~/.gemini is never read.
const NOW = Date.parse("2026-12-02T08:00:00Z");
const ROOTS = new Map([
  ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
  ["davinci", "G:\\AI-Workstation\\LocalAI\\Davinci-edit"],
  ["ocr", "G:\\AI-Workstation\\Projects\\OCR"],
  ["izu", "G:\\AI-Workstation\\Izu Office"],
]);
const HOC = "G:\\AI-Workstation\\Projects\\Hoc-List";
const OCR = "G:\\AI-Workstation\\Projects\\OCR";
const IZU = "G:\\AI-Workstation\\Izu Office";
const DAVINCI = "G:\\AI-Workstation\\LocalAI\\Davinci-edit";
const PROMPT_SENTINEL = "PROMPT_SENTINEL_XYZ";
const THINKING_SENTINEL = "THINKING_SENTINEL_XYZ";
const FIXED = new Set([...Object.values(FOCUS_LABELS), ...Object.values(DISPATCH_LABELS)]);
const at = (ms) => new Date(ms).toISOString();
const planner = (ms, toolCalls, extra = {}) => ({ step_index: 1, type: "PLANNER_RESPONSE", created_at: at(ms), content: "model text " + PROMPT_SENTINEL, thinking: THINKING_SENTINEL, tool_calls: toolCalls, ...extra });
const system = (ms) => ({ type: "SYSTEM_MESSAGE", created_at: at(ms), content: PROMPT_SENTINEL });
const userInput = (ms) => ({ type: "USER_INPUT", created_at: at(ms), content: `cd ${OCR} ${PROMPT_SENTINEL}`, tool_calls: [{ name: "update_focus", args: { focus: PROMPT_SENTINEL, Path: OCR } }] });
const run = (CommandLine, extra = {}) => ({ name: "run_command", args: { CommandLine, ...extra } });
const jsonl = (records) => records.map((record) => (typeof record === "string" ? record : JSON.stringify(record)) + "\n").join("");

function home() { return mkdtempSync(join(tmpdir(), "izu-agy-")); }
function conversation(root, id, records, mtimeMs) {
  const dir = join(root, "brain", id, ".system_generated", "logs");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "transcript.jsonl");
  writeFileSync(file, jsonl(records));
  utimesSync(file, new Date(mtimeMs), new Date(mtimeMs));
  return file;
}
const read = (root, extra = {}) => readAntigravityActivity({ root, roots: ROOTS, now: NOW, ...extra });
/** Every string value of the result is one of the fixed labels or an ISO time: no transcript text can leave. */
function assertFixedStrings(value) {
  const walk = (node) => {
    if (typeof node === "string") assert.ok(FIXED.has(node) || /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(node) || node === "claude" || node === "codex", "unexpected text: " + node);
    else if (node && typeof node === "object") for (const child of Object.values(node)) walk(child);
  };
  walk(value);
}

test("a claude -p dispatch: fixed labels only, never the TASK line, toolSummary or update_focus text", () => {
  const root = home();
  conversation(root, "c1", [
    userInput(NOW - 9000),
    planner(NOW - 8000, [{ name: "update_focus", args: { focus: "Review Hốc List tầng 06 " + PROMPT_SENTINEL } }]),
    planner(NOW - 5000, [run(`cd "${HOC}"; claude -p "TASK: Sửa UI tầng 06\nchi tiết"`, { toolSummary: "Giao Opus sửa UI tầng 06", Cwd: HOC })]),
  ], NOW - 4000);
  const out = read(root);
  assert.deepEqual(Object.keys(out.projects), ["hoc"], "USER_INPUT paths (OCR) are never read");
  assert.deepEqual(out, { projects: { hoc: { active: true, lastActivity: at(NOW - 5000), startedAt: at(NOW - 5000), focus: "Đang điều phối", dispatch: { target: "claude", label: "Giao việc Claude", live: true, launchedAt: at(NOW - 5000) } } } });
  const text = JSON.stringify(out);
  for (const sentinel of [PROMPT_SENTINEL, THINKING_SENTINEL, "chi tiết", "Sửa UI", "Giao Opus", "Review"]) assert.equal(text.includes(sentinel), false, sentinel + " never leaves the module");
  assertFixedStrings(out);
});

test("Neon's run starts at the first project touch after a gap and expires with that project", () => {
  const root = home();
  const view = (project) => [{ name: "view_file", args: { Path: project + "\\fixture.txt" } }];
  conversation(root, "timing", [
    planner(NOW - 600_000, view(HOC)),
    planner(NOW - 60_000, view(HOC)),
    planner(NOW - 20_000, view(OCR)),
    planner(NOW - 1_000, view(HOC)),
  ], NOW - 1_000);
  const { hoc, ocr } = read(root).projects;
  assert.equal(hoc.startedAt, at(NOW - 60_000));
  assert.equal(hoc.lastActivity, at(NOW - 1_000));
  assert.equal(ocr.startedAt, at(NOW - 20_000));
  const idle = read(root, { now: NOW + 600_000 }).projects.hoc;
  assert.equal(idle.active, false);
  assert.equal("startedAt" in idle, false);
});

test("Neon uses only strict timestamp evidence and emits canonical UTC times", () => {
  const root = home();
  const dispatch = run('claude -p "fixture"', { Cwd: HOC });
  for (const created_at of ["0", "Wed, 02 Dec 2026 08:00:00 GMT (STAMP_MARKER)"]) {
    conversation(root, "strict", [planner(NOW, [dispatch], { created_at })], NOW);
    assert.deepEqual(read(root), { projects: {} });
  }
  conversation(root, "strict", [planner(NOW, [dispatch], { created_at: "2026-12-02T15:00:00.123456789+07:00" })], NOW + 123);
  const out = read(root, { now: NOW + 123 });
  const role = out.projects.hoc;
  assert.deepEqual([role.lastActivity, role.startedAt, role.dispatch.launchedAt], Array(3).fill(at(NOW + 123)));
  assertFixedStrings(out);
});

test("Neon retains a verified start across the 64 KiB tail cutoff and forgets it after inactivity", () => {
  const root = home();
  const touch = (ms) => planner(ms, [{ name: "view_file", args: { Path: HOC } }]);
  const file = conversation(root, "tail", [touch(NOW)], NOW);
  const reader = createAntigravityActivity({ root });
  const poll = (now) => reader({ roots: ROOTS, now }).projects.hoc;
  const append = (ms) => {
    appendFileSync(file, "x".repeat(64 * 1024) + "\n" + jsonl([touch(ms)]));
    utimesSync(file, new Date(ms), new Date(ms));
  };
  assert.equal(poll(NOW).startedAt, at(NOW));
  const ongoing = NOW + 90_000;
  append(ongoing);
  assert.equal(poll(ongoing).startedAt, at(NOW));
  assert.equal(poll(ongoing + 1000).startedAt, at(NOW));
  const cold = read(root, { now: ongoing }).projects.hoc;
  assert.equal(cold.active, true);
  assert.equal(cold.startedAt, undefined);
  assert.equal(poll(ongoing + 120_001).active, false);
  const restart = ongoing + 121_000;
  append(restart);
  assert.equal(poll(restart).startedAt, undefined);
  const later = restart + 120_001;
  appendFileSync(file, jsonl([touch(later)]));
  utimesSync(file, new Date(later), new Date(later));
  assert.equal(poll(later).startedAt, at(later), "a visible gap verifies a new start");
});

test("secrets in update_focus, toolSummary and TASK lines never leave: the focus is a fixed category", () => {
  const root = home();
  const secret = "Gửi alice@example.com key sk-abcdef123456 từ C:\\Users\\alice\\secret\\notes.txt token=hunter2";
  conversation(root, "redact", [
    planner(NOW - 3000, [{ name: "update_focus", args: { focus: secret, Path: OCR + "\\a.py" } }]),
    planner(NOW - 2000, [run(`codex exec "TASK: ${secret}"`, { Cwd: IZU, toolSummary: secret })]),
  ], NOW - 2000);
  const out = read(root);
  assert.equal(out.projects.ocr.focus, "Đang điều phối");
  assert.deepEqual(out.projects.izu.dispatch, { target: "codex", label: "Giao việc Codex", live: true, launchedAt: at(NOW - 2000) });
  const text = JSON.stringify(out);
  for (const leak of ["alice", "example.com", "sk-abcdef", "hunter2", "notes.txt", "Gửi"]) assert.equal(text.includes(leak), false, leak);
  assertFixedStrings(out);
});

test("focus categories come from the tool name alone", () => {
  const parsed = parseAntigravityTail(jsonl([
    planner(NOW - 4000, [{ name: "view_file", args: { Path: HOC + "\\a.md" } }]),
    planner(NOW - 3000, [run("npm test", { Cwd: OCR })]),
    planner(NOW - 2000, [{ name: "write_to_file", args: { Target: IZU + "\\brief.md" } }]),
    planner(NOW - 1000, [{ name: "mystery_tool", args: { Path: DAVINCI } }]),
  ]), ROOTS, { fromStart: true });
  assert.deepEqual(Object.fromEntries(Object.entries(parsed.projects).map(([key, value]) => [key, value.focus])),
    { hoc: "Đang khảo sát", ocr: "Đang kiểm chứng", izu: "Đang soạn thảo", davinci: "Đang xử lý" });
});

test("an old codex exec is not live; the dispatch label is fixed", () => {
  const root = home();
  conversation(root, "c2", [
    planner(NOW - 900000, [run('& "C:\\tools\\codex.exe" exec --sandbox read-only "TASK: Audit read-only Izu Office\\nbody"', { Cwd: "G:/AI-Workstation/Izu Office/visual-office" })]),
  ], NOW - 600000);
  const out = read(root).projects;
  assert.equal(out.izu.active, false);
  assert.deepEqual(out.izu.dispatch, { target: "codex", label: "Giao việc Codex", live: false, launchedAt: at(NOW - 900000) });
  assert.equal(JSON.stringify(out).includes("Audit"), false);
});

test("liveness is the dispatch's own time: a 1-hour-old dispatch stays not live after a fresh USER_INPUT", () => {
  const root = home();
  conversation(root, "old", [planner(NOW - 3600000, [run("claude -p go", { Cwd: HOC })]), userInput(NOW - 1000)], NOW - 1000);
  const hoc = read(root).projects.hoc;
  assert.equal(hoc.dispatch.live, false, "the fresh transcript mtime never revives an hour-old dispatch");
  assert.equal(hoc.active, false, "the project's own evidence is an hour old");
  assert.equal(hoc.lastActivity, at(NOW - 3600000));
});

test("a later SYSTEM_MESSAGE, or a PLANNER_RESPONSE after a Blocking command, ends a dispatch", () => {
  const done = (records) => parseAntigravityTail(jsonl(records), ROOTS, { fromStart: true }).dispatches.hoc.done;
  assert.equal(done([planner(NOW - 5000, [run("claude -p go", { Cwd: HOC })]), system(NOW - 1000)]), true);
  assert.equal(done([planner(NOW - 5000, [run("claude -p go", { Cwd: HOC, Blocking: true })]), planner(NOW - 1000, [])]), true);
  assert.equal(done([planner(NOW - 5000, [run("claude -p go", { Cwd: HOC })]), planner(NOW - 1000, [])]), false, "a background dispatch keeps running while Neon works on");
  const root = home();
  conversation(root, "sys", [planner(NOW - 5000, [run("codex exec go", { Cwd: HOC })]), system(NOW - 2000)], NOW - 2000);
  assert.equal(read(root).projects.hoc.dispatch.live, false);
});

test("dispatch detection: exact subcommands and flags only, never a mention, version or help", () => {
  const cases = [
    ['claude -p "go"', "claude"], ['cd G:/p && claude --print "go"', "claude"], ['"C:/x/claude.exe" -p go', "claude"], ["claude --model opus -p go", "claude"],
    ['codex exec "go"', "codex"], ['timeout 600 codex exec go', "codex"], ["C:\\bin\\codex.cmd exec go", "codex"], ["codex -C G:/x exec go", "codex"],
    ["$log = 'x'\\nclaude -p --model opus", "claude"], ["Set-Location G:/p\\r\\ncodex exec --sandbox read-only", "codex"],
    ['echo codex exec', null], ['claude --version', null], ['claude -v', null], ['claude --help', null], ['claude.exe', null], ['claude "hi"', null],
    ['codex --version', null], ['codex --help', null], ['codex.exe -V', null], ['codex exec --help', null], ['codex login', null],
    ['grep -rn "claude -p" docs', null], ["cat <<'EOF'\ncodex exec x\nEOF", null], ["git status", null],
  ];
  for (const [command, target] of cases) assert.equal(dispatchTarget(command), target, command);
});

test("command analysis: location commands run in order, -C only on codex itself, prompt text is never a location", () => {
  const a = analyzeCommand('cd "G:/a b"; Set-Location -LiteralPath \'G:/c\'\\npushd G:/d && git -C "G:/e" status; claude -p "cd G:/prompt; codex exec x"');
  assert.deepEqual(a.dispatches, [{ target: "claude", dir: "G:\\d" }]);
  assert.deepEqual(a.places, ["G:\\d"], "git ran in G:/d; its own -C never moves the shell");
  assert.deepEqual(a.mentions, [' git -C "G:/e" status']);
  assert.deepEqual(analyzeCommand("cd G:/p/OCR; codex exec -C ..\\Hoc-List go").dispatches, [{ target: "codex", dir: "G:\\p\\Hoc-List" }]);
  assert.deepEqual(analyzeCommand("pushd G:/x; git status; popd; claude -p go", "G:/home").dispatches, [{ target: "claude", dir: "G:\\home" }]);
  assert.deepEqual(analyzeCommand("cd sub; claude -p go").dispatches, [{ target: "claude", dir: null }], "relative with no base: unknown");
  assert.deepEqual(analyzeCommand("cmd /c \"cd /d G:\\q && codex exec x\"").dispatches, [], "a nested shell string is one word: not followed");
});

test("cross-project: a dispatch belongs only to its single effective directory; focus only to projects with path evidence", () => {
  const root = home();
  conversation(root, "cross", [
    planner(NOW - 3000, [{ name: "read_file", args: { Path: DAVINCI + "\\notes.md" } }]),
    planner(NOW - 2000, [run(`git -C "${HOC}" status && cd "${OCR}" && codex exec "TASK: xem ${DAVINCI} và ${IZU}"`, { Cwd: IZU, toolSummary: "Giao" })]),
    planner(NOW - 1000, [run("codex exec \"TASK: audit\"", { toolSummary: "Không rõ dự án" })]),
  ], NOW - 1000);
  const out = read(root).projects;
  assert.deepEqual(Object.keys(out).sort(), ["davinci", "hoc", "izu", "ocr"]);
  assert.deepEqual(out.ocr.dispatch, { target: "codex", label: "Giao việc Codex", live: true, launchedAt: at(NOW - 2000) }, "codex ran after cd into OCR");
  assert.equal(out.ocr.focus, "Đang điều phối");
  for (const key of ["hoc", "izu", "davinci"]) assert.equal(out[key].dispatch, undefined, key + " never gets OCR's dispatch");
  assert.equal(out.hoc.focus, "Đang kiểm chứng", "git -C named Hốc List: verify, not coordinate");
  assert.equal(out.izu.focus, "Đang kiểm chứng", "git ran in the initial Cwd");
  assert.equal(out.davinci.focus, "Đang khảo sát", "Davinci-edit was only read; the prompt naming it is not evidence");
  assert.equal(out.izu.lastActivity, at(NOW - 2000), "the third, project-less dispatch touches nothing");
});

test("multi-project transcript: each project's activity is its own evidence time, never the conversation's", () => {
  const root = home();
  conversation(root, "two", [
    planner(NOW - 3600000, [{ name: "read_file", args: { Path: OCR + "\\a.py" } }]),
    planner(NOW - 1000, [{ name: "read_file", args: { Path: HOC + "\\b.ts" } }]),
  ], NOW - 1000);
  const out = read(root).projects;
  assert.equal(out.hoc.active, true);
  assert.equal(out.ocr.active, false, "OCR was touched an hour ago, Hốc List's fresh work is not broadcast to it");
  assert.equal(out.ocr.lastActivity, at(NOW - 3600000));
});

test("root matching: case-insensitive, slash-agnostic, normalized, and only at an exact root or separator boundary", () => {
  assert.deepEqual(matchRoots("g:/ai-workstation/localai/davinci-edit/main.py", ROOTS), ["davinci"]);
  assert.deepEqual(matchRoots("G:\\AI-Workstation\\LocalAI\\Davinci-edit", ROOTS), ["davinci"]);
  assert.deepEqual(matchRoots('cd "G:\\AI-Workstation\\LocalAI\\Davinci-edit" && dir', ROOTS), ["davinci"]);
  assert.deepEqual(matchRoots("cd G:\\AI-Workstation\\LocalAI\\Davinci-edit && dir", ROOTS), ["davinci"]);
  assert.deepEqual(matchRoots("G:/AI-Workstation/LocalAI/Davinci-edit-copy/main.py", ROOTS), []);
  assert.deepEqual(matchRoots("G:/AI-Workstation/LocalAI/Davinci-editor", ROOTS), []);
  assert.deepEqual(matchRoots("XG:/AI-Workstation/Projects/OCR/a", ROOTS), [], "a root must start at a boundary too");
  assert.deepEqual(matchRoots("G:/AI-Workstation/Izu Office/visual-office/src", ROOTS), ["izu"]);
  assert.deepEqual(matchRoots("G:\\\\AI-Workstation\\\\LocalAI\\\\Davinci-edit\\\\main.py", ROOTS), ["davinci"], "JSON-escaped double backslashes still match");
  assert.deepEqual(matchRoots("G:\\\\AI-Workstation\\\\LocalAI\\\\Davinci-edit-copy", ROOTS), []);
  // A spaced sibling folder and a `..` escape are both other folders.
  assert.deepEqual(matchRoots("G:/AI-Workstation/LocalAI/Davinci-edit copy/a", ROOTS), [], "Davinci-edit copy/a");
  assert.deepEqual(matchRoots('type "G:\\AI-Workstation\\LocalAI\\Davinci-edit copy\\a.py"', ROOTS), [], "quoted spaced sibling");
  assert.deepEqual(matchRoots("G:/AI-Workstation/LocalAI/Davinci-edit/../Davinci-edit-copy/a", ROOTS), [], "Davinci-edit/../Davinci-edit-copy/a");
  assert.deepEqual(matchRoots("G:/AI-Workstation/LocalAI/Davinci-edit-copy/../Davinci-edit/x", ROOTS), ["davinci"], "`..` back into the root does match");
  // A key may carry its Git-registered worktrees; an unregistered sibling with the same prefix still never matches.
  const withWorktrees = new Map([["hoc", [HOC, "G:\\AI-Workstation\\Projects\\Hoc-List-wt\\codex-guest-ux"]]]);
  assert.deepEqual(matchRoots("G:\\AI-Workstation\\Projects\\Hoc-List-wt\\codex-guest-ux\\src\\a.ts", withWorktrees), ["hoc"]);
  assert.deepEqual(matchRoots("G:\\AI-Workstation\\Projects\\Hoc-List-wt\\scratch\\a.ts", withWorktrees), []);
  assert.deepEqual(matchRoots("G:\\AI-Workstation\\Projects\\Hoc-List-wt\\codex-guest-ux-fix\\a.ts", withWorktrees), []);
  const root = home();
  conversation(root, "copy", [
    planner(NOW - 2000, [{ name: "read_file", args: { Path: "G:\\AI-Workstation\\LocalAI\\Davinci-edit-copy\\x.py" } }]),
    planner(NOW - 1500, [{ name: "read_file", args: { Path: "G:\\AI-Workstation\\LocalAI\\Davinci-edit copy\\a" } }]),
    planner(NOW - 1000, [{ name: "read_file", args: { Path: "G:\\AI-Workstation\\LocalAI\\Davinci-edit\\..\\Davinci-edit-copy\\a" } }]),
    planner(NOW - 900, [run("codex exec go", { Cwd: "G:\\AI-Workstation\\LocalAI\\Davinci-edit\\..\\Davinci-edit-copy" })]),
  ], NOW - 900);
  assert.deepEqual(read(root), { projects: {} });
});

test("an oversized raw line is skipped before parsing; a torn first line of a tail is ignored", () => {
  const big = JSON.stringify(planner(NOW, [{ name: "update_focus", args: { focus: "BIG", Path: OCR + "\\x" } }], { content: "z".repeat(MAX_LINE) }));
  assert.ok(big.length > MAX_LINE);
  assert.deepEqual(parseAntigravityTail(jsonl([big]), ROOTS, { fromStart: true }).projects, {});
  const torn = parseAntigravityTail(jsonl([planner(NOW, [{ name: "update_focus", args: { focus: "TORN", Path: OCR } }])]), ROOTS);
  assert.deepEqual(torn.projects, {}, "without fromStart the first line may be partial and is dropped");
});

test("oversized run_command records survive both the parser limit and the live 64 KiB tail boundary", () => {
  const command = run("codex exec " + PROMPT_SENTINEL, { Cwd: HOC, Blocking: true });
  const fake = planner(NOW + 2, [{ name: "update_focus", args: { Path: OCR } }], { content: "run_command", thinking: "x".repeat(MAX_LINE) });
  const user = { ...planner(NOW + 3, [run("claude -p go", { Cwd: OCR })], { content: "y".repeat(MAX_LINE) }), type: "USER_INPUT" };
  for (const size of [MAX_LINE + 1, 70 * 1024, 250 * 1024]) {
    const real = planner(NOW, [command, { name: "update_focus", args: { Path: OCR } }], { content: "x".repeat(size) });
    const result = parseAntigravityTail(jsonl([real, fake, user]), ROOTS, { fromStart: true });
    assert.deepEqual(result.dispatches.hoc, { target: "codex", at: NOW, done: false });
    assert.deepEqual(Object.keys(result.projects), ["hoc"]);
    assert.equal(result.newest, NOW);
    const root = home();
    conversation(root, "large", [system(NOW - 1), real, fake, user], NOW + 3);
    const live = read(root, { now: NOW + 3 });
    assert.deepEqual(live.projects.hoc.dispatch, { target: "codex", label: DISPATCH_LABELS.codex, launchedAt: at(NOW), live: true });
    assert.equal(live.projects.ocr, undefined);
    assert.doesNotMatch(JSON.stringify(live), /PROMPT_SENTINEL|AI-Workstation/);
  }
});

test("parser and file tail apply the same 256 KiB limit to UTF-8 dispatch lines", (t) => {
  const root = home();
  t.after(() => rmSync(root, { recursive: true }));
  const record = planner(NOW, [run("codex exec go", { Cwd: HOC })], { content: "" });
  const limit = 256 * 1024;
  const baseBytes = Buffer.byteLength(JSON.stringify(record), "utf8");
  for (const bytes of [limit - 1, limit, limit + 1]) {
    const padding = bytes - baseBytes;
    const text = JSON.stringify({ ...record, content: "ệ".repeat(Math.floor(padding / 3)) + "a".repeat(padding % 3) });
    assert.equal(Buffer.byteLength(text, "utf8"), bytes);
    assert.ok(text.length < limit);
    const records = [system(NOW - 1), text];
    const parsed = parseAntigravityTail(jsonl(records), ROOTS, { fromStart: true });
    conversation(root, "utf8", records, NOW);
    assert.equal(parsed.dispatches.hoc?.target, bytes <= limit ? "codex" : undefined);
    assert.equal(read(root).projects.hoc?.dispatch?.target, parsed.dispatches.hoc?.target);
  }
});

test("missing, null, file-instead-of-folder and transcript-less homes are empty and not partial, never a throw", () => {
  assert.deepEqual(readAntigravityActivity({ roots: ROOTS, now: NOW }), { projects: {} }, "no root given: nothing is read");
  assert.deepEqual(read(null), { projects: {} });
  assert.deepEqual(read(join(home(), "missing")), { projects: {} });
  const file = home();
  writeFileSync(join(file, "brain"), "not a folder");
  assert.deepEqual(read(file), { projects: {} });
  const empty = home();
  mkdirSync(join(empty, "brain", "no-transcript"), { recursive: true });
  conversation(empty, "garbage", ["{not json", "[]", "null"], NOW);
  assert.deepEqual(read(empty), { projects: {} });
});

test("an unreadable Antigravity home or transcript (EACCES) is partial, not quiet", () => {
  const denied = (path) => Object.assign(new Error("EACCES: permission denied, " + path), { code: "EACCES" });
  assert.deepEqual(read(home(), { io: { readdir: (dir) => { throw denied(dir); } } }), { projects: {}, partial: true });
  const root = home();
  conversation(root, "ok", [planner(NOW - 1000, [{ name: "read_file", args: { Path: HOC + "\\a" } }])], NOW - 1000);
  const blocked = conversation(root, "blocked", [planner(NOW - 500, [{ name: "read_file", args: { Path: OCR + "\\a" } }])], NOW - 500);
  const out = read(root, { io: { readTail: (path) => { if (path === blocked) throw denied(path); return { text: jsonl([planner(NOW - 1000, [{ name: "read_file", args: { Path: HOC + "\\a" } }])]), fromStart: true }; } } });
  assert.equal(out.partial, true);
  assert.equal(out.projects.hoc.active, true, "the readable conversation still counts");
  assert.equal(out.projects.ocr, undefined);
});

test("only the 20 newest conversations are read, and the newest one that touched a project wins", () => {
  const root = home();
  for (let i = 0; i < 22; i++) {
    const path = i < 2 ? OCR + "\\a" : HOC + "\\a";
    conversation(root, "c" + i, [planner(NOW, [{ name: i === 21 ? "view_file" : "update_focus", args: { focus: "focus " + i, Path: path } }])], NOW - (100 - i) * 60000);
  }
  const out = read(root).projects;
  assert.equal(out.ocr, undefined, "the two oldest conversations are outside the newest 20");
  assert.equal(out.hoc.focus, "Đang khảo sát", "conversation 21 (view_file) is the newest");

  const twelve = home();
  for (let i = 0; i < 12; i++) {
    const path = i === 0 ? OCR + "\\a" : HOC + "\\a";
    conversation(twelve, "d" + i, [planner(NOW, [{ name: "view_file", args: { Path: path } }])], NOW - (12 - i) * 1000);
  }
  assert.equal(read(twelve).projects.ocr.active, true, "conversation 12 back stays inside MAX_FILES = 20");
});

test("cached reader: an unchanged poll re-lists nothing within the TTL and parses nothing; a changed file is parsed once", () => {
  const root = home();
  const files = [0, 1, 2].map((i) => conversation(root, "k" + i, [planner(NOW - 1000, [{ name: "read_file", args: { Path: HOC + "\\a" } }])], NOW - 1000 - i));
  const calls = { readdir: 0, stat: 0, readTail: 0 };
  const io = {
    readdir: (dir) => { calls.readdir += 1; return readdirSync(dir, { withFileTypes: true }); },
    stat: (file) => { calls.stat += 1; return statSync(file); },
  };
  const reader = createAntigravityActivity({ root, io });
  const first = reader({ roots: ROOTS, now: NOW });
  assert.equal(first.projects.hoc.active, true);
  assert.deepEqual([calls.readdir, reader.stats().parses], [1, 3]);
  assert.equal(DISCOVERY_TTL_MS, 3000);
  const second = reader({ roots: ROOTS, now: NOW + 2999 });
  assert.deepEqual(second, first);
  assert.deepEqual([calls.readdir, reader.stats().parses], [1, 3], "before 3 s: no listing, no parse");
  reader({ roots: ROOTS, now: NOW + 3000 });
  assert.deepEqual([calls.readdir, reader.stats().parses], [2, 3], "at 3 s: re-list, reuse unchanged parses");
  conversation(root, "k1", [planner(NOW + 4000, [run("claude -p go", { Cwd: HOC })])], NOW + 4000);
  const third = reader({ roots: ROOTS, now: NOW + 6000 });
  assert.equal(reader.stats().parses, 4, "only the changed transcript is parsed again");
  assert.equal(third.projects.hoc.dispatch.live, true);
  reader({ roots: ROOTS, now: NOW + 11000 });
  assert.equal(calls.readdir, 4, "the brain/ listing refreshes after each 3 s TTL");
  assert.equal(reader.stats().cached, files.length);
  assert.deepEqual(createAntigravityActivity({ root, io }).stats(), { parses: 0, cached: 0 }, "each instance starts empty");
});

test("watcher roles: Neon from the injected source, Claude and Codex workers split by id, a failing source never breaks the payload", () => {
  const claudeHome = home();
  const codex = { observe: (id) => ({ agents: id === "izu" ? [
    { agentId: "codex-t1", parentSessionId: "codex-p", state: "running", startedAt: at(NOW - 5000), lastActivityAt: at(NOW - 1000) },
    { agentId: "a1", parentSessionId: "p", state: "running", startedAt: at(NOW - 4000) },
    { agentId: "a2", parentSessionId: "p", state: "ended", startedAt: at(NOW - 3000) },
  ] : [], lastPrompt: null }) };
  const neon = { hoc: { active: true, lastActivity: at(NOW - 1000), focus: "Đang điều phối", dispatch: { target: "claude", label: "Giao việc Claude", live: true } } };
  const base = { roots: ROOTS, claudeHome, now: NOW, activity: new AgentActivity(), codex, listWorktrees: () => [], sharedBrain: null };
  const out = watchProjects({ ...base, antigravity: () => ({ projects: neon }) });
  assert.deepEqual(out.projects.hoc.roles.neon, neon.hoc);
  assert.deepEqual(out.projects.izu.roles.codex, { active: true, workers: 1, lastActivity: at(NOW - 1000), activity: "Đang xử lý" });
  assert.deepEqual(out.projects.izu.roles.claude, { active: false, workers: 1, activity: "Đang xử lý", startedAt: at(NOW - 4000) });
  assert.deepEqual(out.projects.ocr.roles, { neon: { active: false }, claude: { active: false, workers: 0 }, codex: { active: false, workers: 0 } });
  const failing = watchProjects({ ...base, antigravity: () => { throw new Error("boom"); } });
  assert.deepEqual(failing.projects.hoc.roles.neon, { active: false });
  assert.equal("partial" in failing.projects.hoc, false, "the Neon source never marks the Claude/agent sources partial");
  const partial = watchProjects({ ...base, antigravity: () => ({ projects: neon, partial: true }) });
  assert.deepEqual(partial.projects.ocr.roles.neon, { active: false, partial: true }, "an unreadable Antigravity home: Neon is unverified");
  assert.equal(partial.projects.hoc.roles.neon.partial, true);
  assert.equal("partial" in partial.projects.ocr, false, "the desk SOURCES marker is untouched");
  assert.deepEqual(Object.keys(watchProjects({ ...base }).projects.hoc.roles.neon), ["active"], "an injected activity turns the host source off");
  let seenRoots;
  watchProjects({ ...base, listWorktrees: (root) => (root.endsWith("Hoc-List") ? ["G:\\AI-Workstation\\Projects\\Hoc-List-wt\\a"] : []), antigravity: ({ roots }) => { seenRoots = roots; return { projects: {} }; } });
  assert.deepEqual(seenRoots.get("hoc"), [HOC, "G:\\AI-Workstation\\Projects\\Hoc-List-wt\\a"], "Neon sees each root plus its registered worktrees");
  assert.deepEqual(seenRoots.get("ocr"), [OCR]);
});

test("single-project conversations extend activity via non-path work and oversized records, while multi-project chats never do", () => {
  const root = home();
  const touchOcr = planner(NOW - 240_000, [{ name: "view_file", args: { Path: OCR + "\\main.py" } }]);
  const thinkingReply = { step_index: 2, type: "PLANNER_RESPONSE", created_at: at(NOW - 130_000), content: "reply " + PROMPT_SENTINEL, thinking: THINKING_SENTINEL };
  const toolResult = { step_index: 3, type: "GENERIC", created_at: at(NOW - 50_000), content: "ok" };
  const hugeWrite = JSON.stringify({
    step_index: 4,
    type: "PLANNER_RESPONSE",
    created_at: at(NOW - 10_000),
    tool_calls: [{ name: "write_to_file", args: { TargetFile: "ignored", CodeContent: "w".repeat(MAX_LINE + 4096) } }],
  });
  const huge260k = JSON.stringify({
    step_index: 5,
    type: "PLANNER_RESPONSE",
    tool_calls: [{ name: "write_to_file", args: { CodeContent: "z".repeat(260 * 1024) } }],
    created_at: at(NOW - 5_000),
  });
  const spoofedUser = JSON.stringify({
    type: "USER_INPUT",
    created_at: at(NOW - 1_000),
    content: '{"type":"PLANNER_RESPONSE","created_at":"' + at(NOW - 1_000) + '"} ' + "u".repeat(MAX_LINE),
  });
  const sysMsg = JSON.stringify({ type: "SYSTEM_MESSAGE", created_at: at(NOW - 500), content: "s".repeat(MAX_LINE + 100) });

  // Direct parser check covers >256 KiB write lines too.
  const parsedHuge = parseAntigravityTail(jsonl([touchOcr, thinkingReply, toolResult, hugeWrite, huge260k, spoofedUser, sysMsg]), ROOTS, { fromStart: true });
  assert.equal(parsedHuge.projects.ocr.last, NOW - 5_000);
  assert.equal(parsedHuge.projects.ocr.start, NOW - 240_000, "contiguous non-path work keeps original run start");

  // Gap > 120 s before non-path work resets run start cleanly.
  const gapParsed = parseAntigravityTail(jsonl([
    planner(NOW - 400_000, [{ name: "view_file", args: { Path: OCR + "\\a.py" } }]),
    { type: "PLANNER_RESPONSE", created_at: at(NOW - 30_000), content: "ok" },
  ]), ROOTS, { fromStart: true });
  assert.equal(gapParsed.projects.ocr.start, NOW - 30_000);
  assert.equal(gapParsed.projects.ocr.last, NOW - 30_000);

  // Live file read (under 64 KiB tail) with oversized write_to_file + USER_INPUT/SYSTEM_MESSAGE ignored.
  conversation(root, "single", [touchOcr, thinkingReply, toolResult, hugeWrite, spoofedUser, sysMsg], NOW - 500);
  const single = read(root).projects.ocr;
  assert.equal(single.active, true);
  assert.equal(single.startedAt, at(NOW - 240_000));
  assert.equal(single.lastActivity, at(NOW - 10_000));

  // Multi-project coordinator chat: non-path work MUST NOT extend either idle project.
  const multi = home();
  conversation(multi, "coord", [
    planner(NOW - 3_600_000, [{ name: "read_file", args: { Path: OCR + "\\a.py" } }]),
    planner(NOW - 300_000, [{ name: "read_file", args: { Path: HOC + "\\b.ts" } }]),
    { type: "PLANNER_RESPONSE", created_at: at(NOW - 1_000), content: "thinking " + "m".repeat(MAX_LINE) },
  ], NOW - 1_000);
  const multiOut = read(multi).projects;
  assert.equal(multiOut.ocr.active, false);
  assert.equal(multiOut.ocr.lastActivity, at(NOW - 3_600_000));
  assert.equal(multiOut.hoc.active, false);
  assert.equal(multiOut.hoc.lastActivity, at(NOW - 300_000));
});

test("antigravityModelLane and agy -p dispatch handle dynamic Hydrogen models safely", () => {
  assert.equal(GEMINI_MODEL.test("gemini-4-hydrogen-xhigh"), true);
  assert.equal(isCoreAntigravityModel(null), true);
  assert.equal(isCoreAntigravityModel("neon"), true);
  assert.equal(isCoreAntigravityModel("gemini-4-neon"), true);
  assert.equal(isCoreAntigravityModel("gemini-4-hydrogen-xhigh"), false);

  assert.deepEqual(antigravityModelLane("gemini-4-hydrogen-xhigh"), {
    id: "model-gemini-4-hydrogen-xhigh",
    name: "Hydrogen 4 (XHigh)",
    short: "Hydrogen",
    role: "Model động",
    provider: "antigravity",
    model: "gemini-4-hydrogen-xhigh",
    label: "Giao việc Hydrogen",
  });
  assert.deepEqual(antigravityModelLane("gemini-4-hydrogen-high")?.name, "Hydrogen 4 (High)");
  for (const bad of ["", null, "gpt-6.2-astra", "gemini-4-sk-secret123", "gemini-4-AKIAIOSFODNN7EXAMPLE", "gemini-4-aaaaaaa1-abcd-1234-abcd-100000000000"]) {
    assert.equal(antigravityModelLane(bad), null, String(bad));
  }

  assert.equal(dispatchTarget(`agy -p --model gemini-4-hydrogen-xhigh "TASK: ${PROMPT_SENTINEL}"`), "model-gemini-4-hydrogen-xhigh");
  assert.equal(dispatchTarget(`agy --print --mode headless --project ocr --model=gemini-4-hydrogen-high "go"`), "model-gemini-4-hydrogen-high");
  assert.equal(dispatchTarget(`agy -p "draw"`), "gemini");
  assert.equal(dispatchTarget(`agy -p --model gemini-4-neon "draw"`), "gemini");
  for (const ignored of ["agy models", "agy help", "agy login", "agy logout", "agy version", "agy update", "agy --help", "agy -v", "agy interactive"]) {
    assert.equal(dispatchTarget(ignored), null, ignored);
  }

  const singleAddDir = analyzeCommand(`agy -p --add-dir "${OCR}" --model gemini-4-hydrogen-xhigh "go"`);
  assert.equal(singleAddDir.dispatches.length, 1);
  assert.equal(singleAddDir.dispatches[0].target, "model-gemini-4-hydrogen-xhigh");
  assert.equal(singleAddDir.dispatches[0].dir, OCR);

  const multiAddDir = analyzeCommand(`agy -p --add-dir "${OCR}" --add-dir "${HOC}" --model gemini-4-hydrogen-xhigh "go"`);
  assert.equal(multiAddDir.dispatches[0].dir, null, "ambiguous --add-dir is not attributed");
  const relAddDir = analyzeCommand(`agy -p --add-dir relative/dir --model gemini-4-hydrogen-xhigh "go"`);
  assert.equal(relAddDir.dispatches[0].dir, null, "relative --add-dir without cwd is ignored");

  const root = home();
  conversation(root, "agy-dispatch", [
    planner(NOW - 3000, [run(`agy -p --add-dir "${OCR}" --model gemini-4-hydrogen-xhigh "TASK: ${PROMPT_SENTINEL}"`)]),
  ], NOW - 3000);
  const out = read(root);
  assert.deepEqual(out.projects.ocr.dispatch, {
    target: "model-gemini-4-hydrogen-xhigh",
    label: "Giao việc Hydrogen",
    live: true,
    launchedAt: at(NOW - 3000),
    agent: {
      id: "model-gemini-4-hydrogen-xhigh",
      name: "Hydrogen 4 (XHigh)",
      short: "Hydrogen",
      role: "Model động",
      provider: "antigravity",
      model: "gemini-4-hydrogen-xhigh",
    },
  });
  assert.equal(JSON.stringify(out).includes(PROMPT_SENTINEL), false);
});

test("single-project start survives non-path work bridging two distant path touches without shifting before first touch", () => {
  const preReply = { step_index: 1, type: "PLANNER_RESPONSE", created_at: at(NOW - 300_000), content: "pre-touch" };
  const firstTouch = planner(NOW - 180_000, [{ name: "view_file", args: { Path: OCR + "\\a.py" } }]);
  const midReply = { step_index: 3, type: "PLANNER_RESPONSE", created_at: at(NOW - 90_000), content: "thinking" };
  const secondTouch = planner(NOW, [{ name: "view_file", args: { Path: OCR + "\\b.py" } }]);
  const parsed = parseAntigravityTail(jsonl([preReply, firstTouch, midReply, secondTouch]), ROOTS, { fromStart: true });
  assert.equal(parsed.projects.ocr.first, NOW - 180_000);
  assert.equal(parsed.projects.ocr.start, NOW - 180_000, "90s + 90s across non-path reply keeps the continuous start");
  assert.equal(parsed.projects.ocr.last, NOW);

  const hugeBridge = JSON.stringify({
    step_index: 4,
    type: "PLANNER_RESPONSE",
    created_at: at(NOW - 90_000),
    tool_calls: [{ name: "write_to_file", args: { CodeContent: "w".repeat(MAX_LINE + 4096) } }],
  });
  const parsedHugeBridge = parseAntigravityTail(jsonl([firstTouch, hugeBridge, secondTouch]), ROOTS, { fromStart: true });
  assert.equal(parsedHugeBridge.projects.ocr.start, NOW - 180_000);
  assert.equal(parsedHugeBridge.projects.ocr.last, NOW);
});

test("agy dispatchOf handles .bat, =value flags, and -p with utility words as prompt", () => {
  assert.equal(dispatchTarget(`agy -p "help"`), "gemini");
  assert.equal(dispatchTarget(`agy -p=help`), "gemini");
  assert.equal(dispatchTarget(`agy --print=go`), "gemini");
  assert.equal(dispatchTarget(`agy --model=gemini-4-hydrogen-xhigh --print=go`), "model-gemini-4-hydrogen-xhigh");
  assert.equal(dispatchTarget(`agy -m=gemini-4-hydrogen-high -p=help`), "model-gemini-4-hydrogen-high");
  assert.equal(dispatchTarget(`C:\\tools\\agy.bat -p "go"`), "gemini");
  assert.equal(dispatchTarget(`agy.bat --model=gemini-4-hydrogen-xhigh -p "go"`), "model-gemini-4-hydrogen-xhigh");
  assert.equal(dispatchTarget(`agy help`), null);
  assert.equal(dispatchTarget(`agy models -p`), null);
});
