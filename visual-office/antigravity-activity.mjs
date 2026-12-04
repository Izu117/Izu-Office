// Read-only Antigravity (Neon) watch: which watched projects the coordinator is touching, whether that work is live, a
// fixed activity label and whether it just dispatched Claude, Codex, a non-sol Codex model (`codex exec -m`) or a CLI from
// office-agents.json. Only `type`, `created_at` and
// `tool_calls[].name/args` of transcript lines are looked at; user prompts, model text and thinking are never read. No
// free text ever leaves this module: focus and dispatch labels are fixed Vietnamese strings chosen from tool names and
// the dispatch target alone. Nothing is written; no model is called.
import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { isCoreCodexModel, modelLane } from "./codex-activity.mjs";
import { cleanModel } from "./src/model-name.mjs";
import { parseIsoTimestamp } from "./src/telemetry-time.mjs";

export const DEFAULT_ANTIGRAVITY_ROOT = join(homedir(), ".gemini", "antigravity");
const MAX_FILES = 20;
const TAIL_BYTES = 64 * 1024;
// A raw line longer than this is dropped before JSON.parse (write_file bodies and the like), so parsing stays linear.
export const MAX_LINE = 16384;
const MAX_DISPATCH_LINE = 256 * 1024;
const DISPATCH_TOKEN = '"run_command"';
const DEFAULT_ACTIVE_MS = 120000;
/** How long one folder listing of brain/ is reused; transcripts themselves are re-stat'ed on every poll. */
export const DISCOVERY_TTL_MS = 3000;
export const DISPATCH_LABELS = Object.freeze({ claude: "Giao việc Claude", codex: "Giao việc Codex" });
export const FOCUS_LABELS = Object.freeze({
  coordinate: "Đang điều phối", verify: "Đang kiểm chứng", survey: "Đang khảo sát", write: "Đang soạn thảo", other: "Đang xử lý",
});
// Arguments whose value is one path; CommandLine is free text and goes through command analysis instead.
const PATH_ARGS = ["Path", "Cwd", "Target"];
// Read errors that only mean "nothing there"; any other code (EACCES, EPERM, EIO...) makes the read partial.
const ABSENT = new Set(["ENOENT", "ENOTDIR"]);
const DRIVE = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/]/g;
// Where an unquoted path inside free text is taken to end.
const PATH_STOP = /["'`|;,()[\]<>&\r\n]/;
const LOCATION = new Set(["cd", "chdir", "sl", "set-location", "pushd", "push-location"]);
const WRAPPERS = new Set(["timeout", "nohup", "time", "command", "exec", "start"]);
const HELP_FLAGS = new Set(["--version", "-v", "-V", "--help", "-h"]);
export const GEMINI_MODEL = /^gemini-\d+(?:\.\d+)*-[a-z0-9._-]+$/i;
const AGY_UTILITIES = new Set(["models", "help", "login", "logout", "version", "update"]);
const AGY_VALUE_FLAGS = new Set([
  "-m", "--model", "--mode", "--print-timeout", "--project", "--agent", "--conversation",
  "--log-file", "--json-schema", "--output-format", "--input-format", "--add-dir", "--effort",
]);
const LANE_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ._·+()-]*$/u;
const EXTRA_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const SECRET_PART = /^(?:(?:AKIA|ASIA|AIDA|AROA)[A-Z0-9]{12,}|(?:sk|pk|rk|gh[pousr]|xox[abprs]|akia)[_-].*)$/i;
const OVERSIZED_TYPE = /(?<!\\)"type"\s*:\s*"([A-Za-z0-9_]{1,40})"/;
const OVERSIZED_CREATED_AT = /(?<!\\)"created_at"\s*:\s*"([^"\\]{1,64})"/;
const HEADER_SLICE = 2048;
const TAIL_SLICE = 512;
// Codex options that take a value, so the value is never mistaken for the subcommand.
const CODEX_VALUE_FLAGS = new Set(["-c", "--config", "-m", "--model", "-p", "--profile", "-s", "--sandbox", "-a", "--ask-for-approval", "-i", "--image"]);

