import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { verifiedRoot } from "./cli-bridge.mjs";

const origin = "http://127.0.0.1:4173";
const active = new Map();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tools = ["*", "edit", "write", "bash", "webfetch", "websearch", "read", "glob", "grep", "list", "task", "external_directory", "skill"];
const permission = Object.fromEntries(tools.map((tool) => [tool, "deny"]));
const redact = (text) => text.replace(/((?:authorization|api[_-]?key|access[_-]?token|password|secret)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',}]+/gi, "$1[REDACTED]")
  .replace(/\b(?:sk-|sk_)[a-zA-Z0-9_-]{16,}\b/g, "[REDACTED]");

export function defaultConfigRoot() {
  return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "IzuOffice", "deepseek-ro-cwd");
}

function checkConfigDirectory(cwd) {
  for (let directory = cwd; ; directory = dirname(directory)) {
    if (existsSync(join(directory, ".git")) || ["AGENTS.md", "CLAUDE.md"].some((name) => {
      const path = join(directory, name);
      return existsSync(path) && statSync(path).isFile();
    })) throw new Error("Unsafe read-only agent configuration directory.");
    if (dirname(directory) === directory) break;
  }
}

function configDirectory(configRoot) {
  const cwd = resolve(configRoot);
  checkConfigDirectory(cwd);
  mkdirSync(cwd, { recursive: true });
  checkConfigDirectory(realpathSync(cwd));
  const path = join(cwd, "opencode.json");
  const isSafe = () => {
    try {
      const config = JSON.parse(readFileSync(path, "utf8"));
      return tools.every((tool) => config?.permission?.[tool] === "deny" &&
        config?.agent?.["izu-ro"]?.permission?.[tool] === "deny");
    } catch { return false; }
  };
  if (!isSafe()) writeFileSync(path, JSON.stringify({ permission, agent: {
    "izu-ro": { description: "Read-only analysis of attached input", mode: "primary", permission },
  } }, null, 2));
  if (!isSafe()) throw new Error("Unsafe read-only agent configuration.");
  return cwd;
}

function attachments(root, files = []) {
  if (!Array.isArray(files) || files.length > 5) throw new Error("At most five files are allowed.");
  const canonicalRoot = realpathSync(root);
  let total = 0;
  return files.map((file) => {
    if (typeof file !== "string" || !file || file.includes("\0")) throw new Error("Invalid file path.");
    const path = realpathSync(resolve(canonicalRoot, file));
    const inside = relative(canonicalRoot, path);
    if (isAbsolute(inside) || inside === ".." || inside.startsWith(".." + sep)) throw new Error("File is outside the project root.");
    const stat = statSync(path);
    total += stat.size;
    if (!stat.isFile() || stat.size > 256 * 1024 || total > 512 * 1024) throw new Error("File size limit exceeded.");
    return path;
  });
}

async function bodyOf(req) {
  let text = "", size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > 48 * 1024) throw new Error("Request body is too large.");
    text += chunk;
  }
  const body = JSON.parse(text);
  if (!body || Array.isArray(body) || typeof body !== "object") throw new Error("Invalid JSON body.");
  return body;
}

function killTree(child) {
  if (!child.pid) return Promise.resolve();
  if (process.platform !== "win32") {
    try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    return Promise.resolve();
  }
  return new Promise((resolveKill, reject) => {
    const killer = spawn(join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
      ["/PID", String(child.pid), "/T", "/F"], { shell: false, windowsHide: true, stdio: "ignore" });
    killer.once("error", reject);
    killer.once("close", (code) => code === 0 ? resolveKill() : reject(new Error("Process-tree termination failed.")));
  });
}

