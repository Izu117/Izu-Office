import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, existsSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { deepseekBridge, defaultConfigRoot } from "../deepseek-bridge.mjs";

const evidence = resolve("runs/ds-006");
mkdirSync(evidence, { recursive: true });
const stub = fileURLToPath(new URL("./fixtures/stub-opencode.mjs", import.meta.url));
const headers = { host: "127.0.0.1:4173", origin: "http://127.0.0.1:4173", "x-izu-cli": "1" };
function setup(timeoutMs = 4000, verifyConfig = false) {
  const home = mkdtempSync(join(evidence, "fixture-"));
  const configRoot = join(mkdtempSync(join(tmpdir(), "izu-ds-006-")), "cwd");
  const root = join(home, "project");
  mkdirSync(root);
  const cliStub = verifyConfig ? join(home, "check-config.mjs") : stub;
  if (verifyConfig) writeFileSync(cliStub, `
    import assert from "node:assert/strict";
    import { readFileSync, writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(join(home, "stub-spawned"))}, "spawned");
    (${assertSafeConfig.toString()})(JSON.parse(readFileSync("opencode.json", "utf8")));
    await import(${JSON.stringify(new URL("./fixtures/stub-opencode.mjs", import.meta.url).href)});
  `);
  let handler;
  deepseekBridge({ resolveRoot: (id) => id === "hoc" ? root : undefined,
    runsRoot: home, configRoot, timeoutMs, cli: process.execPath, cliArgsPrefix: [cliStub] })
    .configureServer({ middlewares: { use: (path, fn) => { assert.equal(path, "/__izu/ds"); handler = fn; } } });
  async function call(path = "/run", body = {}, overrides = {}) {
    const req = Object.assign(Readable.from([typeof body === "string" ? body : JSON.stringify(body)]), {
      url: path, method: "POST", headers, socket: { remoteAddress: "127.0.0.1" },
    }, overrides);
    let code, payload;
    await handler(req, { writeHead: (value) => { code = value; }, end: (value) => { payload = JSON.parse(value); } });
    return { code, body: payload };
  }
  return { home, root, configRoot, call, run: (prompt, extra = {}) => call("/run", { project: "hoc", prompt, ...extra }) };
}
async function waitFor(predicate) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await delay(20); }
  assert.fail("condition did not become true");
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function assertSafeConfig(config) {
  for (const tool of ["*", "edit", "write", "bash", "webfetch", "websearch", "read", "glob", "grep", "list", "task", "external_directory", "skill"]) {
    assert.equal(config.permission[tool], "deny");
    assert.equal(config.agent["izu-ro"].permission[tool], "deny");
  }
}

test("DeepSeek default config root is absolute and outside the repo and runs root", () => {
  const configRoot = defaultConfigRoot();
  assert.ok(isAbsolute(configRoot));
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  for (const root of [repoRoot, join(repoRoot, "runs")]) {
    const path = relative(root, configRoot);
    assert.ok(isAbsolute(path) || path === ".." || path.startsWith(".." + sep));
  }
});

for (const marker of ["AGENTS.md", "CLAUDE.md", ".git file", ".git directory"]) {
  test(`DeepSeek refuses config roots below ${marker} without spawning`, async () => {
    const { run, home, configRoot } = setup(4000, true);
    const path = join(dirname(configRoot), marker.startsWith(".git") ? ".git" : marker);
    if (marker === ".git directory") mkdirSync(path);
    else writeFileSync(path, "synthetic project marker");
    const { code } = await run("success");
    assert.equal(code, 500);
    assert.equal(existsSync(join(home, "stub-spawned")), false);
    assert.equal(existsSync(configRoot), false);
    assert.equal(existsSync(join(home, "deepseek-runs")), false);
  });
}

test("DeepSeek rechecks config ancestors on every run", async () => {
  const { run, home, configRoot } = setup(4000, true);
  assert.equal((await run("success")).body.ok, true);
  const spawned = join(home, "stub-spawned");
  assert.ok(existsSync(spawned));
  unlinkSync(spawned);
  writeFileSync(join(dirname(configRoot), "AGENTS.md"), "synthetic policy");
  assert.equal((await run("success")).code, 500);
  assert.equal(existsSync(spawned), false);
  assert.equal(readdirSync(join(home, "deepseek-runs")).length, 1);
});

test("DeepSeek success preserves prompt argv, denies all tools, parses tokens and writes evidence", async () => {
  const { run, root, home, configRoot } = setup();
  const file = join(root, "synthetic.txt");
  writeFileSync(file, "synthetic");
  const prompt = 'inspect $(never) & `data` --auto';
  const { code, body } = await run(prompt, { files: [file] });
  assert.equal(code, 200); assert.equal(body.ok, true);
  assert.deepEqual(body.tokens, { input: 12, output: 7, reasoning: 3 });
  assert.equal(body.cost, 0); assert.equal(body.events, 3); assert.equal(body.toolEvents, 0);
  assert.ok(body.elapsedMs >= 0); assert.equal(body.exitCode, 0);
  const { args, cwd, disableClaudeCode } = JSON.parse(body.text);
  assert.deepEqual(args, ["run", "--standalone", "--agent", "izu-ro", "-m", "opencode-go/deepseek-v4.1-flash", "--format", "json", "--file", file, prompt]);
  assert.equal(args.includes("--auto"), false);
  assert.equal(cwd, configRoot);
  assert.equal(disableClaudeCode, "1");
  const config = JSON.parse(readFileSync(join(cwd, "opencode.json")));
  assertSafeConfig(config);
  const saved = join(home, "deepseek-runs", body.runId);
  for (const name of ["stdout.txt", "stderr.txt", "events.jsonl", "result.json"]) assert.ok(existsSync(join(saved, name)));
});

