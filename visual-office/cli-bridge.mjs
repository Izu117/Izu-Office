import { execFileSync, spawn } from "node:child_process";
import { closeSync, openSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const projects = new Map([
  ["cotk", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot-wt-live-harden"],
  ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
]);
const clients = new Set(["claude", "codex"]);
const origin = "http://127.0.0.1:4173";
const samePath = (left, right) => typeof left === "string" &&
  normalize(left).toLowerCase() === normalize(right).toLowerCase();
const launcher = fileURLToPath(new URL("./Open-ProjectCli.ps1", import.meta.url));

function verifiedRoot(project) {
  const root = projects.get(project);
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

function readHeader(file) {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(64 * 1024);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    return JSON.parse(bytes.toString("utf8", 0, count).split("\n", 1)[0]);
  } finally {
    closeSync(fd);
  }
}

function sessionStatus(root, client) {
  const home = homedir();
  let candidates;
  if (client === "claude") {
    candidates = files(join(home, ".claude", "sessions"), ".json");
  } else {
    const sessions = join(process.env.CODEX_HOME || join(home, ".codex"), "sessions");
    candidates = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - index);
      return files(join(sessions, String(date.getFullYear()),
        String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")), ".jsonl");
    }).flat();
  }
  const recent = candidates.flatMap((file) => {
    try { return [{ file, mtime: statSync(file).mtimeMs }]; } catch { return []; }
  }).sort((a, b) => b.mtime - a.mtime).slice(0, 100);
  for (const { file, mtime } of recent) {
    try {
      const header = readHeader(file);
      const meta = client === "claude" ? header : header.type === "session_meta" && header.payload;
      if (meta && samePath(meta.cwd, root)) {
        return { state: "UNKNOWN", source: client === "claude" ? "Claude session registry" : "Codex session header",
          lastActivity: new Date(mtime).toISOString() };
      }
    } catch {
      // Sessions can disappear or have an incomplete header while being written.
    }
  }
  return { state: "UNKNOWN" };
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
          return reply(200, root ? { root, ...sessionStatus(root, client) } : { state: "UNKNOWN" });
        }
        if (!root) return reply(409, { error: "Chưa có Git root cục bộ đã xác minh cho dự án." });
        try {
          const terminal = join(process.env.LOCALAPPDATA, "Microsoft", "WindowsApps", "wt.exe");
          const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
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
