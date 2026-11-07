import { execFileSync, spawn } from "node:child_process";
import { closeSync, openSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const projects = new Map([
  ["lora", "G:\\AI-Workstation\\Projects\\AI_Anime"],
  ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
  ["auto", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot-wt-live-harden"],
]);
const clients = new Set(["claude", "codex"]);
const origin = "http://127.0.0.1:4173";
const samePath = (left, right) => typeof left === "string" &&
  normalize(left).toLowerCase() === normalize(right).toLowerCase();
const launcher = fileURLToPath(new URL("./Open-ProjectCli.ps1", import.meta.url));
const processProbe = fileURLToPath(new URL("./Test-ClaudeProcess.ps1", import.meta.url));
const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const sessionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function verifiedRoot(project) {
  return verifyGitRoot(projects.get(project));
}

export function verifyGitRoot(root) {
  if (!root || process.platform !== "win32") return;
  try {
    if (!samePath(realpathSync(root), root)) return;
    const gitRoot = execFileSync("git.exe", ["-C", root, "rev-parse", "--show-toplevel"], {
      encoding: "utf8", timeout: 2000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (samePath(gitRoot, root)) return root;
  } catch {
    // Fail closed if the configured checkout is unavailable.
  }
}

function files(directory, suffix) {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(suffix))
      .map((entry) => join(directory, entry.name));
  } catch {
    return [];
  }
}

function readMetadata(file, registry, transcript) {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(64 * 1024);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    const text = bytes.toString("utf8", 0, count).replace(/^\uFEFF/, "");
    if (registry) return JSON.parse(text);
    if (!transcript) return JSON.parse(text.split("\n", 1)[0]);
    for (const line of text.split("\n").slice(0, 32)) {
      try {
        const record = JSON.parse(line);
        if (record.sessionId && record.cwd) return record;
      } catch {
        // A partial last line is expected while the CLI writes.
      }
    }
  } finally {
    closeSync(fd);
  }
}

function claudeProcessMatches(meta) {
  if (meta.kind !== "interactive" || !Number.isSafeInteger(meta.pid) || meta.pid < 1 ||
      meta.pid > 0xffffffff || typeof meta.procStart !== "string" || !/^\d{17,18}$/.test(meta.procStart)) return false;
  try {
    execFileSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", processProbe,
      "-ProcessId", String(meta.pid), "-CreationStamp", meta.procStart], {
      timeout: 2000, windowsHide: true, stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

export function observeSessions(root, client, selected, {
  claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
  codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"),
  processMatches = claudeProcessMatches,
} = {}) {
  let candidates;
  if (client === "claude") {
    const projectDirectory = root.replace(/[^a-z0-9_-]/gi, "-");
    candidates = [
      ...files(join(claudeHome, "sessions"), ".json").map((file) => ({ file, registry: true })),
      ...files(join(claudeHome, "projects", projectDirectory), ".jsonl").map((file) => ({ file, transcript: true })),
    ];
  } else {
    const sessions = join(codexHome, "sessions");
    candidates = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - index);
      return files(join(sessions, String(date.getFullYear()),
        String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")), ".jsonl");
    }).flat().map((file) => ({ file }));
  }
  const recent = candidates.flatMap((candidate) => {
    try { return [{ ...candidate, mtime: statSync(candidate.file).mtimeMs }]; } catch { return []; }
  }).sort((a, b) => b.mtime - a.mtime).slice(0, 100);
  const observed = new Map();
  for (const { file, mtime, registry, transcript } of recent) {
    try {
      const header = readMetadata(file, registry, transcript);
      const meta = client === "claude" ? header : header?.type === "session_meta" && header.payload;
      if (client === "codex" && meta?.source !== "cli" && meta?.source !== "exec" &&
          !(meta?.source === "vscode" && ["codex-tui", "codex_cli_rs"].includes(meta.originator))) continue;
      const rawId = client === "claude" ? meta?.sessionId : meta?.id ?? meta?.session_id;
      if (typeof rawId !== "string" || !sessionId.test(rawId) || !samePath(meta.cwd, root)) continue;
      const id = rawId.toLowerCase();
      if (selected && selected !== id) continue;
      const state = registry && selected && processMatches(meta) ? "ACTIVE VERIFIED" : "LAST SEEN";
      if (observed.has(id) && state === "LAST SEEN") continue;
      observed.set(id, { id, state, source: registry ? "Claude session registry"
        : transcript ? "Claude transcript" : "Codex session header", lastActivity: new Date(mtime).toISOString(),
        observedAt: new Date().toISOString() });
    } catch {
      // Sessions can disappear or have an incomplete header while being written.
    }
  }
  return selected ? observed.get(selected) ?? { state: "UNKNOWN" } : [...observed.values()].slice(0, 12);
}

export function cliBridge() {
  return {
    name: "izu-local-cli",
    configureServer(server) {
      server.middlewares.use("/__izu/cli", async (req, res) => {
        const reply = (status, payload) => {
          res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(payload));
        };
        if (req.socket.remoteAddress !== "127.0.0.1" ||
            req.headers.host !== "127.0.0.1:4173" || req.headers.origin !== origin ||
            req.method !== "POST" || req.headers["x-izu-cli"] !== "1") {
          return reply(403, { error: "Yêu cầu localhost không hợp lệ." });
        }
        const url = new URL(origin + req.url);
        const project = url.searchParams.get("project");
        const client = url.searchParams.get("client");
        if (!clients.has(client) || !["/status", "/open"].includes(url.pathname)) {
          return reply(400, { error: "CLI hoặc thao tác chưa được hỗ trợ." });
        }
        const root = verifiedRoot(project);
        if (url.pathname === "/status") {
          const selected = url.searchParams.get("session");
          if (selected && !sessionId.test(selected)) return reply(400, { error: "Session ID không hợp lệ." });
          if (!root) return reply(200, { state: "UNKNOWN" });
          return reply(200, selected ? observeSessions(root, client, selected.toLowerCase())
            : { state: "UNKNOWN", sessions: observeSessions(root, client) });
        }
        if (!root) return reply(409, { error: "Chưa có Git root cục bộ đã xác minh cho dự án." });
        try {
          const terminal = join(process.env.LOCALAPPDATA, "Microsoft", "WindowsApps", "wt.exe");
          const child = spawn(terminal,
            ["-w", "new", "new-tab", "-d", root, powershell, "-NoLogo", "-NoProfile",
              "-File", launcher, "-Client", client, "-ExpectedRoot", root], {
              cwd: root, detached: true, stdio: "ignore", windowsHide: false,
            });
          await new Promise((resolve, reject) => child.once("spawn", resolve).once("error", reject));
          child.unref();
          return reply(200, { root });
        } catch {
          return reply(500, { error: "Chưa mở được terminal. Hãy dùng bản sao task contract." });
        }
      });
    },
  };
}