for (const scenario of ["missing skill", "top-level allow", "agent allow", "invalid JSON", "null JSON"]) {
  test(`DeepSeek regenerates ${scenario} config before executing the stub`, async () => {
    const { run, configRoot: cwd } = setup(4000, true);
    mkdirSync(cwd);
    const permission = Object.fromEntries(["*", "edit", "write", "bash", "webfetch", "websearch", "read", "glob", "grep", "list", "task", "external_directory", "skill"].map((tool) => [tool, "deny"]));
    const config = { permission: { ...permission }, agent: { "izu-ro": { permission: { ...permission } } } };
    if (scenario === "missing skill") {
      delete config.permission.skill;
      delete config.agent["izu-ro"].permission.skill;
    }
    if (scenario === "top-level allow") config.permission.bash = "allow";
    if (scenario === "agent allow") config.agent["izu-ro"].permission.bash = "allow";
    const path = join(cwd, "opencode.json");
    writeFileSync(path, scenario === "invalid JSON" ? "{bad" : scenario === "null JSON" ? "null" : JSON.stringify(config));
    const { code, body } = await run("success");
    assert.equal(code, 200); assert.equal(body.ok, true); assert.equal(body.exitCode, 0);
    assertSafeConfig(JSON.parse(readFileSync(path, "utf8")));
  });
}

test("DeepSeek failures include stderr, nonzero exit, malformed JSON, empty output and tool attempts", async () => {
  const { run } = setup();
  for (const prompt of ["fail", "stderr", "bad-json", "empty", "tool"]) {
    const { body } = await run(prompt);
    assert.equal(body.ok, false, prompt); assert.ok(body.error, prompt);
    if (prompt === "fail") { assert.equal(body.exitCode, 7); assert.match(body.stderrTail, /synthetic/); }
    if (prompt === "tool") assert.equal(body.toolEvents, 1);
  }
});

test("DeepSeek validates requests before creating config or spawning", async () => {
  const { run, call, home, root, configRoot } = setup();
  const large = join(root, "large"); writeFileSync(large, Buffer.alloc(256 * 1024 + 1));
  const small = join(root, "small"); writeFileSync(small, "x");
  const medium = join(root, "medium"); writeFileSync(medium, Buffer.alloc(200 * 1024));
  const outside = join(home, "outside"); mkdirSync(outside); writeFileSync(join(outside, "file"), "x");
  const link = join(root, "escape"); symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
  for (const extra of [{ project: "unknown" }, { files: [join(outside, "file")] }, { files: ["../outside/file"] },
    { files: [join(link, "file")] }, { files: [large] }, { files: Array(6).fill(small) },
    { files: Array(3).fill(medium) }, { prompt: "x".repeat(8193) }, { prompt: "" }, { prompt: "--auto" }, { files: "bad" }, { runId: "../escape" }]) {
    assert.ok((await run("valid", extra)).code >= 400, JSON.stringify(extra).slice(0, 100));
  }
  for (const overrides of [{ method: "GET" }, { socket: { remoteAddress: "192.0.2.1" } },
    { headers: { ...headers, origin: "http://wrong" } }, { headers: { ...headers, host: "localhost:4173" } }, { headers: { ...headers, "x-izu-cli": "0" } }]) {
    assert.equal((await call("/run", { project: "hoc", prompt: "valid" }, overrides)).code, 403);
  }
  assert.equal((await call("/run", "{bad")).code, 400);
  assert.equal((await call("/other")).code, 400);
  assert.equal(existsSync(configRoot), false);
  assert.equal(existsSync(join(home, "deepseek-runs")), false);
});

test("DeepSeek timeout kills both the stub and its grandchild", async () => {
  const { run, home } = setup(900);
  const pidsFile = join(home, "timeout-pids.json");
  const pending = run("tree:" + pidsFile);
  await waitFor(() => existsSync(pidsFile));
  const pids = JSON.parse(readFileSync(pidsFile));
  const { body } = await pending;
  assert.equal(body.timedOut, true); assert.equal(body.ok, false);
  await waitFor(() => pids.every((pid) => !alive(pid)));
});

test("DeepSeek cancel kills the tree, enforces pool limit two and releases slots", async () => {
  const { run, call, home } = setup(10000);
  const ids = [randomUUID(), randomUUID()];
  const pidsFile = join(home, "cancel-pids.json");
  const first = run("tree:" + pidsFile, { runId: ids[0] });
  const second = run("hang", { runId: ids[1] });
  await waitFor(() => existsSync(pidsFile));
  assert.equal((await run("third")).code, 429);
  for (const runId of ids) assert.equal((await call("/cancel", { runId })).code, 200);
  for (const result of await Promise.all([first, second])) { assert.equal(result.body.cancelled, true); assert.equal(result.body.ok, false); }
  const pids = JSON.parse(readFileSync(pidsFile));
  await waitFor(() => pids.every((pid) => !alive(pid)));
  assert.equal((await call("/cancel", { runId: randomUUID() })).code, 404);
  assert.equal((await run("success")).body.ok, true);
  assert.ok(readdirSync(join(home, "deepseek-runs")).length >= 3);
});
