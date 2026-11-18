import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { projectRoots } from "../cli-bridge.mjs";
import { execFileSync } from "node:child_process";
import { officeSnapshot } from "../src/office-snapshot.ts";
import { parseTranscriptTail, parseWorktreeList, pathIdentity, sessionWatch, watchProjects, watchRoots } from "../session-watch.mjs";

// Synthetic fixtures only; every test injects its own claudeHome under os.tmpdir().
const iso = (ms) => new Date(ms).toISOString();
const line = (record) => JSON.stringify(record) + "\n";
const projectDir = (home, root) => join(home, "projects", root.replace(/[^a-z0-9_-]/gi, "-"));

const FIXTURE_ROOTS = new Map([
  ["lora", "lora-project"],
  ["hoc", "hoc-project"],
  ["auto", "auto-project"],
]);

const SESSION = "10000000-0000-4000-8000-000000000001";

function assistant(command, { id, name = "Bash", at }) {
  return {
    type: "assistant",
    timestamp: iso(at),
    cwd: "C:\\fixture",
    sessionId: SESSION,
    version: "2.1.321",
    message: { content: [{ type: "tool_use", id, name, input: { command, description: "delegate" } }] },
  };
}

function result(toolUseId, { at, isError = false, interrupted = false } = {}) {
  return {
    type: "user",
    timestamp: iso(at),
    cwd: "C:\\fixture",
    sessionId: SESSION,
    version: "2.1.321",
    message: { content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: isError }] },
    toolUseResult: { stdout: "STDOUT_SENTINEL", stderr: "", interrupted },
  };
}

function writeTranscript(home, root, records, mtimeMs) {
  const dir = projectDir(home, root);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "session.jsonl");
  writeFileSync(file, records.map(line).join(""));
  if (mtimeMs !== undefined) {
    const t = new Date(mtimeMs);
    utimesSync(file, t, t);
  }
  return file;
}

test("projectRoots exposes the allowlist unchanged", () => {
  assert.deepEqual([...projectRoots], [
    ["lora", "G:\\AI-Workstation\\Projects\\LoRA"],
    ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
    ["auto", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot"],
  ]);
});

test("A1: a fresh transcript marks only its own project active, then goes idle", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-a1-"));
  const now = Date.now();
  const file = writeTranscript(home, "lora-project", [assistant("git status", { id: "x", at: now })], now);
  const active = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });
  assert.equal(active.projects.lora.claude.active, true);
  assert.equal(active.projects.lora.claude.sessions, 1);
  assert.equal(active.projects.hoc.claude.active, false);
  assert.equal(active.projects.auto.claude.active, false);

  utimesSync(file, new Date(now - 120001), new Date(now - 120001));
  const idle = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });
  assert.equal(idle.projects.lora.claude.active, false);
});

