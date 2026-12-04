// Read-only watch module for spec 005: derive, per project room, whether a Claude
// Code session is active and which delegations (Sol/DeepSeek/Gemini) it is running.
// Data comes only from local transcript tails (plus sanitized Shared Brain notes, see
// shared-brain-reader.mjs); nothing is written and no command, prompt body, file content
// or stdout/stderr is ever returned.
import { execFile, execFileSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readSync, readdirSync, realpathSync, statSync, watch } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultActivity, parseNotification } from "./agent-activity.mjs";
import { antigravityModelLane, createAntigravityActivity, DISPATCH_LABELS, FOCUS_LABELS, segments, simpleCommandDispatch } from "./antigravity-activity.mjs";
import { ACTIVITY_LABELS, CodexActivity, MAX_SHORT_RUNS, SESSION_RECENT_MS, SHORT_RUN_MS, cleanModel, isCoreCodexModel, modelLane } from "./codex-activity.mjs";
import { containedCursorPath, createCursorActivity } from "./cursor-activity.mjs";
import { createProcessSensor } from "./process-sensor.mjs";
import { IDE_NAMES, IDE_OPEN_LABEL, PROVIDER_ADAPTERS } from "./provider-adapters.mjs";
import { createBrainHygiene, readOnlyGitArgs, readOnlyGitOptions } from "./brain-hygiene.mjs";
import { BRAIN_PROJECTS, DEFAULT_ROOT, createBrainDiscovery, createSharedBrainCache, safeWorkspace } from "./shared-brain-reader.mjs";
import { parseIsoTimestamp } from "./src/telemetry-time.mjs";

