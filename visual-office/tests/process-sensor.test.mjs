import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { classifyProcesses, createProcessSensor } from "../process-sensor.mjs";

const ROOT = String.raw`G:\fixture\Izu Office`;
const WORKTREE = String.raw`G:\fixture\Worktree`;
const OTHER = String.raw`G:\fixture\other`;
const CLAUDE_DESKTOP = String.raw`C:\Program Files\WindowsApps\Claude_123\app\claude.exe`;
const CODEX_DESKTOP = String.raw`C:\Program Files\WindowsApps\OpenAI.Codex_123\app\codex.exe`;
const NODE_SHIM = String.raw`C:\Users\fixture\npm\node_modules\@openai\codex\bin\codex.js`;
const START = Date.parse("2026-12-03T08:00:00Z");
const inputs = { roots: new Map([["izu", [ROOT, WORKTREE]], ["other", OTHER]]), agents: [{ id: "fable", commandMatch: ["fable"] }] };
const row = (pid, name, command, parent = 0, path = null, creationDate = "2026-12-03T08:00:00Z") => ({
  ProcessId: pid, ParentProcessId: parent, Name: name + ".exe", ExecutablePath: path, CommandLine: command, CreationDate: creationDate,
});

test("process classification counts native CLIs, npm wrappers once, shell ancestry and registered worktrees", () => {
  const result = classifyProcesses([
    row(1, "pwsh", `pwsh -NoExit -Command "Set-Location -LiteralPath '${WORKTREE}'; claude -p go; cd '${OTHER}'"`),
    row(2, "claude", "claude -p PRIVATE_PROMPT --model claude-opus-4-6", 1),
    row(3, "claude", `claude --project-config-root "${ROOT}" --model=sk-example`, 0, null, "20261203150000.000000+420"),
    row(4, "node", `node --enable-source-maps "${NODE_SHIM}" -p ci -C "${WORKTREE}" e -m gpt-6.2-astra`),
    row(5, "codex", "codex.exe exec PRIVATE_PROMPT", 4),
    row(6, "codex", `codex --cd="${OTHER}" --model=gpt-6.2-sol`),
    row(7, "fable", `fable --cd "${OTHER}\\nested"`),
    row(8, "cmd", `cmd /d /c cd /d "${ROOT}" && powershell -NoLogo`),
    row(9, "powershell", "powershell -NoLogo", 8),
    row(10, "claude", "claude.exe --print PROMPT", 9),
    row(11, "node", `node "${NODE_SHIM}" --cd="${ROOT}/subdir"`),
    row(12, "codex", `codex exec -C "..\\Worktree"`, 8),
  ], inputs);
  const entry = (target, mode, model, pid) => ({ target, mode, model, startedAtMs: START, pid });
  assert.deepEqual(result.get("izu"), {
    claude: [entry("claude", "headless", "claude-opus-4-6", 2), entry("claude", "cli", null, 3), entry("claude", "headless", null, 10)],
    codex: [entry("codex", "exec", "gpt-6.2-astra", 5), entry("codex", "cli", null, 11), entry("codex", "exec", null, 12)], extras: [],
  });
  assert.deepEqual(result.get("other"), { claude: [], codex: [entry("codex", "cli", "gpt-6.2-sol", 6)], extras: [entry("fable", "cli", null, 7)] });
  assert.doesNotMatch(JSON.stringify([...result]), /PRIVATE_PROMPT|sk-example|Users|fixture|CommandLine|ExecutablePath/);
});

test("desktop hosts and persistent tabs, helpers, utilities and look-alike directories are excluded", () => {
  const at = `--cd "${ROOT}"`;
  const result = classifyProcesses([
    row(1, "claude", `"${CLAUDE_DESKTOP}"`, 0, CLAUDE_DESKTOP),
    row(2, "claude", `"${CLAUDE_DESKTOP}" --type=renderer`, 1, CLAUDE_DESKTOP),
    row(3, "claude", `claude --add-dir "${ROOT}"`, 2),
    row(4, "claude", `claude --input-format=stream-json --add-dir "${ROOT}"`),
    row(5, "codex", `"${CODEX_DESKTOP}" ${at}`, 0, CODEX_DESKTOP),
    ...["app-server", "exec-server", "--help", "--version", "login", "mcp"].map((arg, i) => row(6 + i, "codex", `codex ${at} ${arg}`)),
    ...["codex-computer-use-swift", "codex-code-mode-host", "node_repl", "codex-switcher"].map((name, i) => row(12 + i, name, `${name} ${at}`)),
    row(16, "node", `node other.js "${NODE_SHIM}" ${at}`),
    row(17, "codex", `codex -C "${ROOT}-lookalike" exec`),
    row(18, "cmd", `cmd /c cd /d "${ROOT}"`),
    row(19, "codex", `codex -C "${ROOT}\\..\\unwatched" exec`, 18),
    row(20, "codex", `codex exec "don't run --cd ${ROOT}"`),
    row(21, "fable", `fable --help ${at}`),
  ], inputs);
  assert.deepEqual(result, new Map());
});

test("process models are restricted to recognized families and aliases", () => {
  const result = classifyProcesses([
    ...["Sonnet", "opus", "internalProjectName", "gpt-6.2-astra"].map((model, i) =>
      row(i + 1, "claude", `claude --add-dir "${ROOT}" -p go --model=${model}`)),
    ...["gpt-6.2-astra", "o3-mini", "privateCustomerName", "opus"].map((model, i) =>
      row(i + 10, "codex", `codex exec -C "${ROOT}" --model ${model} go`)),
  ], inputs).get("izu");
  assert.deepEqual(result.claude.map((proc) => proc.model), ["sonnet", "opus", null, null]);
  assert.deepEqual(result.codex.map((proc) => proc.model), ["gpt-6.2-astra", "o3-mini", null, null]);
});