/** Core Antigravity (Neon) models: absent or an explicit neon model name. */
export const isCoreAntigravityModel = (model) =>
  !model || /^(?:antigravity-)?neon$/i.test(model) || /^gemini-\d+(?:\.\d+)*-neon(?:$|-)/i.test(model);

function formatEffort(tier) {
  const lower = tier.toLowerCase();
  if (lower === "xhigh") return "XHigh";
  if (lower === "xlow") return "XLow";
  return lower[0].toUpperCase() + lower.slice(1);
}

/**
 * A dynamic flow-map lane for an allowlisted non-Neon Gemini/Antigravity model (`gemini-4-hydrogen-xhigh`, ...).
 * Returns null for invalid or secret-shaped inputs.
 */
export function antigravityModelLane(value) {
  const model = cleanModel(value);
  if (!model || !GEMINI_MODEL.test(model)) return null;
  if (model.split(/[-_.]+/).some((part) => SECRET_PART.test(part))) return null;
  if (/(?:^|[-_.])(?:sk|pk|rk|gh[pousr]|xox[abprs]|akia)[-_][a-z0-9]/i.test(model)) return null;
  const slug = model.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 33).replace(/-+$/, "");
  const id = "model-" + slug;
  if (!EXTRA_ID.test(id)) return null;
  const named = /^gemini-(\d+(?:\.\d+)*)-([a-z]+)(?:-([a-z]+))?$/i.exec(model);
  const word = named ? named[2][0].toUpperCase() + named[2].slice(1).toLowerCase() : null;
  const tier = named?.[3] ? ` (${formatEffort(named[3])})` : "";
  const short = (word ?? model.replace(/^gemini-/i, "")).slice(0, 16);
  const name = (word ? `${word} ${named[1]}${tier}` : `Gemini · ${short}`).slice(0, 48);
  const label = `Giao việc ${short}`;
  if (!LANE_TEXT.test(short) || !LANE_TEXT.test(name) || !LANE_TEXT.test(label.slice(10))) return null;
  return { id, name, short, role: "Model động", provider: "antigravity", model, label };
}

/** Canonical Windows form: one separator per run (JSON-escaped "\\\\" too), `..` resolved, no trailing slash, lower case. */
const canon = (path) => {
  const text = String(path).normalize("NFC").trim().replace(/[\\/]+/g, "\\");
  return text ? win32.normalize(text).replace(/\\+$/, "").toLowerCase() : "";
};
const rootList = (value) => (Array.isArray(value) ? value : [value]).map(canon).filter(Boolean);
const inside = (path, root) => path === root || path.startsWith(root + "\\");