const DEFAULT_READ_BYTES = 256 * 1024;
const HEAD_READ_BYTES = 16 * 1024;
const DEFAULT_ACTIVE_MS = 120000;
const MAX_DELEGATIONS = 20;
const MAX_SESSIONS = 5;
const MAX_PARSED_TAILS = 128;
const MAX_SHORT_RUN_SESSIONS = 128;
const MAX_LABEL = 80;
const GIT_TIMEOUT_MS = 2000;
const WORKTREE_CACHE_MS = 30000;
const CLI_SPAWN_GRACE_MS = 2000;
const CODEX_SPAWN_WINDOW_MS = 60_000;
const DISPATCH_GRACE_MS = 3000;
const MAX_SSE_CLIENTS = 16;
const SSE_TICK_MS = 1000;
const SSE_HEARTBEAT_MS = 3000;
const WATCH_DEBOUNCE_MS = 35;
const POLL_ACTIVE_MS = 4500;
const GENERIC_LABEL = "đang xử lý";
// Background CLI delegations: a launch acknowledgement is not a result. Terminal task notifications settle it.
const TERMINAL_STATUS = new Set(["completed", "failed", "killed"]);
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LEDGER_MAX = 64;
const LEDGER_TTL_MS = 24 * 60 * 60 * 1000;
const CLI_LABELS = { sol: "Codex CLI", deepseek: "OpenCode CLI", gemini: "Antigravity CLI" };
// Claude tool name -> fixed activity label key (ACTIVITY_LABELS). Any other tool is "other".
const CLAUDE_TOOLS = new Map([
  ...["Read", "Glob", "Grep", "LS", "WebFetch", "WebSearch"].map((name) => [name, "read"]),
  ...["Edit", "Write", "MultiEdit", "NotebookEdit"].map((name) => [name, "edit"]),
  ...["Bash", "PowerShell"].map((name) => [name, "run"]),
  ...["Agent", "Task"].map((name) => [name, "agent"]),
]);
// `codex exec` in a read-only sandbox (or a TASK line naming a review/audit) is shown as an audit; only this boolean is kept.
const READ_ONLY = /(?:^|\s)(?:-s|--sandbox)(?:\s+|=)["']?read-only\b/;
const AUDIT_TASK = /\b(?:audit|review)\b/i;

/** A fixed activity label from a Claude tool name alone; null/unknown names are "Đang xử lý". */
export const claudeActivity = (name) => ACTIVITY_LABELS[CLAUDE_TOOLS.get(name) ?? "other"];

const timestampMs = (value) => parseIsoTimestamp(value) || 0;
const completionMs = (session) => session.completeMs ?? timestampMs(session.endedAt);
const isoOrNull = (value) => {
  const ms = parseIsoTimestamp(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

// Delegation detection. The command is split into simple commands; a heredoc body is
// data and is dropped. Shell/PowerShell variables assigned earlier in the same command
// (`OC="...opencode-cli.exe"` then `"$OC" run`) are expanded for the command word only.
const WRAPPERS = /^(?:(?:timeout|nohup|time|command|exec|start)\s+(?:\/\w+\s+)?(?:\d+[smh]?\s+)?)+/i;
const DELEGATIONS = [
  ["deepseek", /^"?(?:[^\s"']*[\\/])?opencode(?:-cli)?(?:\.exe)?"?\s+run(?:\s|$)/i],
  ["gemini", /^"?(?:[^\s"']*[\\/])?agy(?:\.exe|\.cmd)?"?(?:\s|$)/i],
];

/** The simple commands of a command line, each with its command word's variable expanded (heredoc bodies dropped). */
function simpleCommands(command) {
  const vars = new Map();
  const out = [];
  for (const segment of segments(String(command))) {
    let cmd = segment.trim().replace(/^export\s+/i, "");
    const assign = cmd.match(/^\$?([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S*))$/);
    if (assign) { vars.set(assign[1], assign[2] ?? assign[3] ?? assign[4] ?? ""); continue; }
    cmd = cmd.replace(/^(?:[A-Za-z_]\w*=\S+\s+)+/, "").replace(/^&\s*/, "").replace(WRAPPERS, "");
    out.push(cmd.replace(/^"?\$\{?(\w+)\}?"?/, (whole, name) => (vars.has(name) ? '"' + vars.get(name) + '"' : whole)));
  }
  return out;
}

/** Claude's legacy delegations plus the first dynamic model or registry CLI launch in the same tool call. */
function detectLaunches(command, agents) {
  let target = null;
  let external = null;
  for (const cmd of simpleCommands(command)) {
    const dispatch = simpleCommandDispatch(cmd);
    if (dispatch?.target === "codex" && !dispatch.unidentifiedModel) target ??= "sol";
    else if (dispatch?.agent?.model) external ??= { agent: dispatch.target, model: dispatch.agent.model, ...(dispatch.agent.provider ? { provider: dispatch.agent.provider } : {}) };
    else target ??= DELEGATIONS.find(([, pattern]) => pattern.test(cmd))?.[0] ?? null;
    const word = cmd.match(/^"([^"]*)"|^'([^']*)'|^(\S+)/);
    const head = (word?.[1] ?? word?.[2] ?? word?.[3] ?? "").split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|ps1|bat)$/, "");
    const agent = head && agents.find((entry) => entry.commandMatch.includes(head));
    if (agent) external ??= { agent: agent.id };
  }
  return { target, external };
}

// ---------- office-agents.json: optional external agents (read-only registry) ----------
export const OFFICE_AGENTS_FILE = join(dirname(fileURLToPath(import.meta.url)), "office-agents.json");
const AGENTS_MAX_BYTES = 16 * 1024;
const AGENTS_MAX = 16;
const AGENTS_TTL_MS = 8000;
const AGENT_ID = /^[a-z0-9][a-z0-9-]{1,31}$/;
const AGENT_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ._·+()-]*$/u;
const AGENT_SECRETS = [
  /^(?:AKIA|ASIA|AIDA|AROA)[A-Z0-9]{12,}$/i,
  /^(?:sk|pk|rk|gh[pousr]|xox[abprs]|akia)[-_]/i,
  /[0-9a-f]{8}-[0-9a-f]{4}-/i,
  /[0-9a-f]{32}/i,
];
const COMMAND_WORD = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const RESERVED_IDS = new Set(["neon", "claude", "codex", "constructor", "prototype"]);
// Words that already have a meaning (core CLIs) or that would match ordinary shell use.
const RESERVED_WORDS = new Set(["claude", "codex", "agy", "cursor", "cursor-agent", "code", "antigravity",
  "git", "node", "npm", "npx", "python", "py", "cmd", "powershell", "pwsh", "bash", "sh", "echo", "cd"]);
const LOG_DIR = /^[A-Za-z]:[\\/][^<>:"|?*\x00-\x1f]{0,240}$/;

function laneText(value, max) {
  const label = typeof value === "string" ? value.normalize("NFC") : "";
  return label.length <= max && AGENT_TEXT.test(label) &&
    !AGENT_SECRETS.some((pattern) => pattern.test(label.trimEnd())) ? label : null;
}

/**
 * Validated registry entries: { id, name, short, role, commandMatch, logDir }. Anything malformed is skipped; a malformed
 * file gives []. Never throws.
 */
export function parseOfficeAgents(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch { return []; }
  const list = Array.isArray(data?.agents) ? data.agents : [];
  const out = [];
  const ids = new Set();
  const words = new Set();
  const label = (value, max) => laneText(typeof value === "string" ? value.trim() : value, max);
  for (const raw of list.slice(0, AGENTS_MAX)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const id = raw.id;
    if (typeof id !== "string" || !AGENT_ID.test(id) || RESERVED_IDS.has(id) || id === "cursor" || id.startsWith("model-") || ids.has(id)) continue;
    const name = label(raw.name, 32);
    const short = label(raw.short ?? raw.name, 16);
    const role = label(raw.role ?? "Tác nhân ngoài", 24);
    if (!name || !short || !role) continue;
    const commandMatch = (Array.isArray(raw.commandMatch) ? raw.commandMatch : []).slice(0, 8)
      .filter((word) => typeof word === "string").map((word) => word.trim().toLowerCase())
      .filter((word) => COMMAND_WORD.test(word) && !RESERVED_WORDS.has(word) && !words.has(word));
    if (!commandMatch.length) continue; // without a command word the agent can never be attributed to a project
    const logDir = typeof raw.logDir === "string" && LOG_DIR.test(raw.logDir) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw.logDir) ? raw.logDir : "";
    for (const word of commandMatch) words.add(word);
    ids.add(id);
    out.push({ id, name, short, role, commandMatch: [...new Set(commandMatch)], logDir });
  }
  return out;
}

/** The optional registry. Keep the array API and expose whether its contents could be read. */
export function createOfficeAgents({ file = OFFICE_AGENTS_FILE, ttlMs = AGENTS_TTL_MS } = {}) {
  let checkedAt = -Infinity;
  let stamp = "";
  let value = [];
  let partial = false;
  const read = (now = Date.now()) => {
    if (now >= checkedAt && now - checkedAt < ttlMs) return value;
    checkedAt = now;
    let fd;
    try {
      fd = openSync(file, "r");
      const { size, mtimeMs, ctimeMs, ino } = fstatSync(fd);
      const next = `${size}:${mtimeMs}:${ctimeMs}:${ino}`;
      if (next === stamp) return value;
      partial = true;
      value = [];
      if (size <= AGENTS_MAX_BYTES) {
        const buf = Buffer.alloc(AGENTS_MAX_BYTES + 1);
        const count = readSync(fd, buf, 0, buf.length, 0);
        if (count <= AGENTS_MAX_BYTES) {
          const text = buf.toString("utf8", 0, count);
          if (Array.isArray(JSON.parse(text)?.agents)) { value = parseOfficeAgents(text); partial = false; }
        }
      }
      stamp = next;
    } catch (error) {
      stamp = "";
      value = [];
      partial = error?.code !== "ENOENT";
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    return value;
  };
  read.file = file;
  read.invalidate = () => { checkedAt = -Infinity; stamp = ""; };
  Object.defineProperty(read, "partial", { get: () => partial });
  return read;
}

/** Newest mtime (ms) of a .jsonl/.log file directly in `dir` (bounded listing; contents are never read); 0 when none. */
const logCache = new Map();
function newestLog(dir, now) {
  const hit = logCache.get(dir);
  if (hit && now >= hit.at && now - hit.at < 3000) return hit.value;
  let value = 0;
  try {
    const names = readdirSync(dir).filter((name) => /\.(?:jsonl|log)$/i.test(name)).slice(0, 256);
    for (const name of names) { try { value = Math.max(value, statSync(join(dir, name)).mtimeMs); } catch { /* skipped */ } }
  } catch { value = 0; }
  logCache.set(dir, { at: now, value });
  if (logCache.size > 32) logCache.delete(logCache.keys().next().value);
  return value;
}

// Replace obvious secrets in a label; never leaves the module.
function redactSecrets(text) {
  return String(text)
    .replace(/\bsk-[A-Za-z0-9_-]{4,}/g, "[đã ẩn]")
    .replace(/\bghp_[A-Za-z0-9]{4,}/g, "[đã ẩn]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "[đã ẩn]")
    .replace(/\b(?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi, "[đã ẩn]")
    .replace(/(?:(?<![A-Za-z])[A-Za-z]:[\\/]+users[\\/]|(?<![\w/~.-])(?:~[\\/]|\/(?:home|users)\/))(?:(?![;,](?=\s|$))[^|)\]`'"\r\n])*/gi, "[đã ẩn]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[đã ẩn]")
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
// `lastTool` is the newest tool_use name (only its fixed label leaves the watcher). A run start is verified by the
// start of the file or a visible gap longer than `gapMs`.
// `model` is the newest assistant message model that passes the allowlist (MODEL_PATTERN). `externals` are Bash/PowerShell
// launches of an office-agents.json CLI (`agents`): agent id and times only, never the command.
export function parseTranscriptTail(text, { fromStart = false, gapMs = DEFAULT_ACTIVE_MS, agents = [] } = {}) {
  const lines = String(text).split("\n");
  const delegations = new Map();
  const externals = new Map(); // tool_use id -> { agent, startedAt, endedAt, background }
  let model = null;
  let modelMs = -Infinity;
  const byTask = new Map(); // backgroundTaskId -> delegation, within this one parent transcript
  const notifications = [];
  let lastTimestamp = null;
  let lastTimestampMs = -Infinity;
  let lastTool = null;
  let runStartedAt = null;
  let firstTimestampMs = 0;
  let runPrevMs = 0;
  let turnOpen = null;
  let turnEvidenceMs = 0;
  let promptMs = 0;
  const shortRuns = [];
  const markTurn = (open, ms) => { turnOpen = open; turnEvidenceMs = Number.isFinite(ms) ? ms : 0; };

  for (let i = fromStart ? 0 : 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (!record || typeof record !== "object") continue;
    const type = record.type;
    if (type !== "assistant" && type !== "user") continue;

    const ms = parseIsoTimestamp(record.timestamp);
    const stamp = Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    if (stamp !== null) {
      if (ms > lastTimestampMs) {
        lastTimestampMs = ms;
        lastTimestamp = stamp;
      }
      if (ms > 0) {
        if (!firstTimestampMs) firstTimestampMs = ms;
        if ((fromStart && !runPrevMs) || (runPrevMs && ms - runPrevMs > gapMs)) {
          runStartedAt = stamp;
          lastTool = null;
        }
        runPrevMs = Math.max(runPrevMs, ms);
      }
    }

    const parts = Array.isArray(record.message?.content) ? record.message.content : [];
    if (type === "assistant") {
      const stop = record.message?.stop_reason;
      if (stop === "end_turn") {
        markTurn(false, ms);
        if (!record.isSidechain && ms >= promptMs && promptMs > 0) {
          if (ms - promptMs < SHORT_RUN_MS) {
            shortRuns.push({ startedMs: promptMs, endedMs: ms });
            if (shortRuns.length > MAX_SHORT_RUNS) shortRuns.shift();
          }
          promptMs = 0;
        }
      }
      else if (parts.some((part) => part?.type === "tool_use") || stop === "tool_use") markTurn(true, ms);
      const seenModel = cleanModel(record.message?.model);
      if (seenModel && (Number.isFinite(ms) ? ms : 0) >= modelMs) { model = seenModel; modelMs = Number.isFinite(ms) ? ms : 0; }
      for (const part of parts) {
        if (!part || part.type !== "tool_use") continue;
        if (typeof part.name === "string") lastTool = part.name;
        if (part.name !== "Bash" && part.name !== "PowerShell") continue;
        if (typeof part.input?.command !== "string") continue;
        const { target, external } = detectLaunches(part.input.command, agents);
        if (external && typeof part.id === "string") externals.set(part.id, { ...external, startedAt: stamp, endedAt: null, background: part.input.run_in_background === true });
        if (!target || typeof part.id !== "string") continue;
        const entry = {
          id: part.id,
          target,
          label: delegationLabel(part.input.command),
          state: "running",
          startedAt: stamp,
        };
        if (target === "sol" && (READ_ONLY.test(part.input.command) || AUDIT_TASK.test(entry.label))) entry.audit = true;
        if (part.input.run_in_background === true) { entry.background = true; entry.outcome = "pending"; entry.evidenceMs = timestampMs(entry.startedAt); }
        delegations.set(part.id, entry);
      }
    } else {
      const interrupted = Boolean(record.toolUseResult?.interrupted);
      const notice = taskNotification(record, stamp);
      const toolResult = parts.some((part) => part?.type === "tool_result");
      const prompt = !toolResult && !notice && !record.isMeta && !record.isSidechain && record.origin?.kind !== "task-notification" &&
        ((typeof record.message?.content === "string" && record.message.content.trim()) || parts.some((part) => part?.type === "text" || part?.type === "image"));
      if (prompt || toolResult) markTurn(true, ms);
      if (prompt && ms > 0) promptMs = ms;
      if (interrupted) promptMs = 0;
      if (notice) {
        notifications.push(notice);
        const launch = byTask.get(notice.taskId);
        if (launch) observe(launch, notice);
      }
      for (const part of parts) {
        if (!part || part.type !== "tool_result") continue;
        const external = externals.get(part.tool_use_id);
        if (external && !external.background && !external.endedAt) external.endedAt = stamp ?? external.startedAt;
        const running = delegations.get(part.tool_use_id);
        if (!running || running.state !== "running") continue;
        if (running.background) {
          const taskId = record.toolUseResult?.backgroundTaskId;
          if (!(part.is_error || interrupted) && typeof taskId === "string" && TASK_ID.test(taskId)) {
            // Launch acknowledged: the child may still be running. Completion stays unconfirmed until a notification.
            running.taskId = taskId;
            running.acknowledgedAt = stamp;
            running.evidenceMs = Math.max(running.evidenceMs ?? 0, timestampMs(stamp));
            byTask.set(taskId, running);
            continue;
          }
          running.state = "ended";
          running.acknowledgedAt = stamp;
          if (part.is_error || interrupted) { running.ok = false; running.outcome = "failed"; running.endedAt = stamp; }
          else running.outcome = "unknown"; // no task id: it can never be matched, so it is never live
          continue;
        }
        running.state = "ended";
        running.ok = !(part.is_error || interrupted);
        running.endedAt = stamp;
      }
    }
  }

  return {
    delegations: [...delegations.values()]
      .sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt))
      .slice(0, MAX_DELEGATIONS),
    lastTimestamp,
    notifications,
    lastTool,
    runStartedAt,
    firstTimestampMs,
    model,
    turnOpen,
    turnEvidenceMs,
    shortRuns,
    externals: [...externals.values()],
  };
}

/** A `<task-notification>` of any status (ids and status word only; the summary and output file are never read). */
function taskNotification(record, at) {
  if (record.origin?.kind !== "task-notification") return null;
  const content = record.message?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? (content.find((part) => typeof part?.text === "string")?.text ?? "") : "";
  const parsed = parseNotification(text);
  if (!parsed || !parsed.taskId || !parsed.status) return null;
  return { taskId: parsed.taskId, toolUseId: parsed.toolUseId, status: parsed.status, at };
}

/**
 * A notice matched to a launch (same parent transcript, same task id, and the same tool call when it names one).
 * Any matched notice is evidence about that task and extends its live window; only the first terminal notice for a
 * still-pending launch settles it. Unrelated writes to the parent are not evidence and never reach this function.
 */
function observe(launch, notice) {
  if (notice.toolUseId !== null && notice.toolUseId !== launch.id) return false;
  launch.evidenceMs = Math.max(launch.evidenceMs ?? 0, timestampMs(notice.at));
  if (launch.outcome !== "pending" || !TERMINAL_STATUS.has(notice.status)) return false;
  launch.state = "ended";
  launch.outcome = notice.status;
  launch.ok = notice.status === "completed";
  launch.notifiedAt = notice.at; // when the parent was told, not when the child exited; report delivery is not implied
  return true;
}

/**
 * Bounded in-memory memory of background launches, so a launch seen on an earlier poll can still be matched after it
 * leaves the transcript tail or the parent goes quiet. Nothing is persisted: a restarted watcher starts empty and can
 * only correlate what is still inside the tail. Entries are dropped by count and by age.
 */
export function createDelegationLedger({ max = LEDGER_MAX, ttlMs = LEDGER_TTL_MS } = {}) {
  const entries = new Map();
  const latestByProject = new Map();
  const keyOf = (project, file, taskId) => `${project}\0${pathIdentity(file)}\0${taskId}`;
  const prune = (now) => {
    for (const [key, entry] of entries) if (now - entry.firstSeenMs > ttlMs) entries.delete(key);
    while (entries.size > max) {
      let oldest = null;
      for (const [key, entry] of entries) if (!oldest || entry.startedMs < oldest.entry.startedMs) oldest = { key, entry };
      entries.delete(oldest.key);
    }
  };
  return {
    get size() { return entries.size; },
    /** Takes one session's parsed tail; returns its delegations plus background launches that have left the tail. */
    reconcile(project, file, parsed, now) {
      const inTail = new Set();
      const ascending = [...parsed.delegations].sort((a, b) => timestampMs(a.startedAt) - timestampMs(b.startedAt));
      for (const delegation of ascending) {
        inTail.add(delegation.id);
        if (!delegation.background || !delegation.taskId) continue;
        const key = keyOf(project, file, delegation.taskId);
        const known = entries.get(key);
        if (known && known.outcome !== "pending" && delegation.outcome === "pending") {
          Object.assign(delegation, { state: "ended", outcome: known.outcome, ok: known.ok, notifiedAt: known.notifiedAt });
        }
        entries.set(key, { project, file, id: delegation.id, target: delegation.target, label: delegation.label, startedAt: delegation.startedAt,
          acknowledgedAt: delegation.acknowledgedAt ?? null, taskId: delegation.taskId, outcome: delegation.outcome, ok: delegation.ok,
          notifiedAt: delegation.notifiedAt ?? null, startedMs: timestampMs(delegation.startedAt), firstSeenMs: known?.firstSeenMs ?? now,
          evidenceMs: Math.max(known?.evidenceMs ?? 0, delegation.evidenceMs ?? 0),
          ...(delegation.audit ? { audit: true } : {}) });
      }
      for (const notice of parsed.notifications ?? []) {
        const entry = entries.get(keyOf(project, file, notice.taskId));
        if (entry) observe(entry, notice); // entries carry the same fields observe() reads and writes
      }
      const withNotification = (delegation) => {
        const entry = delegation.taskId ? entries.get(keyOf(project, file, delegation.taskId)) : null;
        if (delegation.outcome === "pending" && entry && entry.outcome !== "pending") {
          return { ...delegation, state: "ended", outcome: entry.outcome, ok: entry.ok, notifiedAt: entry.notifiedAt };
        }
        return delegation;
      };
      const extra = [];
      for (const entry of entries.values()) {
        if (entry.project !== project || pathIdentity(entry.file) !== pathIdentity(file) || inTail.has(entry.id)) continue;
        extra.push({ id: entry.id, target: entry.target, label: entry.label, state: entry.outcome === "pending" ? "running" : "ended", startedAt: entry.startedAt,
          background: true, outcome: entry.outcome, acknowledgedAt: entry.acknowledgedAt, evidenceMs: entry.evidenceMs,
          ...(entry.audit ? { audit: true } : {}),
          ...(entry.outcome === "pending" ? {} : { ok: entry.ok, notifiedAt: entry.notifiedAt }) });
      }
      prune(now);
      return { ...parsed, delegations: [...parsed.delegations, ...extra].map(withNotification) };
    },
    /**
     * The newest observed delegation of a project, foreground included, kept in RAM so the summary survives its parent
     * leaving the newest MAX_SESSIONS or its launch leaving the readable tail. One snapshot per project, held for at most
     * ttlMs after its launch, and lost on restart. A launch without a valid timestamp (missing or malformed) is never a candidate: its age cannot be known, so it cannot form the summary (it still appears in project.delegations). `observed` is this
     * poll's {file, delegation, ...} list; a later launch replaces the snapshot, an older one never does, and the snapshot's
     * own entry (same file and tool call) refreshes it, so a matched terminal notice can still update its outcome.
     */
    latest(project, observed, now, activeMs) {
      let current = latestByProject.get(project);
      if (current && now - current.anchorMs > ttlMs) { latestByProject.delete(project); current = undefined; }
      const identity = (file, delegation) => `${pathIdentity(file)}\0${delegation.id}`;
      const snapshot = (item) => {
        const startedMs = timestampMs(item.delegation.startedAt);
        return { key: identity(item.file, item.delegation), delegation: item.delegation, startedMs, anchorMs: startedMs, seenMs: now };
      };
      // The same cutoff applies to what is observed: a launch without a valid timestamp, or older than ttlMs, is never (re)inserted, even while its transcript stays in view.
      const candidates = observed.filter((item) => { const started = timestampMs(item.delegation.startedAt); return started > 0 && now - started <= ttlMs; });
      if (current) {
        const same = candidates.find((item) => identity(item.file, item.delegation) === current.key);
        if (same) current = { ...current, delegation: same.delegation, seenMs: now };
      }
      let newest = null;
      for (const item of candidates) if (!newest || timestampMs(item.delegation.startedAt) > timestampMs(newest.delegation.startedAt)) newest = item;
      if (newest && (!current || timestampMs(newest.delegation.startedAt) > current.startedMs)) current = snapshot(newest);
      if (!current) return null;
      latestByProject.set(project, current);
      while (latestByProject.size > max) latestByProject.delete(latestByProject.keys().next().value);
      // Out of view, a snapshot is judged only by what it last proved: a background task by its own evidence, a foreground call by when its parent was last seen active.
      return settleLiveness(current.delegation, now, activeMs, now - current.seenMs <= activeMs);
    },
  };
}

/**
 * Liveness of one delegation at `now`. A foreground call is running while its parent session is active. A background
 * task is running only while evidence belonging to it (its launch, its acknowledgement, a matched notice) is inside the
 * window: unrelated parent writes neither extend it nor revive a task that has become unknown.
 */
function settleLiveness(delegation, now, activeMs, sessionActive) {
  if (delegation.state !== "running") return delegation;
  const fresh = delegation.background ? now - (delegation.evidenceMs ?? 0) <= activeMs : sessionActive;
  if (fresh) return delegation;
  const ended = { ...delegation, state: "ended" };
  delete ended.ok;
  if (ended.background) ended.outcome = "unknown"; // launched, outcome unknown; a later matched terminal notice can still settle it
  return ended;
}

function processEvidence(snapshot, id, registry, canConfirm) {
  if (!snapshot?.available || snapshot.stale) return null;
  const live = snapshot.byProject.get(id) ?? {};
  const exits = snapshot.seenExit?.get(id) ?? {};
  const extras = new Set(["gemini", ...registry.map((agent) => agent.id)]);
  const gone = (target, since, allowAbsence = true) => {
    if (since <= 0 || typeof target !== "string") return false;
    const coreCodex = target === "codex" || target === "sol";
    const antigravityModel = target.startsWith("model-gemini-");
    const modelTarget = target.startsWith("model-") && !antigravityModel;
    const group = target === "claude" ? "claude" : coreCodex || modelTarget ? "codex" : "extras";
    if (group === "extras" && !extras.has(target) && !antigravityModel) return false;
    const matches = (item) => {
      if (item.startedAtMs && item.startedAtMs < since - CLI_SPAWN_GRACE_MS) return false;
      if (group !== "codex") return item.target === target;
      return coreCodex ? isCoreCodexModel(item.model) : modelLane(item.model)?.id === target;
    };
    if (live[group]?.some(matches)) return false;
    return exits[group]?.some((item) => item.exitedAtMs >= since && matches(item)) ||
      (allowAbsence && canConfirm(group) && snapshot.checkedAt - since >= DISPATCH_GRACE_MS);
  };
  return { live, exits, gone, canConfirm, checkedAt: snapshot.checkedAt };
}

function settleProcessDelegation(delegation, processes) {
  if (delegation.state !== "running" || !processes?.gone(delegation.target, timestampMs(delegation.startedAt))) return delegation;
  return { ...delegation, state: "ended", outcome: "unknown" };
}

function codexWithProcesses(sessions, processes) {
  if (!processes) return sessions;
  const live = processes.live.codex ?? [];
  const exits = processes.exits.codex ?? [];
  const activityStart = (session) => Math.max(session.createdMs || 0, session.turnMs || session.startedMs || 0) || session.lastMs;
  const candidates = [];
  for (const proc of [...live, ...exits]) {
    if (!proc.startedAtMs) continue;
    for (const session of sessions) {
      if (session.kind !== proc.mode || (session.model && proc.model && session.model.toLowerCase() !== proc.model.toLowerCase())) continue;
      if (proc.exitedAtMs && proc.exitedAtMs < activityStart(session)) continue;
      const distance = Math.abs((session.createdMs || session.startedMs || session.turnMs || session.lastMs) - proc.startedAtMs);
      if (distance <= CODEX_SPAWN_WINDOW_MS) candidates.push({ proc, session, distance });
    }
  }
  // Prefer the closest pair across both live processes and exits. A rollout and a process can each be claimed once.
  candidates.sort((a, b) => a.distance - b.distance);
  const matched = new Map();
  const claimed = new Set();
  for (const { proc, session } of candidates) {
    if (matched.has(session) || claimed.has(proc)) continue;
    matched.set(session, proc);
    claimed.add(proc);
  }
  const canConfirm = processes.canConfirm("codex");
  const reconciled = sessions.map((session) => {
    if (session.kind !== "exec" && session.kind !== "cli") return session;
    const proc = matched.get(session);
    if (proc && !proc.exitedAtMs) {
      const active = !session.hasEnd && (proc.mode === "exec" || session.running || session.turnMs > 0);
      return { ...session, model: session.model ?? proc.model, running: active,
        startedMs: active ? session.startedMs || session.turnMs || proc.startedAtMs : 0 };
    }
    if (!session.running || (!proc && (!canConfirm || processes.checkedAt - activityStart(session) < CLI_SPAWN_GRACE_MS))) return session;
    return { ...session, running: false, startedMs: 0 };
  });
  for (const proc of live) {
    if (claimed.has(proc)) continue;
    reconciled.push({ model: proc.model, running: true, startedMs: proc.startedAtMs, lastMs: proc.startedAtMs, label: ACTIVITY_LABELS.other });
  }
  for (const proc of exits) reconciled.push({ model: proc.model, running: false, lastMs: proc.exitedAtMs });
  return reconciled;
}

/** One optional, privacy-minimal summary of a project's newest delegation: no command, prompt, output, path, id or model. */
function summarize(delegation) {
  const background = delegation.background === true;
  const outcome = background ? delegation.outcome
    : delegation.state === "running" ? "pending" : delegation.ok === true ? "completed" : delegation.ok === false ? "failed" : "unknown";
  return {
    caller: "claude",
    cli: CLI_LABELS[delegation.target],
    mode: background ? "background" : "foreground",
    launchedAt: delegation.startedAt ?? null,
    returnedAt: (background ? delegation.acknowledgedAt : delegation.endedAt) ?? null,
    notifiedAt: delegation.notifiedAt ?? null,
    live: delegation.state === "running",
    outcome,
    reportDelivery: "unverified",
  };
}

function transcriptDirectory(claudeHome, root) {
  return join(claudeHome, "projects", String(root).normalize("NFC").replace(/[^a-z0-9_-]/gi, "-"));
}

// Identity of a path for deduplication: lower-cased on Windows (case-insensitive file
// system), exact elsewhere. `caseInsensitive` is injectable so tests cover both modes.
export const CASE_INSENSITIVE_FS = process.platform === "win32";
export const pathIdentity = (path, caseInsensitive = CASE_INSENSITIVE_FS) => {
  const nfc = String(path).normalize("NFC");
  return caseInsensitive ? nfc.toLowerCase() : nfc;
};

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
    const out = execFileSync("git", [...readOnlyGitArgs, "-C", String(root), "worktree", "list", "--porcelain", "-z"], {
      ...readOnlyGitOptions(), stdio: ["ignore", "pipe", "ignore"],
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

const readWorktrees = (file, args, options, finish) =>
  execFile(file, [...readOnlyGitArgs, ...args], { ...options, ...readOnlyGitOptions() }, finish);

export function createWorktreeCache({ ttlMs = WORKTREE_CACHE_MS, timeoutMs = GIT_TIMEOUT_MS, execGit = readWorktrees, onChange, signal } = {}) {
  const entries = new Map();
  return (root, now = Date.now()) => {
    if (signal?.aborted) return [];
    const hit = entries.get(root);
    if (hit && (hit.pending || (now >= hit.at && now - hit.at < ttlMs))) return hit.paths;
    const entry = { at: now, paths: hit?.paths ?? [], lastOkAt: hit?.lastOkAt ?? now, pending: true };
    entries.set(root, entry);
    const finish = (error, stdout) => {
      entry.pending = false;
      if (signal?.aborted) return;
      if (error && now - entry.lastOkAt < 3 * ttlMs) return;
      if (!error) entry.lastOkAt = now;
      const paths = error ? [] : parseWorktreeList(stdout);
      const changed = paths.length !== entry.paths.length || paths.some((path, i) => path !== entry.paths[i]);
      entry.paths = paths;
      if (changed) onChange?.(root);
    };
    try {
      execGit("git", ["-C", String(root), "worktree", "list", "--porcelain", "-z"], {
        timeout: timeoutMs, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024,
        ...(signal ? { signal } : {}),
      }, finish);
    } catch (error) { finish(error); }
    return hit?.paths ?? [];
  };
}

// Read only the first valid assistant/user timestamp within `HEAD_READ_BYTES` of offset 0.
function readHeadStartMs(fd, size) {
  try {
    const length = Math.min(size, HEAD_READ_BYTES);
    if (length <= 0) return 0;
    const buffer = Buffer.alloc(length);
    const count = readSync(fd, buffer, 0, length, 0);
    if (count <= 0) return 0;
    const text = buffer.toString("utf8", 0, count);
    const lines = text.split("\n");
    const limit = count < size && !text.endsWith("\n") ? lines.length - 1 : lines.length;
    for (let i = 0; i < limit; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (!record || typeof record !== "object") continue;
      if (record.type !== "assistant" && record.type !== "user") continue;
      const ms = parseIsoTimestamp(record.timestamp);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
  } catch { /* fall back cleanly */ }
  return 0;
}

// Read only the last `readBytes` of a file via the low-level fs API; never the whole file.
function readTail(file, readBytes) {
  const fd = openSync(file, "r");
  try {
    const { size, ino, birthtimeMs, mtimeMs, ctimeMs } = fstatSync(fd);
    const fromStart = size <= readBytes;
    const offset = fromStart ? 0 : size - readBytes;
    const length = fromStart ? size : readBytes;
    const buffer = Buffer.alloc(length);
    const count = readSync(fd, buffer, 0, length, offset);
    const headStartMs = !fromStart ? readHeadStartMs(fd, size) : 0;
    return { text: buffer.toString("utf8", 0, count), fromStart, headStartMs, size, mtimeMs, ctimeMs, ino,
      identity: `${ino}:${birthtimeMs}`, complete: count === length };
  } finally {
    closeSync(fd);
  }
}

const watchState = new WeakMap(); // parse and poll history belong to the activity epoch
const tailStamp = ({ size, mtimeMs, ctimeMs, ino }, readBytes) => `${size}:${mtimeMs}:${ino}:${readBytes}:${ctimeMs}`;

function parsedTail(entry, { tails, readBytes, activeMs, agents, parseKey }) {
  const stamp = tailStamp(entry, readBytes);
  const hit = tails.get(entry.key);
  tails.delete(entry.key);
  if (hit?.stamp === stamp && hit.parseKey === parseKey) {
    tails.set(entry.key, hit);
    return hit;
  }
  const { text, fromStart, headStartMs, size, identity, complete, ...stat } = readTail(entry.file, readBytes);
  const parsed = { tail: parseTranscriptTail(text, { fromStart, gapMs: activeMs, agents }), fromStart, headStartMs, size, identity, stamp, parseKey };
  // A writer can append or replace a file between stat and open. Cache only the matching complete read.
  if (complete && tailStamp({ size, ...stat }, readBytes) === stamp) {
    tails.set(entry.key, parsed);
    if (tails.size > MAX_PARSED_TAILS) tails.delete(tails.keys().next().value);
  }
  return parsed;
}

function watchProject(id, paths, claudeHome, { now, activeMs, readBytes, caseInsensitive, activity, codex, ledger, runStarts, activeStarts,
  agents, processes, useSensor, tails, parseKey, seenShortRuns, baselineShortRuns, shortRuns }) {
  const directories = [];
  const seenDirectories = new Set();
  for (const p of paths) {
    const directory = transcriptDirectory(claudeHome, p);
    const key = pathIdentity(directory, caseInsensitive);
    if (seenDirectories.has(key)) continue;
    seenDirectories.add(key);
    directories.push(directory);
  }
  const project = { claude: { active: false, lastActivity: null, sessions: 0 }, delegations: [], agents: [], lastPrompt: null };
  // Internal only (never sent as is): what projectRoles turns into fixed activity labels and run start times.
  // `sessions`: Codex parent/exec sessions; `claudeModel`: newest transcript's model; `externals`: registry CLI launches.
  const run = { claude: null, codex: null, sol: null, sessions: [], claudeModel: null, externals: [] };
  // Sources that could not be read. A missing transcript directory is a genuinely empty project, not a failure.
  const failed = new Set();

  // A completion is new when its transcript evidence first appears, even if the log was flushed late.
  const shortRunsAfterMs = now - SESSION_RECENT_MS;
  const noteShortRun = (provider, session, lane, { startedMs, endedMs }) => {
    if (endedMs <= shortRunsAfterMs || endedMs > now) return;
    const sessionKey = `${provider}\0${session}`;
    const runKey = `${startedMs}:${endedMs}`;
    let keys = seenShortRuns.get(sessionKey);
    if (keys?.has(runKey)) return;
    if (!keys) keys = new Set();
    keys.add(runKey);
    if (keys.size > MAX_SHORT_RUNS) keys.delete(keys.values().next().value);
    seenShortRuns.delete(sessionKey);
    seenShortRuns.set(sessionKey, keys);
    if (seenShortRuns.size > MAX_SHORT_RUN_SESSIONS) seenShortRuns.delete(seenShortRuns.keys().next().value);
    if (!baselineShortRuns) shortRuns.push({ project: id, lane, session, startedMs, endedMs });
  };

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
          try {
            const { size, mtimeMs, ctimeMs, ino } = statSync(file);
            return [{ file, key, size, mtimeMs, ctimeMs, ino }];
          } catch { failed.add("transcripts"); failed.add("agents"); return []; }
        }));
    } catch (error) {
      // A missing directory means no sessions yet; any other error means we could not look.
      // Undiscovered transcripts also hide their subagents, which are read from those parents.
      if (error?.code !== "ENOENT") { failed.add("transcripts"); failed.add("agents"); }
    }
  }
  // Newest MAX_SESSIONS transcripts across the root and its registered worktrees.
  files = files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_SESSIONS);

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
    const seen = codex?.observe(id, paths, now, activeMs, processes?.live.codex, shortRunsAfterMs);
    if (seen) {
      project.agents = [...project.agents, ...seen.agents].sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt)).slice(0, 20);
      const later = (value) => timestampMs(value?.at);
      if (later(seen.lastPrompt) > later(project.lastPrompt)) project.lastPrompt = seen.lastPrompt;
      if (seen.activity) run.codex = seen.activity;
      if (Array.isArray(seen.sessions)) run.sessions = seen.sessions;
      for (const item of seen.shortRuns ?? []) {
        const lane = isCoreCodexModel(item.model) ? "codex" : modelLane(item.model)?.id;
        if (lane) noteShortRun("codex", item.session, lane, item);
      }
      if (seen.partial) failed.add("agents");
    }
  } catch {
    // An unreadable Codex home never breaks the watch payload, but the worker count is partial.
    failed.add("agents");
  }
  run.sessions = codexWithProcesses(run.sessions, processes);
  const liveClaude = processes?.live.claude ?? [];
  const claudeCli = liveClaude.reduce((best, proc) => !best || proc.startedAtMs > best.startedAtMs ? proc : best, null);
  const claudeExits = processes?.exits.claude ?? [];
  const claudeExit = claudeExits.reduce((last, proc) => Math.max(last, proc.exitedAtMs), 0);
  const sessionStates = [];

  project.claude.sessions = files.length;
  if (files.length) {
    const newest = files[0].mtimeMs;
    project.claude.lastActivity = new Date(newest).toISOString();
    project.claude.active = now - newest <= activeMs;
  }

  const collected = [];
  const everySeen = []; // every delegation read this poll, for the newest-delegation summary (no extra reads)
  for (const entry of files) {
    const { file, key: fileKey, mtimeMs: mtime } = entry;
    const sessionActive = now - mtime <= activeMs;
    let parsed;
    let sessionFresh = false;
    try {
      const { tail, fromStart, headStartMs, size, identity } = parsedTail(entry, { tails, readBytes, activeMs, agents, parseKey });
      const last = timestampMs(tail.lastTimestamp);
      sessionFresh = sessionActive && (last > 0 ? now - last <= activeMs : true);
      const turnOpen = tail.turnOpen;
      const turnMs = tail.turnEvidenceMs;
      const sessionStartedMs = (fromStart ? tail.firstTimestampMs : headStartMs) || tail.firstTimestampMs || 0;
      const sessionExited = sessionStartedMs > 0 && claudeExits.some((proc) =>
        proc.startedAtMs > 0 && sessionStartedMs >= proc.startedAtMs &&
        sessionStartedMs - proc.startedAtMs <= CLI_SPAWN_GRACE_MS && turnMs <= proc.exitedAtMs);
      for (const launch of tail.externals) {
        const startedMs = timestampMs(launch.startedAt);
        const endedMs = timestampMs(launch.endedAt);
        // A launch without an end runs while its session writes; a background launch is never more than "recent" after that.
        if (startedMs > 0) run.externals.push({ agent: launch.agent, model: launch.model, provider: launch.provider,
          running: sessionFresh && !endedMs,
          startedMs, endedMs, lastMs: Math.max(startedMs, endedMs, !endedMs && sessionFresh ? mtime : 0) });
      }
      let startedAt = null;
      if (sessionFresh) {
        const key = `${id}\0${fileKey}`;
        const previous = runStarts.get(key);
        startedAt = tail.runStartedAt;
        // Join a truncated tail to previously verified evidence only when it still overlaps or follows within the run gap.
        if (!startedAt && !fromStart && previous?.identity === identity && size >= previous.size &&
            tail.firstTimestampMs > 0 && tail.firstTimestampMs - previous.last <= activeMs && last >= previous.last && now - last <= activeMs) {
          startedAt = previous.startedAt;
        }
        if (startedAt) activeStarts.set(key, { startedAt, last, size, identity });
      }
      sessionStates.push({
        file, mtime, sessionActive, sessionFresh, last, fromStart, sessionStartedMs, turnOpen, turnMs, sessionExited,
        model: tail.model, lastTool: tail.lastTool, startedAt,
        shortEnd: turnOpen === false && tail.shortRuns.at(-1)?.endedMs === turnMs ? turnMs : 0,
      });
      for (const item of tail.shortRuns) noteShortRun("claude", fileKey, "claude", item);
      // The ledger can settle a launch using observations outside the cached tail.
      parsed = ledger.reconcile(id, file, { ...tail, delegations: tail.delegations.map((item) => ({ ...item })) }, now).delegations;
    } catch {
      failed.add("transcripts"); // Unreadable file never throws, but its delegations were not seen.
      continue;
    }
    for (const delegation of parsed) {
      // A dangling foreground tool_use whose session stopped updating is not "running" anymore; a background launch
      // is judged by its own evidence and kept as "launched, outcome unknown" (see settleLiveness).
      const liveness = settleLiveness(delegation, now, activeMs, sessionFresh);
      const effective = settleProcessDelegation(liveness, processes);
      const { taskId: _taskId, evidenceMs: _evidenceMs, audit: _audit, ...visible } = effective;
      if (effective.target === "sol" && effective.state === "running" && timestampMs(effective.startedAt) >= timestampMs(run.sol?.startedAt)) {
        run.sol = { startedAt: effective.startedAt, audit: effective.audit === true };
      }
      if (sessionActive || liveness !== delegation) collected.push(visible);
      everySeen.push({ file, delegation: liveness });
    }
  }
  const sessionMatchesProc = (s, proc) =>
    s.sessionStartedMs > 0 && proc.startedAtMs > 0 &&
    s.sessionStartedMs >= proc.startedAtMs &&
    s.sessionStartedMs - proc.startedAtMs <= CLI_SPAWN_GRACE_MS;

  const activeProcs = processes ? liveClaude.filter((proc) => !sessionStates.some((s) =>
    s.turnOpen === false && s.turnMs > 0 && s.turnMs >= proc.startedAtMs &&
    processes.checkedAt <= s.turnMs && sessionMatchesProc(s, proc))) : [];
  const activeCli = activeProcs.reduce((best, proc) => !best || proc.startedAtMs > best.startedAtMs ? proc : best, null);
  const claudeCliRunning = Boolean(activeCli);

  const openDesktopSessions = sessionStates.filter((s) => s.sessionFresh && s.turnOpen === true && !s.sessionExited);
  const anyOpenDesktopTurn = openDesktopSessions.length > 0;
  const anyActiveUnclosed = sessionStates.some((s) =>
    s.sessionFresh && !s.sessionExited && s.turnOpen !== false &&
    (s.turnOpen === true || s.last > 0 || !s.fromStart));

  const cliMatched = activeCli
    ? sessionStates.filter((s) => s.sessionActive && s.last >= activeCli.startedAtMs &&
        !(s.sessionStartedMs > 0 && s.sessionStartedMs < activeCli.startedAtMs && s.turnOpen === false))
    : [];
  const pickedRun =
    cliMatched.find((s) => s.turnOpen === true && !s.sessionExited) ??
    cliMatched[0] ??
    openDesktopSessions[0] ??
    (!useSensor ? sessionStates.find((s) => s.sessionFresh && !s.sessionExited) : null);

  if (pickedRun) {
    run.claude = { tool: pickedRun.lastTool, startedAt: pickedRun.startedAt, truncated: !pickedRun.fromStart };
  }
  const modelSource =
    pickedRun?.model ? pickedRun
    : activeCli
      ? cliMatched.find((s) => s.model)
      : openDesktopSessions.find((s) => s.model) ?? sessionStates.find((s) => s.model);
  if (modelSource?.model) run.claudeModel = modelSource.model;
  run.claudeShortEnd = sessionStates.reduce((latest, s) => Math.max(latest, s.shortEnd), 0);

  // A project can contain both a Desktop transcript and an independent headless process.
  run.claudeDesktop = project.claude.active && anyOpenDesktopTurn;
  if (processes) {
    project.claude.active = Boolean(claudeCliRunning || run.claudeDesktop ||
      (!claudeExit && anyActiveUnclosed && !processes.canConfirm("claude") && project.claude.active));
    const activityMs = Math.max(timestampMs(project.claude.lastActivity), claudeCli?.startedAtMs ?? 0, claudeExit);
    if (activityMs > 0) project.claude.lastActivity = new Date(activityMs).toISOString();
    if (claudeCliRunning) {
      run.claude ??= {};
      run.claude.startedAt ??= activeCli.startedAtMs > 0 ? new Date(activeCli.startedAtMs).toISOString() : null;
      run.claudeModel ??= activeCli.model;
    }
  } else if (!anyOpenDesktopTurn && sessionStates.some((s) => s.sessionActive) && !anyActiveUnclosed) {
    project.claude.active = false;
  }
  run.claudeExitedAt = !project.claude.active ? claudeExit : 0;
  // Keyed by transcript home as well as project, so a different Claude home never inherits another home's summary.
  const latest = ledger.latest(`${pathIdentity(claudeHome, caseInsensitive)}\0${id}`, everySeen, now, activeMs);
  if (latest) project.lastDelegation = summarize(settleProcessDelegation(latest, processes));

  project.delegations = collected
    .sort((a, b) => timestampMs(b.startedAt) - timestampMs(a.startedAt))
    .slice(0, MAX_DELEGATIONS);
  // Additive and omitted when every source was read, so a healthy payload is unchanged.
  if (failed.size) project.partial = [...failed].sort();
  return { project, run };
}

// Watch-only roots: the six board projects, in room order. Kept apart from cli-bridge's projectRoots
// (the runner allowlist: hoc and auto only), so watching a project never makes it a runner target.
// A root that is not a Git checkout (davinci) is watched as a plain folder: its worktree lookup returns [] and is not partial.
const defaultCodex = new CodexActivity(defaultActivity);
const defaultLedger = createDelegationLedger();
const defaultRunStarts = new Map();
const defaultSharedBrain = createSharedBrainCache();
const defaultAntigravity = createAntigravityActivity();
const defaultCursor = createCursorActivity();
const defaultAgents = createOfficeAgents();
const defaultDiscovery = createBrainDiscovery();

/**
 * Additive per-project role summary for the flow map: Neon (Antigravity) from its own read-only source, Claude and Codex
 * from fields this watcher already computed. Claude workers are running non-"codex-" agents, Codex workers the "codex-" ones.
 * A running Claude or Codex role also carries `activity` (one of ACTIVITY_LABELS, never free text) and, when known,
 * `startedAt` (ISO) for the flow map's elapsed timer.
 */
function projectRoles(project, neon, neonPartial, run, { now, activeMs, agents, processes, cursorRole }) {
  const isCodex = (agent) => typeof agent?.agentId === "string" && agent.agentId.startsWith("codex-");
  const running = project.agents.filter((agent) => agent?.state === "running" &&
    (isCodex(agent) || !run.claudeExitedAt || timestampMs(agent.startedAt) > run.claudeExitedAt));
  const codexAgents = project.agents.filter(isCodex);
  const codexWorkers = running.filter(isCodex).length;
  const solLive = project.delegations.some((d) => d.target === "sol" && d.state === "running") ||
    (project.lastDelegation?.cli === CLI_LABELS.sol && project.lastDelegation.live === true);
  // Default/Sol sessions share the core lane until there are concurrent runs. Anchor the core card on the oldest run.
  const sessions = Array.isArray(run.sessions) ? run.sessions : [];
  const coreSessions = sessions.filter((session) => isCoreCodexModel(session.model));
  const coreRunning = coreSessions.filter((session) => session.running).sort((a, b) =>
    (a.startedMs || a.lastMs) - (b.startedMs || b.lastMs) || (a.createdMs || 0) - (b.createdMs || 0) || a.lastMs - b.lastMs);
  const parallel = coreRunning.length > 1;
  let codexLast = 0;
  for (const agent of codexAgents) codexLast = Math.max(codexLast, timestampMs(agent.lastActivityAt ?? agent.startedAt));
  for (const session of coreSessions) codexLast = Math.max(codexLast, session.lastMs);
  const claudeLast = isoOrNull(project.claude.lastActivity);
  const claudeWorkers = running.length - codexWorkers;
  const claudeActive = project.claude.active === true;
  const codexActive = codexWorkers > 0 || solLive || coreRunning.length > 0;
  // A running subagent can supply a fallback when there is no truncated parent run with an unknown start.
  const firstWorker = running.filter((agent) => !isCodex(agent)).map((agent) => isoOrNull(agent.startedAt)).filter(Boolean).sort()[0] ?? null;
  const claudeRun = claudeActive || claudeWorkers > 0
    ? timing(claudeActivity(run.claude?.tool), run.claude?.startedAt ?? (run.claude?.truncated ? null : firstWorker)) : {};
  // For concurrent sessions, each card takes its own session timing. With a single lane, retain Desktop child and
  // Claude dispatch precedence, including the audit label for a read-only `codex exec`.
  const desktop = codexWorkers > 0 && run.codex ? run.codex : null;
  const session = coreRunning[0];
  const sessionRun = session ? timing(fixedActivity(session.label), iso(session.startedMs)) : {};
  const codexRun = !codexActive ? {}
    : parallel ? sessionRun
    : desktop ? timing(fixedActivity(desktop.label), isoOrNull(desktop.startedAt))
    : solLive || !session ? timing(run.sol?.audit ? ACTIVITY_LABELS.audit : ACTIVITY_LABELS.other, isoOrNull(run.sol?.startedAt) ?? (solLive ? isoOrNull(project.lastDelegation?.launchedAt) : null))
    : sessionRun;
  const codexModel = parallel ? cleanModel(session.model)
    : [...coreSessions].sort((a, b) => b.lastMs - a.lastMs).find((item) => item.model)?.model;
  const codexLastActivity = iso(parallel ? session.lastMs : codexLast);
  const claudeModel = cleanModel(run.claudeModel);
  // The dispatch's lane identity is internal: only its fixed target and label stay on roles.neon.
  const neonRole = neon && typeof neon === "object" ? neon : { active: false };
  const { agent: dispatchAgent, done: dispatchDone, ...dispatch } = neonRole.dispatch ?? {};
  const launchMs = timestampMs(dispatch.launchedAt);
  if (dispatch.live && launchMs > 0 && dispatchAgent?.model &&
    sessions.some((session) => modelLane(session.model)?.id === dispatch.target && completionMs(session) >= launchMs)) dispatch.live = false;
  if (dispatch.live && launchMs > 0 && dispatch.target === "codex") {
    const completed = coreSessions.reduce((last, session) => Math.max(last, completionMs(session)), 0);
    if (completed >= launchMs && !coreRunning.some((session) => (session.startedMs || session.lastMs) > completed)) dispatch.live = false;
  }
  const desktopActive = dispatch.target === "claude" ? run.claudeDesktop :
    sessions.some((item) => item.kind === "parent" && item.running &&
      (dispatch.target === "codex" ? isCoreCodexModel(item.model) : dispatch.target === modelLane(item.model)?.id)) ||
      (dispatch.target === "codex" && codexWorkers > 0);
  const processEnded = dispatch.live && processes?.gone(dispatch.target, launchMs, !desktopActive);
  if (processEnded) dispatch.live = false;
  const extras = extraRoles({ sessions, coreRunning, dispatch: neonRole.dispatch ? { ...dispatch, agent: dispatchAgent, done: dispatchDone || processEnded } : null,
    externals: run.externals, agents, now, activeMs, processes, cursorRole });
  return {
    // `partial`: the Antigravity home exists but could not be fully read, so a quiet Neon is unverified.
    neon: { ...neonRole, ...(neonRole.dispatch ? { dispatch } : {}), ...(neonPartial ? { partial: true } : {}) },
    claude: { active: claudeActive, workers: claudeWorkers, ...(claudeLast ? { lastActivity: claudeLast } : {}), ...claudeRun, ...(claudeModel ? { model: claudeModel } : {}) },
    codex: { active: codexActive, workers: codexWorkers, ...(codexLastActivity ? { lastActivity: codexLastActivity } : {}), ...codexRun, ...(codexModel ? { model: codexModel } : {}) },
    // Additive dynamic lanes, omitted when there are no concurrent Sol runs or other active/recent lanes.
    ...(extras.length ? { extras } : {}),
  };
}
const timing = (activity, startedAt) => ({ activity, ...(startedAt ? { startedAt } : {}) });
const iso = (ms) => (ms > 0 ? new Date(ms).toISOString() : null);
const fixedActivity = (label) => Object.values(ACTIVITY_LABELS).includes(label) ? label : ACTIVITY_LABELS.other;
const MAX_EXTRAS = 8;
const EXTRA_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const LANE_ACTIVITIES = new Set([...Object.values(ACTIVITY_LABELS), ...Object.values(FOCUS_LABELS)]);
const isExtraId = (id) => typeof id === "string" && EXTRA_ID.test(id) && !RESERVED_IDS.has(id);

function cursorSignals(id, cursor, sensorSnapshot, processes, now) {
  const observed = cursor?.projects && Object.hasOwn(cursor.projects, id) ? cursor.projects[id] : undefined;
  const ides = new Set(sensorSnapshot?.ideByProject?.get(id));
  if (observed?.ideOpen === true) ides.add("cursor");
  const presence = Object.keys(IDE_NAMES).filter((ide) => ides.has(ide)).map((ide) => ({ id: ide, name: IDE_NAMES[ide], label: IDE_OPEN_LABEL }));
  const live = processes?.live.cursor ?? [];
  const headless = live.filter((proc) => proc.mode === "headless");
  const cliStart = headless.reduce((first, proc) => proc.startedAtMs > 0 ? Math.min(first || Infinity, proc.startedAtMs) : first, 0);
  const transcriptStart = timestampMs(observed?.startedAt);
  const transcriptLast = timestampMs(observed?.lastActivity);
  const exits = processes?.exits.cursor ?? [];
  const transcriptExit = observed?.active === true && transcriptStart && !live.length ? exits.reduce((latest, proc) =>
    proc.startedAtMs > 0 && proc.startedAtMs <= transcriptStart + CLI_SPAWN_GRACE_MS && proc.exitedAtMs >= transcriptLast
      ? Math.max(latest, proc.exitedAtMs) : latest, 0) : 0;
  const last = exits.reduce((latest, proc) => proc.mode === "headless" ? Math.max(latest, proc.exitedAtMs) : latest,
    Math.max(transcriptLast, transcriptExit, cliStart));
  const transcriptActive = observed?.active === true && !transcriptExit;
  const active = transcriptActive || headless.length > 0;
  const startedAt = transcriptActive ? iso(transcriptStart) : iso(cliStart);
  const label = typeof observed?.activity === "string" ? observed.activity.normalize("NFC") : undefined;
  const activity = transcriptActive ? fixedActivity(label) : headless.length ? ACTIVITY_LABELS.run : label && fixedActivity(label);
  const role = active || (last > 0 && now >= last && now - last <= SESSION_RECENT_MS) ? {
    ...PROVIDER_ADAPTERS.cursor.lane, active, status: active ? "running" : "recent",
    ...(activity ? { activity } : {}), ...(startedAt ? { startedAt } : {}), ...(last ? { lastActivity: iso(last) } : {}),
  } : undefined;
  return { ide: presence.length ? { open: true, ides: presence } : undefined, role };
}

function laneDispatch(value) {
  if (!value || typeof value.target !== "string" || typeof value.live !== "boolean") return null;
  const { target, live } = value;
  const label = typeof value.label === "string" ? value.label.normalize("NFC") : "";
  if (Object.hasOwn(DISPATCH_LABELS, target) ? label !== DISPATCH_LABELS[target]
    : !isExtraId(target) || !label.startsWith("Giao việc ") || !laneText(label.slice(10), 48)) return null;
  const launchedAt = isoOrNull(value.launchedAt);
  return { target, label, live, ...(launchedAt ? { launchedAt } : {}) };
}

// Build the canonical contract from the same evidence as the legacy roles, without changing them.
function projectLanes(project, registry, { neonReadFailed, cursorPartial, registryPartial, sensorPartial, claudeShortEnd, now }) {
  const { neon, claude, codex, extras = [] } = project.roles;
  const agentsFailed = project.partial?.includes("agents") === true;
  const transcriptsFailed = project.partial?.includes("transcripts") === true;
  const workersPartial = agentsFailed || transcriptsFailed;
  const family = /^(?:claude-)?(sonnet|opus|haiku)(?:-|$)/i.exec(cleanModel(claude.model) ?? "")?.[1].toLowerCase();
  const claudeName = family ? family[0].toUpperCase() + family.slice(1) : "Sonnet";
  const dispatch = laneDispatch(neon.dispatch);

  const lane = ({ id, kind, provider, name, short, role }, source, { active = source.active === true, partial = false, withWorkers = false } = {}) => {
    const last = parseIsoTimestamp(source.lastActivity);
    const age = now - last;
    const status = active ? "running" : partial ? "unknown" : age >= 0 && age <= SESSION_RECENT_MS ? "recent" : "quiet";
    const model = cleanModel(source.model);
    const activity = typeof source.activity === "string" ? source.activity.normalize("NFC") : null;
    const startedAt = active ? isoOrNull(source.startedAt) : null;
    const workers = source.workers;
    return { id, kind, provider, name, short, role, status, active,
      ...(withWorkers && !agentsFailed && Number.isInteger(workers) && workers >= 0 && workers <= 999 ? { workers } : {}),
      ...(model ? { model } : {}), ...(LANE_ACTIVITIES.has(activity) ? { activity } : {}),
      ...(startedAt ? { startedAt } : {}), ...(Number.isFinite(last) ? { lastActivity: new Date(last).toISOString() } : {}),
      ...(partial ? { partial: true } : {}) };
  };
  const lanes = [
    { ...lane(PROVIDER_ADAPTERS.antigravity.core, { ...neon, activity: neon.focus },
      { partial: neonReadFailed || neon.partial === true }), ...(dispatch ? { dispatch } : {}) },
    lane({ ...PROVIDER_ADAPTERS.claude.core, name: `Claude · ${claudeName}`, short: claudeName },
      !claude.active && claudeShortEnd ? { ...claude, lastActivity: iso(claudeShortEnd) } : claude,
      { active: claude.active || claude.workers > 0, partial: workersPartial || registryPartial || sensorPartial.claude, withWorkers: true }),
    lane(PROVIDER_ADAPTERS.codex.core, codex,
      { partial: workersPartial || registryPartial || sensorPartial.codex, withWorkers: true }),
  ];
  for (const extra of extras) {
    const { id } = extra;
    const name = laneText(extra.name, 48), short = laneText(extra.short, 16);
    if (!isExtraId(id) || !name || !short) continue;
    // A registry CLI can own a slot-like id; extraRoles already skips registered ids when assigning slots.
    if (id === "cursor") {
      lanes.push({ ...extra, ...(cursorPartial ? { partial: true } : {}) });
    } else if (id.startsWith("codex-slot-") && !registry.some((agent) => agent.id === id)) {
      lanes.push(lane({ ...PROVIDER_ADAPTERS.codex.parallel, id, name, short }, extra, { partial: agentsFailed || sensorPartial.codex }));
    } else if (id.startsWith("model-")) {
      const isAntigravity = Boolean(antigravityModelLane(extra.model));
      const descriptor = isAntigravity ? PROVIDER_ADAPTERS.antigravity.model : PROVIDER_ADAPTERS.codex.model;
      const partial = isAntigravity
        ? sensorPartial.extras || neonReadFailed || neon.partial === true
        : workersPartial || sensorPartial.codex;
      lanes.push(lane({ ...descriptor, id, name, short }, extra, { partial }));
    } else {
      lanes.push(lane({ ...PROVIDER_ADAPTERS.external.lane, id, name, short }, extra,
        { partial: registryPartial || transcriptsFailed || sensorPartial.extras || neonReadFailed || neon.partial === true }));
    }
  }
  // Source health has no running or recent role and does not take an extra role's slot.
  if (cursorPartial && !lanes.some(({ id }) => id === "cursor")) {
    lanes.push({ ...PROVIDER_ADAPTERS.cursor.lane, status: "unknown", active: false, partial: true });
  }
  return lanes;
}

/**
 * Dynamic lanes of one project, with running lanes first. Concurrent Sol slots take capacity in run order and
 * vanish when they stop running. Other lanes keep id order and are dropped after SESSION_RECENT_MS of inactivity.
 */
function extraRoles({ sessions, coreRunning, dispatch, externals, agents, now, activeMs, processes, cursorRole }) {
  const lanes = new Map();
  const lane = (identity) => {
    let entry = lanes.get(identity.id);
    if (!entry) {
      entry = { id: identity.id, name: identity.name, short: identity.short, role: identity.role, active: false, lastMs: 0, startedMs: 0,
        launchMs: 0, completeMs: 0, activity: null, ...(identity.model ? { model: identity.model } : {}) };
      lanes.set(identity.id, entry);
    }
    return entry;
  };
  const touch = (entry, { running, startedMs = 0, lastMs = 0, activity = null }) => {
    entry.lastMs = Math.max(entry.lastMs, lastMs, startedMs);
    if (!running) return;
    // The newest running source names the activity and its start.
    if (!entry.active || startedMs > entry.startedMs) { entry.startedMs = startedMs; entry.activity = activity ?? entry.activity; }
    entry.active = true;
    entry.activity ??= ACTIVITY_LABELS.other;
  };
  for (const session of sessions) {
    if (isCoreCodexModel(session.model)) continue;
    const identity = modelLane(session.model);
    if (identity) {
      const entry = lane(identity);
      entry.completeMs = Math.max(entry.completeMs, completionMs(session));
      touch(entry, { running: session.running, startedMs: session.startedMs, lastMs: session.lastMs, activity: session.label });
    }
  }
  const registry = new Map(agents.map((agent) => [agent.id, agent]));
  const resolveExtraProc = (proc) => registry.get(proc.target) ??
    (typeof proc.target === "string" && proc.target.startsWith("model-") ? antigravityModelLane(proc.model) : null);
  for (const proc of processes?.live.extras ?? []) {
    const identity = resolveExtraProc(proc);
    if (identity && identity.id === proc.target) touch(lane(identity), { running: true, startedMs: proc.startedAtMs });
  }
  for (const proc of processes?.exits.extras ?? []) {
    const identity = resolveExtraProc(proc);
    if (identity && identity.id === proc.target) touch(lane(identity), { running: false, lastMs: proc.exitedAtMs });
  }
  if (dispatch?.agent && typeof dispatch.agent.id === "string" && dispatch.agent.id === dispatch.target) {
    const identity = registry.get(dispatch.target) ?? (dispatch.target.startsWith("model-")
      ? (dispatch.agent.provider === "antigravity" ? antigravityModelLane(dispatch.agent.model) : modelLane(dispatch.agent.model))
      : null);
    const at = timestampMs(dispatch.launchedAt);
    if (identity && identity.id === dispatch.target && at > 0) {
      const entry = lane(identity);
      entry.launchMs = at;
      if (dispatch.done) entry.completeMs = Math.max(entry.completeMs, at);
      touch(entry, { running: dispatch.live === true, startedMs: at, lastMs: at, activity: ACTIVITY_LABELS.other });
    }
  }
  for (const launch of externals) {
    const identity = registry.get(launch.agent) ??
      (launch.provider === "antigravity" ? antigravityModelLane(launch.model) : modelLane(launch.model));
    if (!identity) continue;
    const entry = lane(identity);
    entry.launchMs = Math.max(entry.launchMs, launch.startedMs);
    if (launch.endedMs || processes?.gone(launch.agent, launch.startedMs)) entry.completeMs = Math.max(entry.completeMs, launch.endedMs || launch.startedMs);
  }
  for (const launch of externals) {
    const entry = lanes.get(launch.agent);
    if (entry) touch(entry, { running: launch.running && launch.startedMs > entry.completeMs,
      startedMs: launch.startedMs, lastMs: launch.lastMs, activity: ACTIVITY_LABELS.run });
  }
  // A registry logDir only refines liveness of an agent already attributed to this project; its contents are never read.
  for (const entry of lanes.values()) {
    const dir = registry.get(entry.id)?.logDir;
    if (!dir || entry.launchMs <= entry.completeMs) continue;
    const written = newestLog(dir, now);
    if (written >= entry.launchMs && now - written <= activeMs) touch(entry, { running: true, startedMs: entry.launchMs, lastMs: written, activity: entry.activity ?? ACTIVITY_LABELS.other });
  }
  let slot = 2;
  for (const session of coreRunning.slice(1, MAX_EXTRAS + 1)) {
    // Registry ids are shared across projects in the Flow Map, even if their agent is idle here.
    while (registry.has(`codex-slot-${slot}`) || lanes.has(`codex-slot-${slot}`)) slot++;
    const entry = lane({ id: `codex-slot-${slot}`, name: `Codex · Sol ${slot}`, short: `Sol ${slot}`,
      role: "Luồng song song", model: cleanModel(session.model) });
    entry.slot = slot;
    touch(entry, { running: true, startedMs: session.startedMs, lastMs: session.lastMs, activity: fixedActivity(session.label) });
    slot++;
  }
  const eligible = [...lanes.values()].filter((entry) => entry.active || (entry.lastMs > 0 && now - entry.lastMs <= SESSION_RECENT_MS));
  if (cursorRole) eligible.push(cursorRole);
  return eligible
    .sort((a, b) => Number(b.active) - Number(a.active) || (a.slot ?? Infinity) - (b.slot ?? Infinity) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_EXTRAS)
    .map((entry) => entry.id === "cursor" ? entry : ({ id: entry.id, name: entry.name, short: entry.short, role: entry.role, active: entry.active,
      ...(entry.model ? { model: entry.model } : {}),
      ...(entry.active && entry.activity ? { activity: entry.activity } : {}),
      ...(entry.active && iso(entry.startedMs) ? { startedAt: iso(entry.startedMs) } : {}),
      ...(iso(entry.lastMs) ? { lastActivity: iso(entry.lastMs) } : {}) }));
}

export const watchRoots = new Map([
  ["hoc", "G:\\AI-Workstation\\Projects\\Hoc-List"],
  ["cotk", "G:\\AI-Workstation\\Projects\\COTK"],
  ["davinci", "G:\\AI-Workstation\\LocalAI\\Davinci-edit"],
  ["auto", "G:\\AI-Workstation\\Projects\\COTK-Auto-Bot"],
  ["ocr", "G:\\AI-Workstation\\Projects\\OCR"],
  ["izu", "G:\\AI-Workstation\\Izu Office"],
]);
// BRAIN_INDEX.md designates this worktree. The watch root is read-only and is never a hygiene fallback.
const HOC_HYGIENE_CHECKOUT = "G:\\AI-Workstation\\Projects\\Hoc-List-wt\\food-tower-v2";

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
  // Background-launch memory: shared for the live default activity, private to the call for injected test instances.
  ledger = activity === defaultActivity ? defaultLedger : createDelegationLedger(),
  runStarts = activity === defaultActivity ? defaultRunStarts : new Map(),
  // Read-only Shared Brain notes (cached briefly): on for the shared default activity, off for injected test instances unless passed in.
  sharedBrain = activity === defaultActivity ? defaultSharedBrain : undefined,
  // Hygiene performs background probes only when the live middleware or an explicit caller supplies its cache.
  brainHygiene,
  // Read-only Antigravity (Neon) source: on for the shared default activity, off for injected test instances unless passed in.
  antigravity = activity === defaultActivity ? defaultAntigravity : undefined,
  cursor = activity === defaultActivity ? defaultCursor : undefined,
  // office-agents.json registry ((now) => entries): on for the shared default activity, off for injected test instances.
  agents = activity === defaultActivity ? defaultAgents : undefined,
  // Shared Brain project discovery ((now) => [{ id, name, root, brain, core? }]): off unless passed in. The live
  // /__izu/watch middleware passes it; discovered projects are watch-only and never runner targets (cli-bridge).
  discover,
  processSensor,
  since,
  epoch,
} = {}) {
  let registry = [];
  let registryPartial = false;
  try {
    const list = agents?.(now);
    if (Array.isArray(list)) registry = list.filter((agent) => agent.id !== "cursor");
    registryPartial = Boolean(agents) && (!Array.isArray(list) || agents.partial === true);
  } catch { registryPartial = true; }
  let state = watchState.get(activity);
  if (!state || state.epoch !== activity.epoch) {
    state = { epoch: activity.epoch, tails: new Map(), shortRunsByProject: new Map() };
    watchState.set(activity, state);
  }
  const parseKey = JSON.stringify([activeMs, registry.map(({ id, commandMatch }) => [id, commandMatch])]);
  const shortRuns = [];
  // Discovered projects join the watched set after the given roots; a root already watched is never added twice.
  const catalog = [];
  let brainNames;
  try {
    // Only the default live roots grow: injected roots (tests, fixtures) are watched exactly as given.
    const found = roots === watchRoots ? discover?.(now) : undefined;
    if (Array.isArray(found)) {
      const known = new Set([...roots.values()].map((root) => pathIdentity(root, caseInsensitive)));
      const extra = [];
      for (const item of found) {
        if (!item || item.core || !safeWorkspace(item.root) || roots.has(item.id) || known.has(pathIdentity(item.root, caseInsensitive))) continue;
        known.add(pathIdentity(item.root, caseInsensitive));
        extra.push(item);
        catalog.push({ id: item.id, name: item.name, brain: item.brain, root: item.root });
      }
      if (extra.length) {
        roots = new Map([...roots, ...extra.map((item) => [item.id, item.root])]);
        brainNames = new Map([...BRAIN_PROJECTS, ...extra.map((item) => [item.id, item.brain])]);
      }
    }
  } catch { catalog.length = 0; }
  let brain;
  try { brain = sharedBrain?.(now, brainNames); } catch { brain = undefined; }
  const notes = brain?.available === true && brain.projects && typeof brain.projects === "object" ? brain.projects : {};
  const watchedRoots = new Map([...roots].map(([id, root]) => {
    let worktrees;
    try { worktrees = listWorktrees(root, now); } catch { /* root-only on failure */ }
    return [id, [root, ...(Array.isArray(worktrees) ? worktrees.filter((path) => typeof path === "string" && path) : [])]];
  }));
  let snapshot;
  const sensorEnabled = Boolean(processSensor) && processSensor.supported !== false;
  try {
    if (sensorEnabled) snapshot = processSensor.read({ roots: watchedRoots, agents: registry, now });
  } catch { /* retain transcript evidence */ }
  const hasSample = snapshot?.available === true && snapshot.stale === false && snapshot.byProject instanceof Map;
  const canConfirm = (group) => {
    if (!hasSample) return false;
    try { return processSensor.canConfirm?.(group) ?? true; } catch { return false; }
  };
  const sensorPartial = Object.fromEntries(["claude", "codex", "extras"].map((group) => [group, sensorEnabled && !canConfirm(group)]));
  let neon;
  let neonReadFailed = false;
  try {
    neon = antigravity?.({ roots: watchedRoots, now, activeMs, agents: registry });
  } catch { neonReadFailed = true; }
  const neonByProject = neon?.projects && typeof neon.projects === "object" ? neon.projects : {};
  const neonPartial = neon?.partial === true;
  const sensorSnapshot = hasSample ? snapshot : undefined;
  let cursorActivity;
  let cursorPartial = false;
  try {
    cursorActivity = cursor?.({ roots: watchedRoots, now, activeMs, caseInsensitive,
      ideHosts: sensorSnapshot?.ideHosts, ideByProject: sensorSnapshot?.ideByProject,
      cursorHasExplicitWorkspace: sensorSnapshot?.cursorHasExplicitWorkspace });
    cursorPartial = cursorActivity?.partial === true;
  } catch { cursorPartial = true; }
  const projects = {};
  const activeStarts = new Map();
  const shortRunsByProject = new Map();
  for (const [id, paths] of watchedRoots) {
    const previousShortRuns = state.shortRunsByProject.get(id);
    const seenShortRuns = previousShortRuns ?? new Map();
    const processes = processEvidence(hasSample ? snapshot : null, id, registry, (group) => !sensorPartial[group]);
    const watched = watchProject(id, paths, claudeHome, { now, activeMs, readBytes, caseInsensitive, activity, codex, ledger, runStarts, activeStarts,
      agents: registry, processes, useSensor: sensorEnabled, tails: state.tails, parseKey,
      seenShortRuns, baselineShortRuns: !previousShortRuns, shortRuns });
    shortRunsByProject.set(id, seenShortRuns);
    projects[id] = watched.project;
    // Additive only: the live claude/agents/delegations/lastDelegation fields never depend on it.
    const note = Object.hasOwn(notes, id) ? notes[id] : null;
    if (note && typeof note === "object") projects[id].sharedBrain = note;
    const brainName = (brainNames ?? BRAIN_PROJECTS).get(id);
    if (brainName && brainHygiene) {
      try {
        const hygiene = brainHygiene(brainName, id === "hoc" ? HOC_HYGIENE_CHECKOUT : roots.get(id), now);
        if (hygiene) projects[id].brainHygiene = hygiene;
      } catch { /* hygiene is independent of the other sources */ }
    }
    // Additive role summary for the flow map; derived after every other field, never feeding back into them.
    const cursor = cursorSignals(id, cursorActivity, sensorSnapshot, processes, now);
    if (cursor.ide) projects[id].ide = cursor.ide;
    projects[id].roles = projectRoles(projects[id], Object.hasOwn(neonByProject, id) ? neonByProject[id] : null, neonPartial, watched.run,
      { now, activeMs, agents: registry, processes, cursorRole: cursor.role });
    projects[id].lanes = projectLanes(projects[id], registry, { neonReadFailed, cursorPartial, registryPartial, sensorPartial,
      claudeShortEnd: watched.run.claudeShortEnd, now });
  }
  // Only readable active sessions from this poll survive, at most MAX_SESSIONS per watched project.
  runStarts.clear();
  for (const [key, start] of activeStarts) runStarts.set(key, start);
  state.shortRunsByProject = shortRunsByProject;
  shortRuns.sort((a, b) => a.endedMs - b.endedMs || a.startedMs - b.startedMs ||
    a.project.localeCompare(b.project, "en") || a.lane.localeCompare(b.lane, "en") || a.session.localeCompare(b.session, "en"));
  for (const { project, lane, startedMs, endedMs } of shortRuns.slice(-MAX_SHORT_RUNS)) {
    activity.push?.("run_completed", project, { lane, startedAt: iso(startedMs), endedAt: iso(endedMs) });
  }
  return {
    projects,
    // Additive: the discovered (non-core) Shared Brain projects in index order; omitted when there are none.
    ...(catalog.length ? { catalog } : {}),
    observedAt: new Date(now).toISOString(),
    // First load sends no `since`: current state only, no replayed events.
    activity: { epoch: activity.epoch, cursor: activity.cursor(), events: activity.eventsSince(since, epoch) },
  };
}

// One handle per source. Until a directory exists, watch the nearest existing ancestor for its next component.
function watchSources(sources, signal, notify, cursor) {
  let timer;
  const changed = new Set();
  const cursorSources = new Map();
  const wake = (source) => {
    if (signal.aborted) return;
    changed.add(source);
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      const nudge = [...changed].some((item) => !item.sharedBrain);
      for (const item of changed) item.invalidate?.();
      changed.clear();
      refresh();
      notify(nudge);
    }, WATCH_DEBOUNCE_MS);
  };
  const bind = (source) => {
    let directory = source.directory;
    let name = source.name;
    let recursive = !source.sharedBrain && !source.cursorRoot && !name;
    for (;;) {
      try {
        let target = directory;
        if (source.cursorRoot) {
          // Only the immediate parent may watch for creation of the absent Cursor base, by name.
          target = source.discover && directory === dirname(source.cursorRoot) ? realpathSync(directory)
            : containedCursorPath(realpathSync(source.cursorRoot), directory, undefined, source.cursorRoot);
          if (!target) {
            const previous = source.handle;
            source.handle = undefined;
            previous?.close();
            source.retryAt = Date.now() + SSE_TICK_MS;
            return;
          }
        }
        if (source.handle && source.watching === directory && source.target === target) return;
        const handle = watch(target, { signal, recursive, persistent: false }, (event, file) => {
          if (event === "rename" && !name && (!file || pathIdentity(file) === pathIdentity(basename(directory)))) {
            source.handle = undefined;
            handle.close();
          } else if (file && (name ? pathIdentity(file) !== pathIdentity(name) :
            source.names && !source.names.has(pathIdentity(file)))) {
            return;
          }
          wake(source);
        });
        const disconnected = () => {
          if (source.handle !== handle) return;
          source.handle = undefined;
          source.retryAt = Date.now() + SSE_TICK_MS;
          wake(source);
        };
        handle.on("error", () => { disconnected(); handle.close(); });
        handle.on("close", disconnected);
        const previous = source.handle;
        const recovered = source.sharedBrain && source.retryAt;
        Object.assign(source, { handle, watching: directory, target, retryAt: 0 });
        previous?.close();
        if (recovered) wake(source);
        return;
      } catch (error) {
        if (recursive && error?.code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") { recursive = false; continue; }
        const parent = dirname(directory);
        if (source.sharedBrain || !["ENOENT", "ENOTDIR"].includes(error?.code)) {
          source.retryAt = Date.now() + SSE_TICK_MS;
          return;
        }
        if (parent === directory || (source.cursorRoot && (!source.discover || directory === dirname(source.cursorRoot)))) return;
        name = basename(directory);
        directory = parent;
        recursive = false;
      }
    }
  };
  const refresh = (updateCursor = false) => {
    if (signal.aborted) return;
    if (updateCursor && cursor?.root && cursor.watchDirectories) {
      const directories = new Set(cursor.watchDirectories());
      for (const [directory, source] of cursorSources) {
        if (directories.has(directory)) continue;
        const handle = source.handle;
        source.handle = undefined;
        handle?.close();
        cursorSources.delete(directory);
      }
      for (const directory of directories) if (!cursorSources.has(directory)) {
        cursorSources.set(directory, { directory, cursorRoot: cursor.root, invalidate: () => cursor.invalidate?.() });
      }
    }
    for (const source of [...sources, ...cursorSources.values()]) {
      if ((source.cursorRoot || !source.handle || source.watching !== source.directory) && !(source.retryAt > Date.now())) bind(source);
    }
  };
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    changed.clear();
    for (const source of [...sources, ...cursorSources.values()]) {
      const handle = source.handle;
      source.handle = undefined;
      handle?.close();
    }
    cursorSources.clear();
  }, { once: true });
  refresh();
  return refresh;
}

export function sessionWatch(options = {}) {
  return {
    name: "izu-session-watch",
    configureServer(server) {
      const clients = new Set();
      const runStarts = options.runStarts ?? new Map();
      const sensor = options.processSensor === undefined && server.httpServer ? createProcessSensor() : options.processSensor;
      const activity = options.activity ?? defaultActivity;
      const host = options.allowedHost ?? "127.0.0.1:4173";
      let interval, pendingTick, pollLease;
      let closed = false, nudgePending = false;
      const notify = (nudge = false) => {
        if (closed || !clients.size) return;
        if (nudge === true) nudgePending = true;
        if (pendingTick) return;
        pendingTick = setImmediate(() => {
          pendingTick = undefined;
          const shouldNudge = nudgePending;
          nudgePending = false;
          tick();
          if (shouldNudge && clients.size) {
            try { sensor?.nudge?.(); } catch { /* Sampling failures must not interrupt SSE. */ }
          }
        });
      };
      const worktreeController = new AbortController();
      const fileController = new AbortController();
      const claudeHome = options.claudeHome ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));
      const codex = options.codex === undefined && activity === defaultActivity ? defaultCodex : options.codex;
      const antigravity = options.antigravity === undefined && activity === defaultActivity ? defaultAntigravity : options.antigravity;
      const cursor = options.cursor === undefined && activity === defaultActivity ? defaultCursor : options.cursor;
      const agents = options.agents === undefined && activity === defaultActivity ? defaultAgents : options.agents;
      const sharedBrainRoot = options.sharedBrainRoot === null ? null
        : options.sharedBrainRoot ?? (process.env.IZU_SHARED_BRAIN_ROOT || (!options.roots ? DEFAULT_ROOT : null));
      const sharedBrain = options.sharedBrain === undefined && sharedBrainRoot && (activity === defaultActivity || options.sharedBrainRoot)
        ? createSharedBrainCache({ root: sharedBrainRoot }) : options.sharedBrain;
      const discover = options.discover === undefined && sharedBrainRoot
        ? createBrainDiscovery({ root: sharedBrainRoot }) : options.discover;
      const watchBrain = sharedBrainRoot && (sharedBrain?.invalidate || (!options.roots && discover?.invalidate));
      const invalidateBrain = () => { sharedBrain?.invalidate?.(); discover?.invalidate?.(); };
      const refreshWatches = server.httpServer ? watchSources([
        { directory: resolve(claudeHome, "projects") },
        codex?.home && { directory: resolve(codex.home, "sessions"), invalidate: () => codex.invalidate?.() },
        antigravity?.root && { directory: resolve(antigravity.root, "brain"), invalidate: () => antigravity.invalidate?.() },
        cursor?.root && { directory: resolve(cursor.root, "projects"), cursorRoot: cursor.root, discover: true, invalidate: () => cursor.invalidate?.() },
        agents?.file && { directory: dirname(resolve(agents.file)), name: basename(agents.file), invalidate: () => agents.invalidate?.() },
        watchBrain && { directory: resolve(sharedBrainRoot), names: new Set(["BRAIN_INDEX.md", "ACTIVE_HANDOFF.md"].map((name) => pathIdentity(name))),
          sharedBrain: true, invalidate: invalidateBrain },
        watchBrain && { directory: resolve(sharedBrainRoot, "handoffs"), sharedBrain: true, invalidate: invalidateBrain },
      ].filter(Boolean), fileController.signal, notify, cursor) : undefined;
      const worktrees = options.listWorktrees ?? createWorktreeCache({ onChange: notify, signal: worktreeController.signal });
      const hygiene = options.brainHygiene === undefined && server.httpServer && !options.roots
        ? createBrainHygiene({ onChange: notify }) : options.brainHygiene;
      const read = (query = {}) => {
        const payload = watchProjects({ ...options, discover: discover === undefined ? defaultDiscovery : discover, sharedBrain, runStarts,
          listWorktrees: worktrees, processSensor: sensor, brainHygiene: hygiene, ...query });
        refreshWatches?.(true);
        return payload;
      };
      // Each static root gets a head start. Newly discovered roots refresh on their first read.
      if (!options.listWorktrees) for (const root of (options.roots ?? watchRoots).values()) worktrees(root, options.now);

      const reply = (res, code, payload) => {
        res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(payload));
      };
      const reject = (req, res) => {
        const origin = req.headers.origin;
        if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== host ||
            (origin !== undefined && origin !== `http://${host}`) || req.method !== "GET") {
          reply(res, 403, { error: "Chỉ cho phép ứng dụng localhost." });
          return true;
        }
        const path = (req.url || "").split("?", 1)[0];
        if (path === "/" || path === "") return false;
        reply(res, 404, { error: "Không tìm thấy." });
        return true;
      };
      const cursorFrom = (req) => {
        const query = new URLSearchParams((req.url || "").split("?")[1] || "");
        return {
          since: /^[0-9]{1,9}$/.test(query.get("since") || "") ? Number(query.get("since")) : undefined,
          epoch: /^[0-9a-f]{12}$/.test(query.get("epoch") || "") ? query.get("epoch") : undefined,
        };
      };
      const stopStream = () => {
        clearInterval(interval);
        clearImmediate(pendingTick);
        interval = pendingTick = undefined;
        nudgePending = false;
        if (!pollLease) sensor?.stop?.();
      };
      const fingerprint = ({ observedAt, ...state }) => JSON.stringify(state);
      const push = (client, payload, key) => {
        const events = activity.eventsSince(client.since, client.epoch);
        const data = { ...payload, activity: { ...payload.activity, events } };
        client.since = payload.activity.cursor;
        client.epoch = payload.activity.epoch;
        client.key = key;
        client.sentAt = Date.now();
        client.blocked = client.res.write(`event: snapshot\ndata: ${JSON.stringify(data)}\n\n`) === false;
      };
      const tick = () => {
        if (closed || !clients.size) return;
        const payload = read();
        const key = fingerprint(payload);
        const now = Date.now();
        for (const client of clients) {
          if (client.blocked) {
            if (now - client.sentAt >= 2 * SSE_HEARTBEAT_MS) client.close(true);
            continue;
          }
          if (key !== client.key || now - client.sentAt >= SSE_HEARTBEAT_MS - SSE_TICK_MS) push(client, payload, key);
        }
      };

      server.middlewares.use("/__izu/stream", (req, res) => {
        if (reject(req, res)) return;
        if (closed || clients.size >= MAX_SSE_CLIENTS) return reply(res, 503, { error: "Luồng theo dõi hiện không khả dụng." });
        const client = { res, ...cursorFrom(req), close: (end = false) => {
          if (!clients.delete(client)) return;
          req.removeListener?.("close", disconnect);
          res.removeListener?.("close", disconnect);
          res.removeListener?.("drain", drain);
          if (end) {
            if (client.blocked && res.destroy) res.destroy();
            else res.end();
          }
          if (!clients.size) stopStream();
        } };
        const disconnect = () => client.close();
        const drain = () => { client.blocked = false; notify(); };
        clients.add(client);
        req.on?.("close", disconnect);
        res.on?.("close", disconnect);
        res.on?.("drain", drain);
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store",
          Connection: "keep-alive", "X-Accel-Buffering": "no" });
        res.flushHeaders?.();
        const payload = read();
        push(client, payload, fingerprint(payload));
        if (clients.size && !interval) {
          clearTimeout(pollLease);
          pollLease = undefined;
          sensor?.start?.(notify);
          interval = setInterval(tick, SSE_TICK_MS);
          interval.unref();
        }
      });

      server.middlewares.use("/__izu/watch", (req, res) => {
        if (reject(req, res)) return;
        const payload = read(cursorFrom(req));
        if (!closed && !clients.size && server.httpServer && sensor) {
          // Legacy clients poll every 3 seconds. Release sampling shortly after a missed poll.
          if (!pollLease) sensor.start?.(notify);
          clearTimeout(pollLease);
          pollLease = setTimeout(() => { pollLease = undefined; if (!clients.size) sensor.stop?.(); }, POLL_ACTIVE_MS);
          pollLease.unref();
        }
        return reply(res, 200, payload);
      });
      server.httpServer?.on?.("close", () => {
        if (closed) return;
        closed = true;
        fileController.abort();
        cursor?.close?.();
        worktreeController.abort();
        hygiene?.close?.();
        clearTimeout(pollLease);
        pollLease = undefined;
        for (const client of clients) client.close(true);
        stopStream();
        sensor?.close?.();
      });
    },
  };
}