test("A2: delegation targets, running/ended, TASK labels, redaction and length cap", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-a2-"));
  const now = Date.now();
  const secret = "sk-live-0123456789abcdef0123456789abcdef";
  const longLabel = "word ".repeat(60).trim();

  const solCommand = 'codex exec --json -m gpt-6.1-sol "\\nTASK: Xây dựng trainer LoRA\\nCANARY_PROMPT_BODY token=' + secret + '"';
  const ds1Command = 'opencode run --standalone --agent build "\nTASK: Chạy DeepSeek\nđọc code"';
  const gem1Command = 'agy "\nTASK: Vẽ hình minh hoạ\nmột con diều xanh"';
  const ds2Command = '& "C:\\apps\\opencode-cli.exe" run "\nTASK: Chạy Pro\ndeepseek pro task"';
  const longCommand = 'codex exec -m gpt-6.1-sol "\nTASK: ' + longLabel + '\nbody"';
  const redactCommand = 'opencode run "\nTASK: dùng secret ' + secret + '\nbody"';

  const records = [
    assistant(solCommand, { id: "sol1", at: now }),
    assistant(ds1Command, { id: "ds1", at: now + 1 }),
    result("ds1", { at: now + 2 }),
    assistant(gem1Command, { id: "gem1", at: now + 3 }),
    result("gem1", { at: now + 4, interrupted: true }),
    assistant(ds2Command, { id: "ds2", name: "PowerShell", at: now + 5 }),
    result("ds2", { at: now + 6 }),
    assistant(longCommand, { id: "long1", at: now + 7 }),
    assistant(redactCommand, { id: "redact1", at: now + 8 }),
  ];
  writeTranscript(home, "lora-project", records, now + 8);
  const observed = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: now + 8 });
  const delegations = observed.projects.lora.delegations;
  const byId = (id) => delegations.find((d) => d.id === id);

  assert.equal(byId("sol1").target, "sol");
  assert.equal(byId("sol1").label, "Xây dựng trainer LoRA");
  assert.equal(byId("sol1").state, "running");
  assert.equal("ok" in byId("sol1"), false);

  assert.equal(byId("ds1").target, "deepseek");
  assert.equal(byId("ds1").label, "Chạy DeepSeek");
  assert.equal(byId("ds1").state, "ended");
  assert.equal(byId("ds1").ok, true);

  assert.equal(byId("gem1").target, "gemini");
  assert.equal(byId("gem1").label, "Vẽ hình minh hoạ");
  assert.equal(byId("gem1").state, "ended");
  assert.equal(byId("gem1").ok, false);

  assert.equal(byId("ds2").target, "deepseek");
  assert.equal(byId("ds2").state, "ended");
  assert.equal(byId("ds2").ok, true);

  assert.equal(byId("long1").label.length, 80);
  assert.ok(byId("long1").label.endsWith("…"));

  assert.equal(byId("redact1").label, "dùng secret [đã ẩn]");

  const payload = JSON.stringify(observed);
  assert.equal(payload.includes("CANARY_PROMPT_BODY"), false);
  assert.equal(payload.includes(secret), false);
  assert.equal(payload.includes("STDOUT_SENTINEL"), false);
});

test("A3: two simultaneous sessions in two projects show independent delegations", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-a3-"));
  const now = Date.now();
  writeTranscript(home, "lora-project", [assistant('codex exec "\nTASK: LoRA\nbody"', { id: "sol-lora", at: now })], now);
  writeTranscript(home, "hoc-project", [assistant('opencode run "\nTASK: Hốc\nbody"', { id: "ds-hoc", at: now })], now);
  const observed = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });

  assert.equal(observed.projects.lora.claude.active, true);
  assert.equal(observed.projects.hoc.claude.active, true);
  assert.equal(observed.projects.auto.claude.active, false);
  assert.equal(observed.projects.lora.delegations[0].target, "sol");
  assert.equal(observed.projects.lora.delegations[0].id, "sol-lora");
  assert.equal(observed.projects.hoc.delegations[0].target, "deepseek");
  assert.equal(observed.projects.hoc.delegations[0].id, "ds-hoc");
});

test("parseTranscriptTail drops the first line only when not fromStart", () => {
  const now = Date.now();
  const first = line(assistant('codex exec "\nTASK: first\nbody"', { id: "first", at: now }));
  const second = line(assistant('opencode run "\nTASK: second\nbody"', { id: "second", at: now + 1 }));
  const text = first + second;
  assert.deepEqual(parseTranscriptTail(text, { fromStart: false }).delegations.map((d) => d.id), ["second"]);
  assert.deepEqual(parseTranscriptTail(text, { fromStart: true }).delegations.map((d) => d.id), ["second", "first"]);
  assert.equal(parseTranscriptTail("", { fromStart: true }).delegations.length, 0);
  assert.equal(parseTranscriptTail("not json\n", { fromStart: true }).delegations.length, 0);
});

test("a running delegation in a now-idle session is reported ended without ok", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-idle-"));
  const now = Date.now();
  writeTranscript(home, "lora-project", [
    assistant('codex exec "\nTASK: đang chạy\nbody"', { id: "run1", at: now - 180000 }),
  ], now - 180000);
  const observed = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });
  assert.equal(observed.projects.lora.claude.active, false);
  const run = observed.projects.lora.delegations.find((d) => d.id === "run1");
  assert.equal(run.state, "ended");
  assert.equal("ok" in run, false);
});

