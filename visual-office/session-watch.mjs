// Read-only watch module for spec 005: derive, per project room, whether a Claude
// Code session is active and which delegations (Sol/DeepSeek/Gemini) it is running.
// Data comes only from local transcript tails; nothing is written and no command,
// prompt body, file content or stdout/stderr is ever returned.
import { execFileSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultActivity } from "./agent-activity.mjs";
import { CodexActivity } from "./codex-activity.mjs";
import { projectRoots } from "./cli-bridge.mjs";

const DEFAULT_READ_BYTES = 256 * 1024;
const DEFAULT_ACTIVE_MS = 120000;
const MAX_DELEGATIONS = 20;
const MAX_SESSIONS = 5;
const MAX_LABEL = 80;
const GIT_TIMEOUT_MS = 2000;
const WORKTREE_CACHE_MS = 30000;
const GENERIC_LABEL = "đang xử lý";

const timestampMs = (value) => {
  if (typeof value !== "string") return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
};

// Delegation detection. The command is split into simple commands; a heredoc body is
// data and is dropped. Shell/PowerShell variables assigned earlier in the same command
// (`OC="...opencode-cli.exe"` then `"$OC" run`) are expanded for the command word only.
const WRAPPERS = /^(?:(?:timeout|nohup|time|command|exec|start)\s+(?:\/\w+\s+)?(?:\d+[smh]?\s+)?)+/i;
const DELEGATIONS = [
  ["sol", /^"?(?:[^\s"']*[\\/])?codex(?:\.exe|\.cmd)?"?\s+exec(?:\s|$)/i],
  ["deepseek", /^"?(?:[^\s"']*[\\/])?opencode(?:-cli)?(?:\.exe)?"?\s+run(?:\s|$)/i],
  ["gemini", /^"?(?:[^\s"']*[\\/])?agy(?:\.exe|\.cmd)?"?(?:\s|$)/i],
];

function detectTarget(command) {
  let text = String(command);
  const heredoc = text.search(/<<-?\s*['"]?\w+/);
  if (heredoc >= 0) text = text.slice(0, heredoc);
  const vars = new Map();
  for (const segment of text.split(/&&|\|\||[;|\r\n]/)) {
    let cmd = segment.trim().replace(/^export\s+/i, "");
    const assign = cmd.match(/^\$?([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S*))$/);
    if (assign) { vars.set(assign[1], assign[2] ?? assign[3] ?? assign[4] ?? ""); continue; }
    cmd = cmd.replace(/^(?:[A-Za-z_]\w*=\S+\s+)+/, "").replace(/^&\s*/, "").replace(WRAPPERS, "");
    cmd = cmd.replace(/^"?\$\{?(\w+)\}?"?/, (whole, name) => (vars.has(name) ? '"' + vars.get(name) + '"' : whole));
    for (const [target, pattern] of DELEGATIONS) if (pattern.test(cmd)) return target;
  }
  return null;
}

// Replace obvious secrets in a label; never leaves the module.
function redactSecrets(text) {
  return String(text)
    .replace(/\bsk-[A-Za-z0-9_-]{4,}/g, "[đã ẩn]")
    .replace(/\bghp_[A-Za-z0-9]{4,}/g, "[đã ẩn]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "[đã ẩn]")
    .replace(/\b(?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi, "[đã ẩn]")
    .replace(/\b[0-9a-f]{32,}\b/gi, "[đã ẩn]")
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}\b/g, "[đã ẩn]");
}

function capLabel(label) {
  return label.length > MAX_LABEL ? label.slice(0, MAX_LABEL - 1) + "…" : label;
}

// Label = the first TASK: line of the command, else a generic string. The command
// may carry a real newline or an escaped literal "\n".
function delegationLabel(command) {
  const raw = String(command);
  let match = raw.match(/^\s*TASK:\s*(.+)$/m);
  if (!match) match = raw.replace(/\\n/g, "\n").match(/^\s*TASK:\s*(.+)$/m);
  const label = match ? match[1].trim() : GENERIC_LABEL;
  return capLabel(redactSecrets(label));
}

// Pure parser over the last 256 KiB of a transcript .jsonl. Only top-level
// `type` "assistant" (tool_use starts) and "user" (tool_result ends) matter.
export function parseTranscriptTail(text, { fromStart = false } = {}) {
  const lines = String(text).split("\n");
  const delegations = new Map();
  let lastTimestamp = null;
  let lastTimestampMs = -1;

  for (let i = fromStart ? 0 : 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (!record || typeof record !== "object") continue;
    const type = record.type;
    if (type !== "assistant" && type !== "user") continue;

    if (typeof record.timestamp === "string") {
      const ms = timestampMs(record.timestamp);
      if (ms > lastTimestampMs) {
        lastTimestampMs = ms;
        lastTimestamp = record.timestamp;
      }
    }

    const parts = Array.isArray(record.message?.content) ? record.message.content : [];
    if (type === "assistant") {
      for (const part of parts) {
        if (!part || part.type !== "tool_use") continue;
        if (part.name !== "Bash" && part.name !== "PowerShell") continue;
        if (typeof part.input?.command !== "string") continue;
        const target = detectTarget(part.input.command);
        if (!target || typeof part.id !== "string") continue;
        delegations.set(part.id, {
          id: part.id,
          target,
          label: delegationLabel(part.input.command),
          state: "running",
          startedAt: typeof record.timestamp === "string" ? record.timestamp : null,
        });
      }
    } else {
      const interrupted = Boolean(record.toolUseResult?.interrupted);
      for (const part of parts) {
        if (!part || part.type !== "tool_result") continue;
        const running = delegations.get(part.tool_use_id);
        if (!running || running.state !== "running") continue;
        running.state = "ended";
        running.ok = !(part.is_error || interrupted);
        running.endedAt = typeof record.timestamp === "string" ? record.timestamp : null;
      }
    }
  }

  return {
    delegations: [...delegations.values()]
      .sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt))
      .slice(0, MAX_DELEGATIONS),
    lastTimestamp,
  };
}

function transcriptDirectory(claudeHome, root) {
  return join(claudeHome, "projects", String(root).replace(/[^a-z0-9_-]/gi, "-"));
}

// Identity of a path for deduplication: lower-cased on Windows (case-insensitive file
// system), exact elsewhere. `caseInsensitive` is injectable so tests cover both modes.
export const CASE_INSENSITIVE_FS = process.platform === "win32";
export const pathIdentity = (path, caseInsensitive = CASE_INSENSITIVE_FS) =>
  caseInsensitive ? String(path).toLowerCase() : String(path);

// Registered worktrees of a watched root, from read-only `git worktree list --porcelain -z`
// (NUL-delimited, never C-quoted, so non-ASCII paths are exact; needs git 2.36+).
// Membership is Git registration only, never a transcript-folder name prefix. Prunable
// (stale) entries are skipped. Any failure returns [] so root detection is unaffected.
export function parseWorktreeList(output) {
  const paths = [];
  let current = null;
  const flush = () => { if (current && !current.prunable) paths.push(current.path); current = null; };
  for (const field of String(output).split("\0")) {
    if (field.startsWith("worktree ")) { flush(); current = { path: field.slice(9), prunable: false }; }
    else if (current && /^prunable(\s|$)/.test(field)) current.prunable = true;
  }
  flush();
  return paths;
}

function gitWorktrees(root) {
  try {
    const out = execFileSync("git", ["-C", String(root), "worktree", "list", "--porcelain", "-z"], {
      timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1024 * 1024,
    });
    return parseWorktreeList(out);
  } catch {
    return [];
  }
}

// Git discovery is cached per root so the 3-second poll does not spawn git each time;
// the worktree set is refreshed at most every WORKTREE_CACHE_MS (failures are cached too).
const worktreeCache = new Map();
function cachedWorktrees(root, now) {
  const hit = worktreeCache.get(root);
  if (hit && now - hit.at >= 0 && now - hit.at < WORKTREE_CACHE_MS) return hit.paths;
  const paths = gitWorktrees(root);
  worktreeCache.set(root, { at: now, paths });
  return paths;
}

// Read only the last `readBytes` of a file via the low-level fs API; never the whole file.
function readTail(file, readBytes) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const fromStart = size <= readBytes;
    const offset = fromStart ? 0 : size - readBytes;
    const length = fromStart ? size : readBytes;
    const buffer = Buffer.alloc(length);
    const count = readSync(fd, buffer, 0, length, offset);
    return { text: buffer.toString("utf8", 0, count), fromStart };
  } finally {
    closeSync(fd);
  }
}

function watchProject(id, root, claudeHome, { now, activeMs, readBytes, listWorktrees, caseInsensitive, activity, codex }) {
  let extra = [];
  try { extra = listWorktrees(root, now); } catch { extra = []; }
  if (!Array.isArray(extra)) extra = [];
  const directories = [];
  const seenDirectories = new Set();
  for (const p of [root, ...extra.filter((value) => typeof value === "string" && value)]) {
    const directory = transcriptDirectory(claudeHome, p);
    const key = pathIdentity(directory, caseInsensitive);
    if (seenDirectories.has(key)) continue;
    seenDirectories.add(key);
    directories.push(directory);
  }
  const project = { claude: { active: false, lastActivity: null, sessions: 0 }, delegations: [], agents: [], lastPrompt: null };
  // Sources that could not be read. A missing transcript directory is a genuinely empty project, not a failure.
  const failed = new Set();

  const seen = new Set();
  let files = [];
  for (const directory of directories) {
    try {
      files.push(...readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
        .flatMap((entry) => {
          const file = join(directory, entry.name);
          const key = pathIdentity(file, caseInsensitive);
          if (seen.has(key)) return [];
          seen.add(key);
          try { return [{ file, mtime: statSync(file).mtimeMs }]; } catch { failed.add("transcripts"); failed.add("agents"); return []; }
        }));
    } catch (error) {
      // A missing directory means no sessions yet; any other error means we could not look.
      // Undiscovered transcripts also hide their subagents, which are read from those parents.
      if (error?.code !== "ENOENT") { failed.add("transcripts"); failed.add("agents"); }
    }
  }
  // Newest MAX_SESSIONS transcripts across the root and its registered worktrees.
  files = files.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_SESSIONS);

  try {
    // Subagents and prompts (spec 006a): additive fields, a failure leaves the rest intact.
    const observed = activity.observe(id, files.map((entry) => entry.file), now);
    project.agents = observed.agents;
    project.lastPrompt = observed.lastPrompt;
    if (observed.partial) failed.add("agents"); // a read error swallowed inside the adapter
  } catch {
    // Unreadable activity state never breaks the watch payload, but its zero is no longer verified.
    failed.add("agents");
  }
  try {
    // Codex Desktop threads (read-only, distinct "codex-" ids): merged into the same additive fields.
    const seen = codex?.observe(id, [root, ...extra.filter((value) => typeof value === "string" && value)], now);
    if (seen) {
      project.agents = [...project.agents, ...seen.agents].sort((a, b) => Date.parse(b.startedAt ?? "") - Date.parse(a.startedAt ?? "")).slice(0, 20);
      const later = (value) => Date.parse(value?.at ?? "") || 0;
      if (later(seen.lastPrompt) > later(project.lastPrompt)) project.lastPrompt = seen.lastPrompt;
      if (seen.partial) failed.add("agents");
    }
  } catch {
    // An unreadable Codex home never breaks the watch payload, but the worker count is partial.
    failed.add("agents");
  }

  project.claude.sessions = files.length;
  if (files.length) {
    const newest = files[0].mtime;
    project.claude.lastActivity = new Date(newest).toISOString();
    project.claude.active = now - newest <= activeMs;
  }

  const collected = [];
  for (const { file, mtime } of files) {
    const sessionActive = now - mtime <= activeMs;
    let parsed;
    try {
      const { text, fromStart } = readTail(file, readBytes);
      parsed = parseTranscriptTail(text, { fromStart }).delegations;
    } catch {
      failed.add("transcripts"); // Unreadable file never throws, but its delegations were not seen.
      continue;
    }
    for (const delegation of parsed) {
      if (!sessionActive && delegation.state === "running") {
        // A dangling tool_use whose session stopped updating is not "running" anymore.
        const ended = { ...delegation, state: "ended" };
        delete ended.ok;
        collected.push(ended);
      } else if (sessionActive) {
        collected.push(delegation);
      }
    }
  }

  project.delegations = collected
    .sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt))
    .slice(0, MAX_DELEGATIONS);
  // Additive and omitted when every source was read, so a healthy payload is unchanged.
  if (failed.size) project.partial = [...failed].sort();
  return project;
}