function execute({ runId, prompt, files, cwd, cli, prefix, timeoutMs, directory }) {
  const started = Date.now();
  const args = [...prefix, "run", "--standalone", "--agent", "izu-ro", "-m", "opencode-go/deepseek-v4.1-flash", "--format", "json",
    ...files.flatMap((file) => ["--file", file]), prompt];
  let child;
  try {
    child = spawn(cli, args, { cwd, shell: false, windowsHide: true,
      env: { ...process.env, OPENCODE_DISABLE_CLAUDE_CODE: "1" },
      detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    const result = { runId, ok: false, exitCode: null, signal: null, timedOut: false, cancelled: false,
      elapsedMs: Date.now() - started, text: "", tokens: null, cost: null, events: 0, toolEvents: 0,
      stderrTail: "", error: "CLI could not be started." };
    for (const name of ["stdout.txt", "stderr.txt", "events.jsonl"]) writeFileSync(join(directory, name), "");
    writeFileSync(join(directory, "result.json"), JSON.stringify(result, null, 2));
    return Promise.resolve(result);
  }
  let stdout = "", stderr = "", timedOut = false, cancelled = false, failure, stopping;
  const stop = (reason) => {
    if (stopping) return stopping;
    timedOut = reason === "timeout";
    cancelled = reason === "cancel";
    stopping = killTree(child).then(() => true, () => { failure = "Process-tree termination failed."; return false; });
    return stopping;
  };
  active.set(runId, { stop });
  const timer = setTimeout(() => { void stop("timeout"); }, timeoutMs);
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  const capture = (stream) => (chunk) => {
    if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) + Buffer.byteLength(chunk) > 8 * 1024 * 1024) {
      failure = "CLI output limit exceeded."; void stop("output"); return;
    }
    if (stream === "stdout") stdout += chunk; else stderr += chunk;
  };
  child.stdout.on("data", capture("stdout")); child.stderr.on("data", capture("stderr"));
  child.once("error", () => { failure = "CLI could not be started."; });
  return new Promise((complete) => child.once("close", async (exitCode, signal) => {
    clearTimeout(timer);
    if (stopping) await stopping;
    try {
      let text = "", tokens = null, cost = null, toolEvents = 0;
      const events = [];
      for (const line of stdout.split(/\r?\n/).filter((line) => line.trim())) {
        try {
          const event = JSON.parse(line);
          if (!event || typeof event.type !== "string") throw new Error();
          events.push(event);
          if (event.type.toLowerCase().includes("tool")) toolEvents++;
          if (event.type === "text" && typeof event.part?.text === "string") text += event.part.text;
          if (event.type === "step_finish") {
            const usage = event.part?.tokens;
            if (usage && ["input", "output", "reasoning"].every((key) => Number.isFinite(usage[key]) && usage[key] >= 0)) {
              tokens ??= { input: 0, output: 0, reasoning: 0 };
              for (const key of Object.keys(tokens)) tokens[key] += usage[key];
            }
            if (typeof event.part?.cost === "number" && Number.isFinite(event.part.cost)) cost = (cost ?? 0) + event.part.cost;
          }
        } catch { failure = "Unparsable CLI JSON event."; }
      }
      const error = failure || (timedOut ? "Run timed out." : cancelled ? "Run cancelled." :
        exitCode !== 0 ? "CLI exited unsuccessfully." : toolEvents ? "Tool event refused." :
          stderr.trim() ? "CLI reported stderr." : !text.trim() ? "CLI returned no text." : null);
      const result = { runId, ok: !error, exitCode, signal, timedOut, cancelled, elapsedMs: Date.now() - started,
        text: redact(text), tokens, cost, events: events.length, toolEvents, stderrTail: redact(stderr).slice(-4096), ...(error ? { error } : {}) };
      writeFileSync(join(directory, "stdout.txt"), redact(stdout));
      writeFileSync(join(directory, "stderr.txt"), redact(stderr));
      writeFileSync(join(directory, "events.jsonl"), events.map((event) => redact(JSON.stringify(event))).join("\n"));
      writeFileSync(join(directory, "result.json"), JSON.stringify(result, null, 2));
      complete(result);
    } catch { complete({ runId, ok: false, error: "Could not save run evidence." }); }
    finally { active.delete(runId); }
  }));
}

// Dependency overrides keep contract tests synthetic; production always uses verifiedRoot.
export function deepseekBridge({ resolveRoot = verifiedRoot,
  runsRoot = fileURLToPath(new URL("../runs/", import.meta.url)), timeoutMs = 180000,
  configRoot = defaultConfigRoot(),
  cli = process.env.IZU_OPENCODE_CLI || "C:\\Users\\admin\\AppData\\Local\\Programs\\ai.opencode.desktop\\resources\\opencode-cli.exe",
  cliArgsPrefix = JSON.parse(process.env.IZU_OPENCODE_CLI_ARGS_PREFIX || "[]"),
} = {}) {
  if (!Array.isArray(cliArgsPrefix) || cliArgsPrefix.some((arg) => typeof arg !== "string" || arg === "--auto") ||
      !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 180000) throw new Error("Invalid CLI configuration.");
  return {
    name: "izu-deepseek-bridge",
    configureServer(server) {
      server.middlewares.use("/__izu/ds", async (req, res) => {
        const reply = (status, payload) => {
          res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(payload));
        };
        if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== "127.0.0.1:4173" ||
            req.headers.origin !== origin || req.method !== "POST" || req.headers["x-izu-cli"] !== "1") {
          return reply(403, { error: "Invalid localhost request." });
        }
        const path = new URL(origin + req.url).pathname;
        if (!["/run", "/cancel"].includes(path)) return reply(400, { error: "Unsupported operation." });
        let body;
        try { body = await bodyOf(req); } catch { return reply(400, { error: "Invalid or oversized JSON body." }); }
        if (path === "/cancel") {
          if (typeof body.runId !== "string" || !uuid.test(body.runId)) return reply(400, { error: "Invalid run ID." });
          const run = active.get(body.runId.toLowerCase());
          if (!run) return reply(404, { error: "Run is not active." });
          if (!await run.stop("cancel")) return reply(500, { ok: false, error: "Process-tree termination failed." });
          return reply(200, { ok: true, runId: body.runId });
        }
        let files, runId;
        try {
          const root = resolveRoot(body.project);
          if (!root) throw new Error("Unknown or unavailable project.");
          if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.startsWith("-") || Buffer.byteLength(body.prompt) > 8192) throw new Error("Invalid prompt.");
          if (body.runId !== undefined && (typeof body.runId !== "string" || !uuid.test(body.runId))) throw new Error("Invalid run ID.");
          files = attachments(root, body.files);
          runId = body.runId?.toLowerCase() ?? randomUUID();
        } catch { return reply(400, { error: "Invalid project, prompt, run ID or attachments." }); }
        if (active.has(runId)) return reply(409, { error: "Run ID is already active." });
        if (active.size >= 2) return reply(429, { error: "Two runs are already active." });
        try {
          const cwd = configDirectory(configRoot);
          const directory = join(runsRoot, "deepseek-runs", runId);
          mkdirSync(join(runsRoot, "deepseek-runs"), { recursive: true });
          mkdirSync(directory); // Never overwrite evidence for an earlier run ID.
          return reply(200, await execute({ runId, prompt: body.prompt, files, cwd, cli,
            prefix: cliArgsPrefix, timeoutMs, directory }));
        } catch { return reply(500, { error: "Could not start DeepSeek run." }); }
      });
    },
  };
}