test("A5: huge files are tail-read only, and malformed/missing/unreadable inputs never throw", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-a5-"));
  const now = Date.now();

  // Malformed and blank lines are ignored; api-request-blob never duplicates a delegation.
  const malformedDir = projectDir(home, "hoc-project");
  mkdirSync(malformedDir, { recursive: true });
  const malformed = join(malformedDir, "session.jsonl");
  writeFileSync(malformed, [
    "{ not json",
    "",
    JSON.stringify(assistant('codex exec "\nTASK: ok\nbody"', { id: "ok", at: now })),
    JSON.stringify({ type: "api-request-blob", timestamp: iso(now), message: { content: [{ type: "tool_use", id: "dup", name: "Bash", input: { command: "codex exec -m gpt-6.1-sol" } }] } }),
    JSON.stringify(assistant('codex exec "\nTASK: dup\nbody"', { id: "dup", at: now + 1 })),
    '{"type": "assistant"',
  ].join("\n") + "\n");
  utimesSync(malformed, new Date(now), new Date(now));
  const hoc = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now }).projects.hoc;
  assert.equal(hoc.claude.active, true);
  assert.equal(hoc.delegations.filter((d) => d.id === "dup").length, 1);
  assert.equal(hoc.delegations.find((d) => d.id === "ok").target, "sol");

  // 2 MiB file: only the last 256 KiB is read, so an early delegation is never seen.
  const loraDir = projectDir(home, "lora-project");
  mkdirSync(loraDir, { recursive: true });
  const big = join(loraDir, "big.jsonl");
  const head = line(assistant("echo head", { id: "head", at: now }));
  const early = line(assistant('codex exec "\nTASK: early\nbody"', { id: "early", at: now + 1 }));
  const late = line(assistant('opencode run "\nTASK: late\nbody"', { id: "late", at: now + 2 }));
  const filler = Buffer.alloc(2 * 1024 * 1024, 0x61); // 2 MiB of garbage, no newline
  writeFileSync(big, Buffer.concat([Buffer.from(head), Buffer.from(early), filler, Buffer.from("\n"), Buffer.from(late)]));
  utimesSync(big, new Date(now + 2), new Date(now + 2));
  const lora = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: now + 2 }).projects.lora;
  assert.equal(lora.claude.active, true);
  assert.equal(lora.delegations.find((d) => d.id === "early"), undefined);
  assert.equal(lora.delegations.find((d) => d.id === "late").target, "deepseek");

  // Empty dir, missing dir and a file where a directory is expected all stay sane.
  mkdirSync(projectDir(home, "auto-project"), { recursive: true });
  const empty = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });
  assert.deepEqual(empty.projects.auto, { claude: { active: false, lastActivity: null, sessions: 0 }, delegations: [], agents: [], lastPrompt: null });

  const homeMissing = mkdtempSync(join(tmpdir(), "izu-watch-a5-missing-"));
  const missing = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: homeMissing, now });
  assert.deepEqual(missing.projects.lora, { claude: { active: false, lastActivity: null, sessions: 0 }, delegations: [], agents: [], lastPrompt: null });

  const homeFile = mkdtempSync(join(tmpdir(), "izu-watch-a5-file-"));
  mkdirSync(join(homeFile, "projects"));
  writeFileSync(projectDir(homeFile, "hoc-project"), "not a directory"); // a file where the hoc directory should be
  const unreadable = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: homeFile, now });
  // A directory we could not look at is not an empty project: the zero is marked unverified.
  assert.deepEqual(unreadable.projects.hoc, { claude: { active: false, lastActivity: null, sessions: 0 }, delegations: [], agents: [], lastPrompt: null, partial: ["agents", "transcripts"] });
});

function middleware(options) {
  let handler;
  sessionWatch(options).configureServer({ middlewares: { use: (_, callback) => { handler = callback; } } });
  return ({ method = "GET", url = "/", host = "127.0.0.1:4173", origin = "http://127.0.0.1:4173",
    remoteAddress = "127.0.0.1", omitOrigin = false } = {}) => new Promise((resolve) => {
    const headers = { host };
    if (!omitOrigin && origin !== undefined) headers.origin = origin;
    const request = Object.assign(Readable.from([]), { url, method, socket: { remoteAddress }, headers });
    let code;
    handler(request, {
      writeHead: (status) => { code = status; },
      end: (payload) => { resolve({ code, response: payload === undefined ? null : JSON.parse(payload) }); },
    });
  });
}