test("attribution ignores positional paths and stops at reused parent PIDs", async (t) => {
  const scope = { ...inputs, roots: new Map([...inputs.roots, ["hoc", `${OTHER}\\Hoc-List`]]) };
  const prompt = `claude -p "${OTHER}\\Hoc-List"`;
  const records = [
    row(1, "claude", prompt),
    row(2, "pwsh", `pwsh -Command Write-Output "${ROOT}"`),
    row(3, "claude", prompt, 2),
    row(4, "cmd", `cmd /c cd "${ROOT}"`, 0, null, "2026-12-03T08:00:01Z"),
    row(5, "pwsh", "pwsh", 4),
    row(6, "claude", "claude -p go", 5),
    row(7, "codex", "codex exec go", 4),
    row(8, "pwsh", `pwsh -Command "claude -p go; cd '${ROOT}'"`),
    row(9, "claude", "claude -p go", 8),
  ];
  const sensor = createProcessSensor({ platform: "win32", clock: () => START,
    exec: (_file, _args, _opts, done) => done(null, JSON.stringify(records)) });
  t.after(() => sensor.close());
  sensor.read(scope);
  await setImmediate();
  assert.equal(sensor.read(scope).byProject.size, 0);
  assert.equal(sensor.canConfirm("claude"), false, "running headless CLI with an unknown directory");
  assert.equal(sensor.canConfirm("codex"), false, "reused direct parent does not provide a directory");
});

test("only unattributed busy CLIs block confirmation, and a known exit is still recorded", async (t) => {
  const idle = [row(1, "pwsh", "pwsh -NoLogo"), row(2, "claude", "claude", 1), row(3, "codex", "codex", 1)];
  let records = [...idle, row(4, "claude", `claude -p go --cd "${ROOT}"`, 1)];
  let now = START;
  const sensor = createProcessSensor({ platform: "win32", clock: () => now,
    exec: (_file, _args, _opts, done) => done(null, JSON.stringify(records)) });
  t.after(() => sensor.close());
  sensor.read(inputs);
  await setImmediate();
  assert.equal(sensor.canConfirm("claude"), true);
  assert.equal(sensor.canConfirm("codex"), true);

  records = [...idle, row(5, "claude", "claude -p go", 1)];
  now += 1500;
  sensor.read(inputs);
  await setImmediate();
  assert.equal(sensor.canConfirm("claude"), false);
  assert.deepEqual(sensor.read(inputs).seenExit.get("izu").claude.map((proc) => [proc.pid, proc.exitedAtMs]), [[4, now]]);
});

test("async sensor is single-flight, caches for 1500ms, records exits and falls back on query failure", async () => {
  const calls = [];
  let now = START;
  const sensor = createProcessSensor({ platform: "win32", clock: () => now, exec: (...args) => calls.push(args) });
  try {
    assert.equal(sensor.read(inputs).available, false);
    assert.equal(sensor.read(inputs).stale, true);
    now += 2000;
    sensor.read(inputs);
    assert.equal(calls.length, 1);
    const [exe, args, opts, done] = calls[0];
    assert.equal(exe, "powershell.exe");
    assert.deepEqual(args.slice(0, 4), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]);
    assert.match(args[4], /Get-CimInstance Win32_Process/);
    assert.match(args[4], /Name = 'fable.exe'/);
    assert.match(args[4], /ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,.*CreationDate/);
    assert.deepEqual(opts, { windowsHide: true, timeout: 2500, maxBuffer: 1024 * 1024 });
    done(null, JSON.stringify(row(10, "codex", `codex --cd "${ROOT}" exec`)));
    await setImmediate();
    assert.equal(sensor.read(inputs).byProject.get("izu").codex[0].pid, 10);
    assert.equal(calls.length, 2, "recheck after the previous slow query settles");
    now += 1499;
    calls[1][3](null, "[]");
    await setImmediate();
    const stopped = sensor.read(inputs);
    assert.equal(stopped.byProject.size, 0);
    assert.equal(stopped.seenExit.get("izu").codex[0].exitedAtMs, now);
    assert.equal(calls.length, 2);
    now += 1;
    sensor.read(inputs);
    calls[2][3](new Error("private process error"));
    await setImmediate();
    assert.equal(sensor.read(inputs).available, false);
    assert.equal(sensor.read(inputs).stale, true);
    now += 1500;
    sensor.read(inputs);
    calls[3][3](null, JSON.stringify([row(11, "codex", "codex exec") ]));
    await setImmediate();
    assert.equal(sensor.read(inputs).available, true);
    assert.equal(sensor.canConfirm("codex"), false, "an unknown inherited cwd cannot prove absence");
    assert.equal(sensor.canConfirm("claude"), true);
  } finally { sensor.close(); }
});

test("process sensor does no work on non-Windows and only schedules refresh while subscribed", async (t) => {
  const unsupported = createProcessSensor({ platform: "linux", exec: () => assert.fail("must not execute") });
  assert.equal(unsupported.read(inputs).available, false);
  unsupported.close();

  let calls = 0;
  let notify = 0;
  const sensor = createProcessSensor({ platform: "win32", refreshMs: 10, exec: (_file, _args, _opts, done) => {
    calls += 1;
    done(null, "[]");
  } });
  t.after(() => sensor.close());
  sensor.read(inputs);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(calls, 1, "one request takes one sample");
  sensor.start(() => { notify += 1; });
  await new Promise((resolve) => setTimeout(resolve, 45));
  sensor.stop();
  const stoppedCalls = calls;
  assert.ok(stoppedCalls >= 2);
  assert.equal(notify, 0, "identical samples do not generate early ticks");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(calls, stoppedCalls);
});