/** Keys whose root contains exactly one path (an argument value or a resolved directory, never free text). */
function pathKeys(path, roots) {
  const target = canon(String(path).trim().replace(/^(["'])(.*)\1$/, "$2"));
  const keys = [];
  if (target) for (const [key, value] of roots) if (rootList(value).some((root) => inside(target, root))) keys.push(key);
  return keys;
}

/**
 * Watched keys with a path inside their root somewhere in free `text`. Each path runs from its drive letter to a quote or
 * shell delimiter and is normalized (`..` included) before an exact root or separator-boundary match, so
 * "Davinci-edit-copy" and "Davinci-edit/../Davinci-edit-copy" never match "Davinci-edit". Where an unquoted path meets a
 * space right after the root, the next word must not continue the path ("Davinci-edit copy/a" is another folder).
 */
export function matchRoots(text, roots) {
  const source = String(text);
  const candidates = [];
  let stop = -1;
  for (const match of source.matchAll(DRIVE)) {
    // Every candidate in one delimiter-free run shares its end: computed once, so the scan stays linear.
    if (match.index >= stop) {
      stop = match.index;
      while (stop < source.length && !PATH_STOP.test(source[stop])) stop += 1;
    }
    candidates.push(canon(source.slice(match.index, stop)));
  }
  const keys = [];
  for (const [key, value] of roots) {
    const hit = rootList(value).some((root) => candidates.some((path) => {
      if (inside(path, root)) return true;
      if (!path.startsWith(root) || !/\s/.test(path[root.length] ?? "")) return false;
      const word = path.slice(root.length).trimStart().split(/\s/, 1)[0];
      return !word.includes("\\");
    }));
    if (hit) keys.push(key);
  }
  return keys;
}

/** Path-argument value: one path when it starts with a drive letter, else free text. */
const argKeys = (value, roots) => (/^\s*["']?[A-Za-z]:[\\/]/.test(value) ? pathKeys(value, roots) : matchRoots(value, roots));

const doubleQuoteEscape = (ch, next) => next !== undefined && (ch === "`" || (ch === "\\" && /["\\]/.test(next)));

/** Split on && || ; | & and line breaks, and stop at a heredoc opener, all outside quotes. */
export function segments(text) {
  const out = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      else if (quote === '"' && doubleQuoteEscape(ch, text[i + 1])) current += text[++i];
      continue;
    }
    if ((ch === "`" || (ch === "\\" && /['";|&]/.test(text[i + 1] ?? ""))) && i + 1 < text.length) {
      current += ch + text[++i];
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === "<" && text[i + 1] === "<" && /^<<-?\s*['"]?\w+/.test(text.slice(i))) break;
    const pair = (ch === "&" || ch === "|") && text[i + 1] === ch;
    // A lone & starts a PowerShell call ("& codex.exe") or follows a redirect (2>&1): only mid-command is it a separator.
    const amp = ch === "&" && current.trim() && !/[<>]$/.test(current);
    if (ch === "\n" || ch === "\r" || ch === ";" || ch === "|" || pair || amp) {
      out.push(current);
      current = "";
      if (pair) i += 1;
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out;
}

/** Shell words of one simple command, quotes removed. */
function words(segment) {
  const out = [];
  let current = null;
  let quote = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (quote === '"' && doubleQuoteEscape(ch, segment[i + 1])) {
        const next = segment[++i];
        current += next === '"' ? next : ch + next;
      } else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current ??= ""; continue; }
    if (/\s/.test(ch)) { if (current !== null) out.push(current); current = null; continue; }
    current = (current ?? "") + ch;
  }
  if (current !== null) out.push(current);
  return out;
}

/** Drops the call operator, leading VAR=value assignments and wrappers (timeout 600, nohup, start /b...). */
function commandWords(list) {
  let i = 0;
  if (list[i] === "&") i += 1;
  while (i < list.length && /^[A-Za-z_]\w*=/.test(list[i])) i += 1;
  while (i < list.length && WRAPPERS.has(list[i].toLowerCase())) {
    i += 1;
    if (/^\/\w+$/.test(list[i] ?? "")) i += 1;
    if (/^\d+[smh]?$/.test(list[i] ?? "")) i += 1;
  }
  return list.slice(i);
}

/**
 * { target, dir, label? } when the words start Claude headless (-p/--print), `codex exec`, or a CLI named by an
 * office-agents.json entry (`agents`); dir is codex's own -C/--cd. `codex exec -m <model>` with a model other than
 * gpt-6.2-sol targets that model's dynamic lane (modelLane): its fixed id and label, never the raw argument text.
 */
function dispatchOf(list, agents = []) {
  const base = list[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|ps1|bat)$/, "");
  const stop = list.indexOf("--", 1);
  const args = list.slice(1, stop === -1 ? list.length : stop);
  if (base !== "claude" && base !== "codex" && base !== "agy") {
    const agent = agents.find((entry) => entry.commandMatch.includes(base));
    if (!agent || args.some((arg) => HELP_FLAGS.has(arg))) return null;
    return { target: agent.id, label: "Giao việc " + agent.short, dir: null, agent: { id: agent.id, name: agent.name, short: agent.short, role: agent.role } };
  }
  if (args.some((arg) => HELP_FLAGS.has(arg))) return null;
  if (base === "claude") return args.includes("-p") || args.includes("--print") ? { target: "claude", dir: null } : null;
  if (base === "agy") {
    let print = false;
    let subcommand = null;
    let model;
    const addDirs = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      const equals = arg.startsWith("-") ? arg.indexOf("=") : -1;
      const flag = equals >= 0 ? arg.slice(0, equals) : arg;
      const value = equals >= 0 ? arg.slice(equals + 1) : undefined;
      if (flag === "-p" || flag === "--print") { print = true; continue; }
      if (flag === "-m" || flag === "--model") { model = (equals >= 0 ? value : args[++i]) ?? null; continue; }
      if (flag === "--add-dir") { const next = equals >= 0 ? value : args[++i]; if (next !== undefined) addDirs.push(next); continue; }
      if (AGY_VALUE_FLAGS.has(flag)) { if (equals < 0) i += 1; continue; }
      if (arg.startsWith("-")) continue;
      subcommand ??= arg;
      if (AGY_UTILITIES.has(arg.toLowerCase()) && !print) return null;
    }
    if ((subcommand && !print && AGY_UTILITIES.has(subcommand.toLowerCase())) || !print) return null;
    const candidate = addDirs.length === 1 ? addDirs[0].trim() : "";
    const dir = /^[A-Za-z]:[\\/]/.test(candidate) ? candidate : null;
    const lane = model && !isCoreAntigravityModel(model) ? antigravityModelLane(model) : null;
    if (!lane) return { target: "gemini", label: "Giao việc Gemini", dir, unidentifiedModel: model !== undefined && (!model || !isCoreAntigravityModel(model)) };
    return { target: lane.id, label: lane.label, dir, agent: { id: lane.id, name: lane.name, short: lane.short, role: lane.role, provider: lane.provider, model: lane.model } };
  }
  let dir = null;
  let subcommand = null;
  let model;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-C" || arg === "--cd") { dir = args[++i] ?? null; continue; }
    if (arg.startsWith("--cd=")) { dir = arg.slice(5); continue; }
    if (arg === "-m" || arg === "--model") { model = args[++i] ?? null; continue; }
    if (arg.startsWith("--model=")) { model = arg.slice(8); continue; }
    if (CODEX_VALUE_FLAGS.has(arg)) { i += 1; continue; }
    if (arg.startsWith("-") || subcommand) continue;
    subcommand = arg;
    if (arg !== "exec" && arg !== "e") return null;
  }
  if (!subcommand) return null;
  const lane = model && !isCoreCodexModel(model) ? modelLane(model) : null;
  if (!lane) return { target: "codex", dir, unidentifiedModel: model !== undefined && (!model || !isCoreCodexModel(model)) };
  return { target: lane.id, label: lane.label, dir, agent: { id: lane.id, name: lane.name, short: lane.short, role: lane.role, model: lane.model } };
}

export function simpleCommandDispatch(segment) {
  const list = commandWords(words(segment));
  return list.length ? dispatchOf(list) : null;
}

/** "claude" or "codex" when a simple command of `commandLine` starts that CLI headless (claude -p, codex exec). */
export function dispatchTarget(commandLine) {
  return analyzeCommand(commandLine).dispatches[0]?.target ?? null;
}

/** A directory argument resolved against the current one; null when it cannot be known (relative with no base, ~, $var). */
function resolveDir(base, arg) {
  const path = String(arg).trim();
  if (/^[A-Za-z]:(?:[\\/]|$)/.test(path)) return win32.normalize(path.length === 2 ? path + "\\" : path);
  if (!base || /^[~$%]/.test(path)) return null;
  if (/^[\\/]/.test(path)) return win32.normalize(base.slice(0, 2) + path);
  return win32.normalize(win32.join(base, path));
}

/**
 * Runs the location commands of a command line in order (cd, Set-Location, pushd/popd...) from `cwd`. Returns each
 * dispatch with the one directory it runs in (codex -C/--cd on the codex command itself, else the current directory),
 * every directory a non-location command ran in, and the text of the non-dispatch commands. Prompt text is never a
 * location: it is one quoted word of its dispatch command.
 */
export function analyzeCommand(commandLine, cwd = null, agents = []) {
  // Command lines are often stored with escaped line breaks ("...\nclaude -p"): treat a literal \n or \r\n as a new line.
  const text = String(commandLine).replace(/\\r\\n|\\n|\\r/g, "\n");
  let here = typeof cwd === "string" && cwd.trim() ? resolveDir(null, cwd) : null;
  const stack = [];
  const dispatches = [];
  const places = [];
  const mentions = [];
  for (const segment of segments(text)) {
    const list = commandWords(words(segment));
    if (!list.length) continue;
    const head = list[0].toLowerCase();
    if (LOCATION.has(head)) {
      if (head === "pushd" || head === "push-location") stack.push(here);
      const arg = list.slice(1).find((word) => !word.startsWith("-") && !/^\/d$/i.test(word));
      if (arg) here = resolveDir(here, arg);
      continue;
    }
    if (head === "popd" || head === "pop-location") { if (stack.length) here = stack.pop(); continue; }
    const found = dispatchOf(list, agents);
    if (found) {
      const dir = found.dir ? resolveDir(here, found.dir) : here;
      dispatches.push({ target: found.target, dir, ...(found.label ? { label: found.label, agent: found.agent } : {}) });
      continue;
    }
    if (here) places.push(here);
    mentions.push(segment);
  }
  return { dispatches, places, mentions };
}

/** A fixed activity category from the tool name alone. */
function focusLabel(name) {
  const tool = String(name ?? "").toLowerCase();
  if (tool === "update_focus" || tool === "task_boundary" || tool === "notify_user") return FOCUS_LABELS.coordinate;
  if (tool === "run_command" || tool === "command_status" || tool === "send_command_input" || tool === "read_terminal") return FOCUS_LABELS.verify;
  if (/^(?:view|read|list|grep|find|search|codebase)/.test(tool)) return FOCUS_LABELS.survey;
  if (/write|replace|edit|create|delete|move/.test(tool)) return FOCUS_LABELS.write;
  return FOCUS_LABELS.other;
}

function oversizedWorkAt(line) {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith("{")) return 0;
  const head = trimmed.slice(0, HEADER_SLICE);
  const tail = trimmed.length > HEADER_SLICE ? trimmed.slice(-TAIL_SLICE) : "";
  const type = (OVERSIZED_TYPE.exec(head) ?? (tail ? OVERSIZED_TYPE.exec(tail) : null))?.[1] ?? null;
  if (!type || type === "USER_INPUT" || type === "SYSTEM_MESSAGE") return 0;
  const rawAt = (OVERSIZED_CREATED_AT.exec(head) ?? (tail ? OVERSIZED_CREATED_AT.exec(tail) : null))?.[1] ?? null;
  if (!rawAt) return 0;
  const parsed = parseIsoTimestamp(rawAt);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function summarizeTimes(times, fromStart, gapMs) {
  let first = 0, start = 0, prev = 0;
  for (const ts of times) {
    if (ts <= 0) continue;
    if (!first) first = ts;
    if ((fromStart && !prev) || (prev && ts - prev > gapMs)) start = ts;
    prev = ts;
  }
  return { first, start, last: prev };
}

/**
 * Pure parser over one transcript tail. Per project with direct path evidence: its newest evidence time (`last`, ms) and
 * the fixed label of its latest touching call. Per project a dispatch ran in: the latest one, its own time and whether a
 * later record shows it finished (a SYSTEM_MESSAGE, or any PLANNER_RESPONSE after a Blocking command). USER_INPUT lines
 * are skipped whole.
 */
export function parseAntigravityTail(text, roots, { fromStart = false, gapMs = DEFAULT_ACTIVE_MS, agents = [] } = {}) {
  const lines = String(text).split("\n");
  const projects = {};
  const touches = new Map();
  const dispatches = {};
  const workTimes = [];
  let lastWorkAt = 0;
  let newest = 0;
  let seq = 0;
  let lastSystem = -1;
  let lastPlanner = -1;
  const noteWork = (at) => {
    if (at <= 0) return;
    workTimes.push(at);
    if (at > lastWorkAt) lastWorkAt = at;
  };
  for (let i = fromStart ? 0 : 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const bytes = Buffer.byteLength(line, "utf8");
    const oversized = bytes > MAX_LINE;
    if (bytes > MAX_DISPATCH_LINE || (oversized && !line.includes(DISPATCH_TOKEN))) {
      noteWork(oversizedWorkAt(line));
      continue;
    }
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (!record || typeof record !== "object" || record.type === "USER_INPUT") continue;
    const parsed = parseIsoTimestamp(record.created_at);
    const at = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    if (record.type !== "SYSTEM_MESSAGE") noteWork(at);
    if (oversized && (!Array.isArray(record.tool_calls) || !record.tool_calls.some((call) => call?.name === "run_command"))) continue;
    seq += 1;
    if (at > newest) newest = at;
    if (record.type === "SYSTEM_MESSAGE") lastSystem = seq;
    else if (record.type === "PLANNER_RESPONSE") lastPlanner = seq;
    if ((record.created_at !== undefined && !at) || !Array.isArray(record.tool_calls)) continue;
    for (const call of record.tool_calls) {
      if (oversized && call?.name !== "run_command") continue;
      const args = call?.args;
      if (!args || typeof args !== "object") continue;
      const labels = new Map(); // project key -> label of this call
      const general = focusLabel(call.name);
      const touch = (keys, label = general) => { for (const key of keys) if (labels.get(key) !== FOCUS_LABELS.coordinate) labels.set(key, label); };
      const command = call.name === "run_command" && typeof args.CommandLine === "string";
      for (const key of PATH_ARGS) if (typeof args[key] === "string" && !(command && key === "Cwd")) touch(argKeys(args[key], roots));
      if (command) {
        const analysis = analyzeCommand(args.CommandLine, typeof args.Cwd === "string" ? args.Cwd : null, agents);
        for (const place of analysis.places) touch(pathKeys(place, roots));
        for (const mention of analysis.mentions) touch(matchRoots(mention, roots));
        for (const { target, dir, label, agent } of analysis.dispatches) {
          if (!dir) continue; // runs nowhere known: attributed nowhere
          // pathKeys gives the one key whose root holds the directory (worktrees count as their project).
          for (const key of pathKeys(dir, roots)) {
            touch([key], FOCUS_LABELS.coordinate);
            dispatches[key] = { target, at, seq, blocking: args.Blocking === true, ...(label ? { label, agent } : {}) };
          }
        }
      } else if (typeof args.CommandLine === "string") touch(matchRoots(args.CommandLine, roots));
      for (const [key, label] of labels) {
        const entry = (projects[key] ??= { first: 0, last: 0, focus: null, start: 0 });
        if (at > 0) {
          let list = touches.get(key);
          if (!list) touches.set(key, (list = []));
          list.push(at);
        }
        entry.focus = label;
      }
    }
  }
  // A single-project conversation stays active across non-path replies, thinking or large writes.
  const keys = Object.keys(projects);
  for (const key of keys) {
    const list = touches.get(key) ?? [];
    let firstTouchAt = 0;
    for (const ts of list) if (!firstTouchAt || ts < firstTouchAt) firstTouchAt = ts;
    const times = keys.length === 1 && lastWorkAt > 0
      ? [...list, ...workTimes.filter((wt) => wt >= firstTouchAt)]
      : list;
    times.sort((a, b) => a - b);
    Object.assign(projects[key], summarizeTimes(times, fromStart, gapMs));
  }
  const out = {};
  for (const [key, { target, at, seq: index, blocking, label, agent }] of Object.entries(dispatches)) {
    out[key] = { target, at, done: lastSystem > index || (blocking && lastPlanner > index), ...(label ? { label, agent } : {}) };
  }
  return { projects, newest, dispatches: out };
}

function readTail(file) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const fromStart = size <= TAIL_BYTES;
    const length = fromStart ? size : TAIL_BYTES;
    const buffer = Buffer.alloc(length);
    const start = size - length;
    const count = readSync(fd, buffer, 0, length, start);
    const text = buffer.toString("utf8", 0, count);
    if (fromStart || buffer[0] === 10) return { text, fromStart };

    // Keep the 64 KiB history window. Recover just the oversized dispatch record intersecting its boundary.
    const before = Buffer.alloc(Math.min(start, MAX_DISPATCH_LINE + 1));
    const read = readSync(fd, before, 0, before.length, start - before.length);
    if (read !== before.length) return { text, fromStart };
    const newline = before.lastIndexOf(10);
    if (newline === -1 && start > before.length) return { text, fromStart };
    const end = buffer.subarray(0, count).indexOf(10);
    const suffixLength = end === -1 ? count : end;
    const lineLength = before.length - newline - 1 + suffixLength;
    if (newline === before.length - 1) return { text: "\n" + text, fromStart };
    if (lineLength <= MAX_LINE || lineLength > MAX_DISPATCH_LINE) return { text, fromStart };
    const line = Buffer.concat([before.subarray(newline + 1), buffer.subarray(0, suffixLength)]).toString("utf8");
    if (!line.includes(DISPATCH_TOKEN)) return { text, fromStart };
    const recovered = line + (end === -1 ? "" : buffer.toString("utf8", end, count));
    return start === before.length && newline === -1 ? { text: recovered, fromStart: true } : { text: "\n" + recovered, fromStart };
  } finally {
    closeSync(fd);
  }
}

const HOST_IO = { readdir: (dir) => readdirSync(dir, { withFileTypes: true }), stat: (file) => statSync(file), readTail };
const absent = (error) => ABSENT.has(error?.code);

/** The newest MAX_FILES transcripts under root/brain; `partial` when a folder or file exists but could not be read. */
function discover(root, io) {
  const brain = join(root, "brain");
  let entries;
  try { entries = io.readdir(brain); } catch (error) { return { files: [], partial: !absent(error) }; }
  let partial = false;
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = join(brain, entry.name, ".system_generated", "logs", "transcript.jsonl");
    try { found.push({ file, mtime: io.stat(file).mtimeMs }); } catch (error) { if (!absent(error)) partial = true; }
  }
  return { files: found.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES).map((item) => item.file), partial };
}

function collect(state, { roots, now = Date.now(), activeMs = DEFAULT_ACTIVE_MS, agents = [] }) {
  const result = { projects: {} };
  if (!state.root || !roots) return result;
  const { io } = state;
  if (!state.discovery || now < state.discoveredAt || now - state.discoveredAt >= state.ttlMs) {
    state.discovery = discover(state.root, io);
    state.discoveredAt = now;
  }
  let partial = state.discovery.partial;
  // The registry is part of the key: a changed office-agents.json re-parses the cached transcripts.
  const rootsKey = JSON.stringify([[...roots], agents.map((agent) => [agent.id, agent.short, agent.commandMatch])]);
  const current = [];
  for (const file of state.discovery.files) {
    try {
      const { mtimeMs, size, ino, birthtimeMs } = io.stat(file);
      current.push({ file, mtime: mtimeMs, size, identity: `${ino}:${birthtimeMs}` });
    } catch (error) {
      if (!absent(error)) partial = true;
    }
  }
  current.sort((a, b) => b.mtime - a.mtime);
  const keep = new Map();
  const activeStarts = new Map();
  const dispatches = new Map();
  for (const { file, mtime, size, identity } of current) {
    // A transcript is parsed again only when its (mtime, size) or the watched roots change.
    let hit = state.parsed.get(file);
    if (!hit || hit.mtime !== mtime || hit.size !== size || hit.identity !== identity || hit.rootsKey !== rootsKey || hit.gapMs !== activeMs) {
      try {
        const { text, fromStart } = io.readTail(file);
        hit = { mtime, size, identity, rootsKey, gapMs: activeMs, value: parseAntigravityTail(text, roots, { fromStart, gapMs: activeMs, agents }) };
        state.parses += 1;
      } catch (error) {
        if (!absent(error)) partial = true;
        continue;
      }
    }
    keep.set(file, hit);
    const parsed = hit.value;
    for (const [key, { first, last: seen, focus, start: tailStart }] of Object.entries(parsed.projects)) {
      const last = seen > 0 ? seen : Number.isFinite(mtime) && mtime > 0 ? mtime : parsed.newest;
      const active = last > 0 && now - last <= activeMs;
      const runKey = `${file}\0${key}`;
      const previous = state.runStarts.get(runKey);
      let start = tailStart;
      if (!start && previous?.identity === identity && previous.rootsKey === rootsKey && size >= previous.size &&
          first > 0 && first - previous.last <= activeMs && seen >= previous.last) {
        start = previous.start;
      }
      if (active && start) activeStarts.set(runKey, { start, last: seen, size, identity, rootsKey });
      const dispatch = Object.hasOwn(parsed.dispatches, key) ? parsed.dispatches[key] : null;
      if (dispatch && (!dispatches.has(key) || dispatch.at > dispatches.get(key).at)) dispatches.set(key, dispatch);
      if (result.projects[key]) continue; // newest conversation first
      result.projects[key] = {
        active,
        ...(last > 0 ? { lastActivity: new Date(last).toISOString() } : {}),
        // Only while active: when the current run of touches on this project began (for the flow map's timer).
        ...(active && start > 0 && start <= last ? { startedAt: new Date(start).toISOString() } : {}),
        ...(focus ? { focus } : {}),
      };
    }
  }
  // Another conversation can update focus while this launch is still live. Only a newer dispatch replaces it.
  for (const [key, dispatch] of dispatches) {
    result.projects[key].dispatch = {
      target: dispatch.target, label: DISPATCH_LABELS[dispatch.target] ?? dispatch.label,
      live: !dispatch.done && dispatch.at > 0 && now - dispatch.at <= activeMs,
      ...(dispatch.at > 0 ? { launchedAt: new Date(dispatch.at).toISOString() } : {}),
      ...(dispatch.agent ? { agent: dispatch.agent, ...(dispatch.done ? { done: true } : {}) } : {}),
    };
  }
  state.parsed = keep;
  // The map contains only active projects in the bounded set of readable conversations from this poll.
  state.runStarts = activeStarts;
  if (partial) result.partial = true;
  return result;
}

const newState = (root, ttlMs, io) => ({ root, ttlMs, io: { ...HOST_IO, ...io }, discovery: null, discoveredAt: 0, parsed: new Map(), runStarts: new Map(), parses: 0 });

/**
 * One uncached read: { projects: { key: { active, lastActivity?, startedAt?, focus?, dispatch?: { target, label, live, launchedAt? } } }, partial? }. A key no recent
 * conversation touched is absent. A missing folder gives no projects; one that exists but cannot be read (EACCES...)
 * also sets `partial: true`. This never throws. There is no default root here: an omitted or null root reads nothing, so
 * a unit test can never reach the host home. `io` replaces the file-system calls (readdir, stat, readTail) for tests.
 */
export function readAntigravityActivity({ root = null, roots, now, activeMs, io, agents } = {}) {
  return collect(newState(root, 0, io), { roots, now, activeMs, agents });
}

/**
 * The watcher's source: a reader with its own caches (the brain/ listing for `discoveryTtlMs`, and each transcript's
 * parse keyed by file, mtime and size), so an unchanged 3-second poll only re-stats a few files. Each instance starts
 * empty. Tests pass their own root (or `antigravity: null` to the watcher).
 */
export function createAntigravityActivity({ root = DEFAULT_ANTIGRAVITY_ROOT, discoveryTtlMs = DISCOVERY_TTL_MS, io } = {}) {
  const state = newState(root, discoveryTtlMs, io);
  const read = ({ roots, now, activeMs, agents } = {}) => collect(state, { roots, now, activeMs, agents });
  read.root = root;
  read.invalidate = () => { state.discovery = null; };
  read.stats = () => ({ parses: state.parses, cached: state.parsed.size });
  return read;
}