// Watch-only roots: the three project rooms plus Izu Office itself (shown in the hub room).
// Kept apart from cli-bridge's projectRoots so the Codex runner allowlist is never widened.
const defaultCodex = new CodexActivity(defaultActivity);
export const watchRoots = new Map([...projectRoots, ["izu", "G:\\AI-Workstation\\Izu Office"]]);

export function watchProjects({
  roots = watchRoots,
  claudeHome = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
  now = Date.now(),
  activeMs = DEFAULT_ACTIVE_MS,
  readBytes = DEFAULT_READ_BYTES,
  listWorktrees = cachedWorktrees,
  caseInsensitive = CASE_INSENSITIVE_FS,
  activity = defaultActivity,
  // Codex Desktop source: on for the shared default activity, off for injected test instances unless passed in.
  codex = activity === defaultActivity ? defaultCodex : undefined,
  since,
  epoch,
} = {}) {
  const projects = {};
  for (const [id, root] of roots) {
    projects[id] = watchProject(id, root, claudeHome, { now, activeMs, readBytes, listWorktrees, caseInsensitive, activity, codex });
  }
  return {
    projects,
    observedAt: new Date(now).toISOString(),
    // First load sends no `since`: current state only, no replayed events.
    activity: { epoch: activity.epoch, cursor: activity.cursor(), events: activity.eventsSince(since, epoch) },
  };
}

export function sessionWatch(options = {}) {
  return {
    name: "izu-session-watch",
    configureServer(server) {
      server.middlewares.use("/__izu/watch", (req, res) => {
        const reply = (code, payload) => {
          res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(payload));
        };
        const origin = req.headers.origin;
        if (req.socket.remoteAddress !== "127.0.0.1" ||
            req.headers.host !== "127.0.0.1:4173" ||
            (origin !== undefined && origin !== "http://127.0.0.1:4173") ||
            req.method !== "GET") {
          return reply(403, { error: "Chỉ cho phép ứng dụng localhost." });
        }
        const path = (req.url || "").split("?")[0];
        if (path !== "/" && path !== "") {
          return reply(404, { error: "Không tìm thấy." });
        }
        const query = new URLSearchParams((req.url || "").split("?")[1] || "");
        const since = /^[0-9]{1,9}$/.test(query.get("since") || "") ? Number(query.get("since")) : undefined;
        const epoch = /^[0-9a-f]{12}$/.test(query.get("epoch") || "") ? query.get("epoch") : undefined;
        return reply(200, watchProjects({ ...options, since, epoch }));
      });
    },
  };
}