test("watch middleware is loopback-only, GET-only and exact-host/origin", async () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-mw-"));
  const now = Date.now();
  writeTranscript(home, "lora-project", [assistant("git status", { id: "mw", at: now })], now);
  const call = middleware({ roots: FIXTURE_ROOTS, claudeHome: home, now });

  const ok = await call();
  assert.equal(ok.code, 200);
  assert.deepEqual(Object.keys(ok.response.projects), ["lora", "hoc", "auto"]);
  assert.equal(typeof ok.response.observedAt, "string");

  const noOrigin = await call({ omitOrigin: true });
  assert.equal(noOrigin.code, 200);

  assert.equal((await call({ method: "POST" })).code, 403);
  assert.equal((await call({ host: "localhost:4173" })).code, 403);
  assert.equal((await call({ origin: "http://evil.example" })).code, 403);
  assert.equal((await call({ remoteAddress: "192.168.1.10" })).code, 403);
  assert.equal((await call({ url: "/other" })).code, 404);
  assert.equal((await call({ url: "/" })).code, 200);
});

test("real-world command shapes: shell variables, compound commands, wrappers; heredoc bodies and look-alikes are not delegations", () => {
  const at = 1_000_000;
  const cases = [
    ['OC="C:/Users/x/AppData/ai.opencode.desktop/resources/opencode-cli.exe"; cd "G:/p" && "$OC" run --standalone --agent build -m m "go"', "deepseek"],
    ['cd "G:/p" && OC=/opt/opencode && "$OC" run -m x "go"', "deepseek"],
    ['$oc = "C:\\tools\\opencode-cli.exe"; & $oc run --agent build "go"', "deepseek"],
    ['cd G:/p && timeout 600 opencode run -m x "go"', "deepseek"],
    ['cd /p && codex exec --sandbox read-only "go"', "sol"],
    ['agy -p "draw"', "gemini"],
    ['git status && codex exec "go" | tee out.log', "sol"],
    ['cat > c.md <<\'EOF\'\nopencode run fake\nEOF\ngit status', undefined],
    ['echo codex exec is a command', undefined],
    ['grep -rn "opencode run" docs', undefined],
    ['ls agyfile', undefined],
  ];
  const records = cases.flatMap(([command], index) => [assistant(command, { id: "t" + index, at: at + index })]);
  const parsed = parseTranscriptTail(records.map(line).join(""), { fromStart: true });
  const byId = new Map(parsed.delegations.map((d) => [d.id, d.target]));
  cases.forEach(([command, target], index) => assert.equal(byId.get("t" + index), target, command));
});

test("Izu Office is watched (hub room) but the runner allowlist stays three roots; its transcript dir matches the real folder name", () => {
  assert.deepEqual([...watchRoots.keys()], ["lora", "hoc", "auto", "izu"]);
  assert.equal(watchRoots.get("izu"), "G:\\AI-Workstation\\Izu Office");
  assert.deepEqual([...projectRoots.keys()], ["lora", "hoc", "auto"]);
  assert.equal(watchRoots.get("izu").replace(/[^a-z0-9_-]/gi, "-"), "G--AI-Workstation-Izu-Office");
  const observed = watchProjects({ claudeHome: mkdtempSync(join(tmpdir(), "izu-watch-izu-")) });
  assert.deepEqual(Object.keys(observed.projects), ["lora", "hoc", "auto", "izu"]);
});

// ---- Registered Git worktree support (synthetic fixtures; no real transcripts) ----
const sidecar = (home, path, name, records, mtimeMs) => {
  const dir = projectDir(home, path);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, records.map(line).join(""));
  const t = new Date(mtimeMs);
  utimesSync(file, t, t);
  return file;
};
const touch = (at) => [assistant("echo hi", { id: "t", at })];
const NOW = Date.parse("2026-11-13T03:00:00.000Z");
const registered = (map) => (root) => map[root] ?? [];

test("W1: root-only behaviour is unchanged when no worktree is registered", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, "lora-project", "a.jsonl", touch(NOW), NOW - 5000);
  const out = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, listWorktrees: () => [] });
  assert.equal(out.projects.lora.claude.active, true);
  assert.equal(out.projects.hoc.claude.active, false);
});

test("W2/W3: a registered worktree counts for its owner only; unregistered lookalikes are excluded", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, "wt/lora-feature", "a.jsonl", touch(NOW), NOW - 3000);
  sidecar(home, "lora-project-lookalike", "b.jsonl", touch(NOW), NOW - 1000); // prefix lookalike, not registered
  sidecar(home, "wt/hoc-other", "c.jsonl", touch(NOW), NOW - 1000); // registered for hoc only
  const out = watchProjects({
    roots: FIXTURE_ROOTS, claudeHome: home, now: NOW,
    listWorktrees: registered({ "lora-project": ["wt/lora-feature"], "hoc-project": ["wt/hoc-other"] }),
  });
  assert.equal(out.projects.lora.claude.sessions, 1);
  assert.equal(out.projects.lora.claude.active, true);
  assert.equal(out.projects.hoc.claude.sessions, 1);
  assert.equal(out.projects.auto.claude.active, false);
  assert.equal(out.projects.auto.claude.sessions, 0);
});

test("W4: worktree activity expires after the 120 s window", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, "wt/lora-feature", "a.jsonl", touch(NOW), NOW - 119000);
  const opts = { roots: FIXTURE_ROOTS, claudeHome: home, listWorktrees: registered({ "lora-project": ["wt/lora-feature"] }) };
  assert.equal(watchProjects({ ...opts, now: NOW }).projects.lora.claude.active, true);
  assert.equal(watchProjects({ ...opts, now: NOW + 3000 }).projects.lora.claude.active, false);
});

test("W5: the five-transcript cap is applied across root and worktrees, newest first, no duplicates", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  for (let i = 0; i < 4; i++) sidecar(home, "lora-project", `r${i}.jsonl`, touch(NOW), NOW - 600000 - i * 1000);
  for (let i = 0; i < 4; i++) sidecar(home, "wt/lora-feature", `w${i}.jsonl`, touch(NOW), NOW - 300000 - i * 1000);
  sidecar(home, "wt/lora-feature", "fresh.jsonl", touch(NOW), NOW - 1000);
  const out = watchProjects({
    roots: FIXTURE_ROOTS, claudeHome: home, now: NOW,
    // The root listed again and a duplicate worktree entry must not double count.
    listWorktrees: registered({ "lora-project": ["lora-project", "wt/lora-feature", "wt/lora-feature"] }),
  });
  assert.equal(out.projects.lora.claude.sessions, 5);
  assert.equal(out.projects.lora.claude.active, true);
  assert.equal(out.projects.lora.claude.lastActivity, iso(NOW - 1000));
});

test("W6: discovery failure keeps root detection; missing or invalid worktree entries are ignored", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, "lora-project", "a.jsonl", touch(NOW), NOW - 2000);
  const throwing = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, listWorktrees: () => { throw new Error("git gone"); } });
  assert.equal(throwing.projects.lora.claude.active, true);
  const junk = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, listWorktrees: () => ["", null, 7, "wt/does-not-exist"] });
  assert.equal(junk.projects.lora.claude.active, true);
  assert.equal(junk.projects.lora.claude.sessions, 1);
  const notArray = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, listWorktrees: () => "oops" });
  assert.equal(notArray.projects.lora.claude.active, true);
});

test("W7: parseWorktreeList parses NUL-delimited -z output: spaces, non-ASCII, newlines, prunable skipped", () => {
  const out = [
    "worktree G:/AI-Workstation/Izu Office", "HEAD abc", "branch refs/heads/main", "",
    "worktree G:/AI-Workstation/Worktrees/Claude/Izu Office/wt-a", "HEAD def", "detached", "",
    "worktree G:/Dự án/wt-é日本", "HEAD 456", "detached", "",
    "worktree G:/odd/with\nnewline", "HEAD 789", "detached", "",
    "worktree G:/gone/wt-b", "HEAD 123", "detached", "prunable gitdir file points to non-existent location", "",
  ].join("\0");
  assert.deepEqual(parseWorktreeList(out), [
    "G:/AI-Workstation/Izu Office",
    "G:/AI-Workstation/Worktrees/Claude/Izu Office/wt-a",
    "G:/Dự án/wt-é日本",
    "G:/odd/with\nnewline",
  ]);
  assert.deepEqual(parseWorktreeList(""), []);
  // Windows path equivalence: backslash and forward-slash spellings map to one transcript folder.
  assert.equal(projectDir("h", "G:/AI-Workstation/Izu Office/wt"), projectDir("h", "G:\\AI-Workstation\\Izu Office\\wt"));
});

test("W7b: a root and its forward-slash spelling from Git are one directory", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  const root = "G:\\Fixture Root\\Proj";
  sidecar(home, root, "a.jsonl", touch(NOW), NOW - 2000);
  const out = watchProjects({ roots: new Map([["lora", root]]), claudeHome: home, now: NOW, listWorktrees: () => ["G:/Fixture Root/Proj"] });
  assert.equal(out.projects.lora.claude.sessions, 1);
});

test("W8: worktree delegations keep parsing and confidentiality rules", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  const secretCmd = 'codex exec "TASK: audit token=SECRETVALUE123"\n';
  sidecar(home, "wt/lora-feature", "a.jsonl", [assistant(secretCmd, { id: "d1", at: NOW - 4000 })], NOW - 3000);
  const out = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, listWorktrees: registered({ "lora-project": ["wt/lora-feature"] }) });
  const [d] = out.projects.lora.delegations;
  assert.equal(d.target, "sol");
  assert.equal(d.state, "running");
  assert.doesNotMatch(JSON.stringify(out), /SECRETVALUE123|wt[\\/]lora-feature|codex exec/);
});

// Only genuinely missing prerequisites (no git, or git older than 2.36 which lacks
// `worktree list -z`) skip W9, with the reason reported; any other failure fails the test.
function gitPrerequisite() {
  let version;
  try {
    version = execFileSync("git", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return { skip: "git executable not available" };
  }
  const match = version.match(/(\d+)\.(\d+)/);
  if (!match) return { skip: `unrecognised git version output (${version.trim().slice(0, 40)})` };
  const [major, minor] = [Number(match[1]), Number(match[2])];
  if (major < 2 || (major === 2 && minor < 36)) return { skip: `git ${major}.${minor} lacks 'worktree list -z' (needs 2.36+)` };
  return { skip: null };
}

test("W9: real git -z discovery finds a registered worktree with spaces and non-ASCII (temp repo)", (t) => {
  const prerequisite = gitPrerequisite();
  if (prerequisite.skip) {
    t.skip(prerequisite.skip);
    return;
  }
  const base = mkdtempSync(join(tmpdir(), "izu wt git-"));
  const repo = join(base, "main repo");
  const wt = join(base, "linked wt é日本");
  const git = (...args) => execFileSync("git", args, { cwd: base, stdio: ["ignore", "ignore", "pipe"] });
  mkdirSync(repo);
  // Setup failures are real failures: no catch here.
  git("-C", repo, "init", "-q");
  git("-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "x");
  git("-C", repo, "worktree", "add", "-q", "--detach", wt);
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, wt, "a.jsonl", touch(NOW), NOW - 2000);
  const out = watchProjects({ roots: new Map([["lora", repo]]), claudeHome: home, now: NOW });
  assert.equal(out.projects.lora.claude.sessions, 1);
  assert.equal(out.projects.lora.claude.active, true);
  const none = watchProjects({ roots: new Map([["hoc", join(base, "nowhere")]]), claudeHome: home, now: NOW });
  assert.equal(none.projects.hoc.claude.active, false);
});

test("W10: case-only aliases are one identity on Windows and do not consume session slots", () => {
  assert.equal(pathIdentity("C:\\Proj\\A", true), pathIdentity("c:\\proj\\a", true));
  assert.notEqual(pathIdentity("C:\\Proj\\A", false), pathIdentity("c:\\proj\\a", false));
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  for (let i = 0; i < 3; i++) sidecar(home, "lora-project", `r${i}.jsonl`, touch(NOW), NOW - 1000 - i * 1000);
  // The same folder reached through a case-only alias (same files on a case-insensitive FS).
  const out = watchProjects({
    roots: FIXTURE_ROOTS, claudeHome: home, now: NOW, caseInsensitive: true,
    listWorktrees: registered({ "lora-project": ["LORA-PROJECT", "Lora-Project"] }),
  });
  assert.equal(out.projects.lora.claude.sessions, 3);
});

test("W10b: case-sensitive mode keeps case-different directories distinct", (t) => {
  const home = mkdtempSync(join(tmpdir(), "izu-wt-"));
  sidecar(home, "case-proj", "a.jsonl", touch(NOW), NOW - 1000);
  const probe = join(home, "projects", "CASE-PROJ");
  mkdirSync(probe, { recursive: true });
  if (readdirSync(join(home, "projects", "case-proj")).length === 0 || readdirSync(probe).length !== 0) {
    t.skip("file system is case-insensitive: case-different directories cannot coexist");
    return;
  }
  sidecar(home, "CASE-PROJ", "b.jsonl", touch(NOW), NOW - 2000);
  const out = watchProjects({
    roots: new Map([["lora", "case-proj"]]), claudeHome: home, now: NOW, caseInsensitive: false,
    listWorktrees: registered({ "case-proj": ["CASE-PROJ"] }),
  });
  assert.equal(out.projects.lora.claude.sessions, 2);
});

test("R1: a project with no prior sessions is genuinely empty and carries no partial marker", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-r1-"));
  mkdirSync(projectDir(home, "auto-project"), { recursive: true }); // exists, no transcripts
  const out = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: Date.now() }); // lora and hoc: no directory at all
  for (const id of ["lora", "hoc", "auto"]) assert.equal("partial" in out.projects[id], false, id + " is healthy");
  const desks = officeSnapshot(out, 0).desks;
  for (const id of ["lora", "hoc", "auto"]) {
    assert.deepEqual(desks[id], { state: "quiet", recent: false, workers: 0, delegations: 0 }, id + " is a verified quiet zero");
  }
});

test("R2: a read failure marks the source partial and can never produce a verified zero", () => {
  const home = mkdtempSync(join(tmpdir(), "izu-watch-r2-"));
  mkdirSync(join(home, "projects"));
  writeFileSync(projectDir(home, "lora-project"), "not a directory"); // the lora transcript directory is unreadable (ENOTDIR)
  const out = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now: Date.now() });
  assert.deepEqual(out.projects.lora.partial, ["agents", "transcripts"], "undiscovered transcripts also hide their subagents");
  assert.equal("partial" in out.projects.hoc, false, "a missing directory elsewhere is just empty");
  const lora = officeSnapshot(out, 0).desks.lora;
  assert.equal(lora.state, "partial");
  assert.equal(lora.delegations, null, "unknown, not 0");
  assert.deepEqual(lora.partial, { agents: true, transcripts: true });
  assert.equal(lora.workers, null, "unknown, not 0");

  // The agent source throwing is the other way a zero used to be invented.
  const broken = { epoch: "abcdef012345", cursor: () => 0, eventsSince: () => [], observe: () => { throw new Error("disk gone"); } };
  const agents = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: mkdtempSync(join(tmpdir(), "izu-watch-r2b-")), now: Date.now(), activity: broken });
  assert.deepEqual(agents.projects.hoc.partial, ["agents"]);
  const hoc = officeSnapshot(agents, 0).desks.hoc;
  assert.equal(hoc.state, "partial");
  assert.equal(hoc.workers, null, "unknown, not 0");
  assert.equal(hoc.delegations, 0, "the healthy transcript source still verifies its own zero");
});

test("R3: a running worker from a healthy source stays visible while another source or room fails", () => {
  const now = Date.now();
  const home = mkdtempSync(join(tmpdir(), "izu-watch-r3-"));
  writeTranscript(home, "lora-project", [assistant('codex exec "\nTASK: build\nbody"', { id: "live", at: now })], now);
  const hocPath = projectDir(home, "hoc-project");
  mkdirSync(join(home, "projects"), { recursive: true });
  writeFileSync(hocPath, "a file where the hoc directory should be"); // hoc alone is unreadable
  const out = watchProjects({ roots: FIXTURE_ROOTS, claudeHome: home, now });
  assert.equal("partial" in out.projects.lora, false, "lora is healthy");
  assert.deepEqual(out.projects.hoc.partial, ["agents", "transcripts"]);
  const desks = officeSnapshot(out, 0).desks;
  assert.equal(desks.lora.state, "running");
  assert.equal(desks.lora.delegations, 1);
  assert.equal(desks.hoc.state, "partial");
  assert.equal(desks.auto.state, "quiet", "another healthy room keeps updating");

  // Same project, two sources: a running agent survives the transcript source failing.
  const payload = { observedAt: new Date(now).toISOString(), projects: {
    lora: { claude: { active: false }, agents: [{ state: "running" }], delegations: [], partial: ["transcripts"] },
    hoc: { claude: { active: false }, agents: [], delegations: [] },
    auto: { claude: { active: false }, agents: [], delegations: [] },
  } };
  const mixed = officeSnapshot(payload, 0).desks;
  assert.equal(mixed.lora.state, "running");
  assert.equal(mixed.lora.workers, 1, "the healthy source count is kept");
  assert.equal(mixed.lora.delegations, null, "the failed source count is unknown");
  assert.equal(mixed.hoc.state, "quiet");
});