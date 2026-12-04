// Read-only Shared Brain source for the work board (Packet 2). Reads the router row of each watched project in
// ACTIVE_HANDOFF.md and a few bounded sections of its handoffs/<Project>.md. Nothing is written, no model is called,
// and every string is sanitized before it leaves this module. Any failure returns { available: false } or a null
// project entry; it never throws, so /__izu/watch keeps serving the live watcher fields.
import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_ROOT = "G:\\AI-Workstation\\SHARED_BRAIN";
// Board key -> Shared Brain project name (the file name under handoffs/ and the router's snapshot link).
export const BRAIN_PROJECTS = new Map([
  ["hoc", "Hoc-List"],
  ["cotk", "COTK"],
  ["davinci", "Davinci-Edit"],
  ["auto", "COTK-Auto-Bot"],
  ["ocr", "OCR"],
  ["izu", "Izu-Office"],
]);
export const MAX_ITEMS = 3;
export const MAX_ITEM = 160;
export const MAX_STATUS = 220;
const MAX_BYTES = 64 * 1024;
const CACHE_MS = 8000;
const REDACTED = "[đã ẩn]";
const PRIVATE_PATH = "[đường dẫn riêng]";
// Built from parts so this file never carries the literal protected names.
const PRIVATE_MARKERS = ["_" + "private", "pha10_" + "decode"];
// A raw line longer than this is dropped before any parsing: never scanned, never cut mid-secret.
export const MAX_RAW_LINE = 2048;
// Where a path with spaces is taken to end (and, with the openers, to begin).
const PATH_END = new Set(["|", ";", ",", ")", "]", "`", '"', "'", "\n", "\r"]);
const PATH_START = new Set([...PATH_END, "(", "["]);
// A user profile root names a person. Each pattern is a single linear pass (no nested or overlapping quantifiers).
const PROFILE_ROOT = /(?<![A-Za-z])[A-Za-z]:[\\/]+users[\\/]|(?<![\w/~.-])(?:~[\\/]|\/(?:home|users)\/)/gi;
const PATH_ROOT = /(?<![A-Za-z])[A-Za-z]:[\\/]|(?<![\w/~.-])(?:~[\\/]|\/(?:home|users)\/)/gi;

/**
 * Private-marker and user-profile paths, by index scanning. The path runs from its root (a drive letter, ~/ or /home|/Users)
 * or else its token start, up to the next delimiter or the end of the line, so a path with spaces never leaks a trailing
 * user or file name.
 */
function redactPaths(text) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const marker of PRIVATE_MARKERS) for (let i = lower.indexOf(marker); i >= 0; i = lower.indexOf(marker, i + marker.length)) hits.push(i);
  for (const match of text.matchAll(PROFILE_ROOT)) hits.push(match.index);
  if (!hits.length) return text;
  hits.sort((a, b) => a - b);
  let out = "";
  let done = 0;
  for (const hit of hits) {
    if (hit < done) continue;
    let segment = hit;
    while (segment > done && !PATH_START.has(text[segment - 1])) segment -= 1;
    let start = -1;
    for (const match of text.slice(segment, hit + 1).matchAll(PATH_ROOT)) start = segment + match.index;
    if (start < 0) {
      start = hit;
      while (start > segment && !/\s/.test(text[start - 1])) start -= 1;
    }
    let end = hit;
    // A ; or , glued to more text ("a;b\secret.txt") may still be the path: only one followed by a space or the end stops it.
    while (end < text.length && !(PATH_END.has(text[end]) && !((text[end] === ";" || text[end] === ",") && /\S/.test(text[end + 1] ?? " ")))) end += 1;
    out += text.slice(done, start) + PRIVATE_PATH;
    done = end;
  }
  return out + text.slice(done);
}

/**
 * Any address with a local part and a domain, dotted or not (user@localhost), including a quoted local part
 * ("jane doe"@corp): found by index, not by a backtracking pattern.
 */
function redactEmails(text) {
  let out = "";
  let done = 0;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at < done) continue;
    let start = at;
    if (text[at - 1] === '"') {
      // Bounded look-back for the opening quote on the same line.
      const open = text.lastIndexOf('"', at - 2);
      if (open >= done && at - open <= 130 && !/[\r\n]/.test(text.slice(open, at))) start = open;
    }
    if (start === at) while (start > done && /[\w.+-]/.test(text[start - 1])) start -= 1;
    let end = at + 1;
    if (start === at || !/[A-Za-z0-9]/.test(text[end] ?? "")) continue;
    while (end < text.length && /[\w.-]/.test(text[end])) end += 1;
    while (text[end - 1] === "." || text[end - 1] === "-") end -= 1;
    out += text.slice(done, start) + REDACTED;
    done = end;
  }
  return out + text.slice(done);
}

/** Removes secrets, emails, UUIDs, long keys and private paths; collapses whitespace. Linear in the input length. */
export function sanitize(text) {
  // Keyed secrets go first, so a path redaction can never consume the key and strand its value.
  // A quoted value is redacted whole, spaces included; an unquoted one up to the next delimiter, since its end is ambiguous.
  // An Authorization header value (Basic, Digest, Bearer or any scheme) is redacted to the end of its line.
  const keyed = String(text)
    .replace(/\bAuthorization[ \t]*[:=][^\r\n]*/gi, REDACTED)
    .replace(/\b(?:password|passwd|pwd|token|secret|api[_-]?key|account[_-]?id|database[_-]?id)[ \t]*[:=][ \t]*(?:"[^"\n]*"?|'[^'\n]*'?|`[^`\n]*`?|[^|;,)\]\n]*)/gi, REDACTED);
  return redactEmails(redactPaths(keyed))
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{4,}/g, REDACTED)
    .replace(/\b(?:gh[pousr]_|github_pat_|xox[abprs]-|AKIA)[A-Za-z0-9_-]{4,}/g, REDACTED)
    .replace(/\bBearer[ \t]+[A-Za-z0-9._~+/=-]+/gi, REDACTED)
    // A bare Basic credential (has a digit, +, / or =, so "Basic setup" stays) and a bare Digest parameter list.
    .replace(/\bBasic[ \t]+(?=[A-Za-z0-9._~+/=-]*[0-9+/=])[A-Za-z0-9._~+/=-]{8,}/g, REDACTED)
    .replace(/\bDigest[ \t]+\w+=[^\r\n]*/g, REDACTED)
    // Anywhere, so a prefixed id (session_0f1e…, run-0f1e…) is still caught.
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, REDACTED)
    .replace(/\b[0-9a-f]{32,}\b/gi, REDACTED)
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, REDACTED)
    .replace(/\s+/g, " ")
    .trim();
}

const cap = (text, max) => (text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text);

/** Markdown inline syntax to plain text: links keep their label, emphasis and code marks are dropped. */
function plain(text) {
  return String(text)
    .replace(/!?\[([^[\]\n]{0,300})\]\([^()\n]{0,500}\)/g, "$1")
    .replace(/\*\*|__|`/g, "");
}

// Sanitized before and after the markdown pass, so stripping a mark can never reveal a redactable token.
const clean = (text, max) => cap(sanitize(plain(sanitize(text))), max);

function readBounded(file) {
  const fd = openSync(file, "r");
  try {
    const { size, mtimeMs } = fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, MAX_BYTES));
    const count = readSync(fd, buffer, 0, buffer.length, 0);
    return { text: buffer.toString("utf8", 0, count).replace(/^\uFEFF/, ""), mtimeMs };
  } finally {
    closeSync(fd);
  }
}

/** Lines of a bounded file; an over-long line is dropped whole. */
const rawLines = (markdown) => String(markdown).split(/\r?\n/).filter((line) => line.length <= MAX_RAW_LINE);

/**
 * Router rows keyed by Shared Brain project name. A row with a snapshot link (handoffs/<Name>.md) is keyed by the link only;
 * if its first cell names a different known project, the row contradicts itself and is dropped. Without a link, the first cell.
 */
export function parseRouter(markdown, known = BRAIN_PROJECTS.values()) {
  const names = new Set([...known].map((name) => name.toLowerCase()));
  const rows = new Map();
  for (const line of rawLines(markdown)) {
    if (!/^\s*\|/.test(line)) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    if (cells.length < 3 || cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    const linked = cells[1].match(/\(handoffs\/([^)/\\]{1,80})\.md\)/)?.[1];
    const first = plain(cells[0]).trim();
    if (linked && names.has(first.toLowerCase()) && first.toLowerCase() !== linked.toLowerCase()) continue;
    const status = clean(cells.slice(2).join(" | "), MAX_STATUS);
    const name = linked || first;
    if (status && name && !rows.has(name)) rows.set(name, status);
  }
  return rows;
}

const SECTION_KINDS = [
  ["nextSteps", /bước\s+(?:tiếp|kế)|next\s*step/i],
  ["gates", /cổng|chờ\s+owner|pending\s+gate|\bgates?\b|còn\s+mở|blocker/i],
  ["summary", /trạng\s+thái|tóm\s+tắt|summary|\bstatus\b|hiện\s+hành/i],
];
const LIST_ITEM = /^( {0,1})(?:[-*+]|\d+[.)])\s+(.+)$/;
const LABEL = /^\*{0,2}([^:*]{1,30}?)\*{0,2}\s*:\s*\*{0,2}\s*(.*)$/;

function items(lines) {
  const list = [];
  for (const line of lines) {
    const match = line.match(LIST_ITEM);
    if (match) list.push(match[2]);
  }
  const source = list.length ? list : lines.filter((line) => line.trim() && !/^\s*(?:\||>|```|[-*+]\s)/.test(line));
  return source.map((text) => clean(text, MAX_ITEM)).filter(Boolean).slice(0, MAX_ITEMS);
}

/**
 * Bounded sections of one handoff file: header date, summary, pending gates and next steps (each at most 3 items).
 * Fenced code blocks are skipped. Returns null when nothing is recognized (no title, no known section, no metadata label),
 * so a garbage file never yields a date or an empty "no gates" claim.
 */
export function parseHandoff(markdown) {
  const preamble = [];
  const sections = {};
  let current = preamble;
  let titled = false;
  let fence = null;
  for (const line of rawLines(markdown)) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (mark) { fence = mark; continue; }
    const heading = line.match(/^#{2,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const kind = SECTION_KINDS.find(([, pattern]) => pattern.test(heading[1]))?.[0];
      current = kind && !sections[kind] ? (sections[kind] = []) : [];
      continue;
    }
    if (/^#\s+\S/.test(line)) { titled = true; continue; }
    current.push(line);
  }
  let updated = null;
  let status = null;
  let labeled = false;
  const rest = [];
  for (const line of preamble) {
    const item = line.match(LIST_ITEM)?.[2] ?? line;
    const label = item.match(LABEL);
    const name = label?.[1].trim().toLowerCase();
    if (name && /^(cập nhật|updated(at)?|last updated)$/.test(name)) {
      labeled = true;
      updated ??= label[2].match(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/)?.[0] ?? null;
    } else if (name && /^(trạng thái|status|tóm tắt|summary)$/.test(name)) {
      labeled = true;
      status ??= "- " + label[2];
    } else if (!name || !/^(workspace|nhánh|branch)$/.test(name)) {
      rest.push(line);
    } else {
      labeled = true;
    }
  }
  if (!titled && !labeled && !Object.keys(sections).length) return null;
  const summary = sections.summary ? items(sections.summary) : items(status ? [status] : rest.filter((line) => LIST_ITEM.test(line)));
  return { updated, summary, gates: items(sections.gates ?? []), nextSteps: items(sections.nextSteps ?? []) };
}

function isoDate(header, mtimeMs) {
  if (header) {
    const normal = header.replace(" ", "T");
    if (/^\d{4}-\d{2}-\d{2}$/.test(normal) && Number.isFinite(Date.parse(normal))) return normal;
    const ms = Date.parse(normal);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return Number.isFinite(mtimeMs) && mtimeMs > 0 ? new Date(mtimeMs).toISOString() : null;
}

/**
 * One read of the Shared Brain. `available` is false when neither the router nor any handoff could be read.
 * Each project entry comes only from its own router row and its own handoff file, or is null.
 */
export function readSharedBrain({ root = process.env.IZU_SHARED_BRAIN_ROOT || DEFAULT_ROOT, projects = BRAIN_PROJECTS } = {}) {
  try {
    let router = new Map();
    let readable = false;
    try {
      router = parseRouter(readBounded(join(root, "ACTIVE_HANDOFF.md")).text);
      readable = true;
    } catch {
      // A missing router leaves only the handoff files.
    }
    const out = {};
    for (const [key, name] of projects) {
      let handoff = null;
      try {
        const { text, mtimeMs } = readBounded(join(root, "handoffs", name + ".md"));
        readable = true;
        const parsed = parseHandoff(text);
        if (parsed) handoff = { ...parsed, mtimeMs };
      } catch {
        // Missing or unreadable: this project has only its router row, if any.
      }
      const status = router.get(name) ?? null;
      // Without a recognized handoff, gates and next steps are unknown (null), never an empty "none" list.
      out[key] = status || handoff ? {
        status,
        updatedAt: handoff ? isoDate(handoff.updated, handoff.mtimeMs) : null,
        summary: handoff?.summary ?? [],
        gates: handoff?.gates ?? null,
        nextSteps: handoff?.nextSteps ?? null,
      } : null;
    }
    return readable ? { available: true, projects: out } : { available: false, projects: {} };
  } catch {
    return { available: false, projects: {} };
  }
}

/**
 * A short-lived cache so the 3-second watch poll does not reread the files every time. `projects` (optional, board key ->
 * Shared Brain name) widens the read to discovered projects; a different set is a cache miss.
 */
export function createSharedBrainCache({ ttlMs = CACHE_MS, read = readSharedBrain, ...options } = {}) {
  let hit = null;
  const cached = (now = Date.now(), projects) => {
    const key = projects ? JSON.stringify([...projects]) : "";
    if (hit && hit.key === key && now >= hit.at && now - hit.at < ttlMs) return hit.value;
    let value;
    try { value = read(projects ? { ...options, projects } : options); } catch { value = { available: false, projects: {} }; }
    hit = { at: now, key, value };
    return value;
  };
  cached.invalidate = () => { hit = null; };
  return cached;
}

// ---------- Project discovery from BRAIN_INDEX.md (watch-only; never a runner target) ----------
export const DEFAULT_PROJECTS_ROOT = "G:\\AI-Workstation\\Projects";
export const MAX_DISCOVERED = 12;
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{1,31}$/;
const BRAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DISPLAY_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,47}$/u;
/** A workspace path that may leave the server: an absolute drive path with plain characters, never under a user profile. */
export const safeWorkspace = (path) => typeof path === "string" && /^[A-Za-z]:\\[A-Za-z0-9 ._()\\-]{1,200}$/.test(path) &&
  !/^[A-Za-z]:\\users(?:\\|$)/i.test(path) && !/\\\\|[. ](?:\\|$)/.test(path);
const CORE_BY_BRAIN = new Map([...BRAIN_PROJECTS].map(([key, name]) => [name.toLowerCase(), key]));
const isDirectory = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/**
 * Pure parser of the BRAIN_INDEX.md workspace table: one { id, name, root, brain } per row with a snapshot link
 * (handoffs/<Name>.md), in table order. The workspace is the first `code` span of the first cell: an absolute drive path
 * as is, or a folder name under `projectsRoot`. Known core projects keep their board key (hoc, cotk...). Existence is not
 * checked here. Rows that fail any allowlist are dropped.
 */
export function parseBrainIndex(markdown, projectsRoot = DEFAULT_PROJECTS_ROOT) {
  const out = [];
  const ids = new Set();
  for (const line of rawLines(markdown)) {
    if (!/^\s*\|/.test(line)) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const brain = cells[1].match(/\(handoffs\/([^)/\\]{1,80})\.md\)/)?.[1];
    const workspace = cells[0].match(/`([^`]{1,200})`/)?.[1]?.trim();
    if (!brain || !workspace || !BRAIN_NAME.test(brain)) continue;
    const core = CORE_BY_BRAIN.get(brain.toLowerCase());
    const absolute = /^[A-Za-z]:[\\/]/.test(workspace);
    if (!absolute && (/^[~\\/]|^[A-Za-z]:/.test(workspace) || (!core && /[\\/]/.test(workspace)))) continue;
    const root = (absolute ? workspace : projectsRoot + "\\" + workspace).replace(/\//g, "\\").replace(/\\+$/, "");
    if (!safeWorkspace(root)) continue;
    // A core row keeps its board name and root (session-watch's watchRoots); only its key is taken from here.
    const name = core ? brain : absolute ? root.slice(root.lastIndexOf("\\") + 1) : workspace;
    const id = core ?? brain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!PROJECT_ID.test(id) || id === "constructor" || id === "prototype" || ids.has(id) || !DISPLAY_NAME.test(name)) continue;
    ids.add(id);
    out.push({ id, name, root, brain, ...(core ? { core: true } : {}) });
  }
  return out;
}

/**
 * Active Shared Brain projects: rows of BRAIN_INDEX.md whose workspace folder exists on disk (a deleted workspace drops
 * out on its own), at most MAX_DISCOVERED. Core projects are listed with their board key. Never throws: an unreadable
 * index gives [].
 */
export function discoverBrainProjects({ root = process.env.IZU_SHARED_BRAIN_ROOT || DEFAULT_ROOT, projectsRoot = DEFAULT_PROJECTS_ROOT, exists = isDirectory } = {}) {
  try {
    const { text } = readBounded(join(root, "BRAIN_INDEX.md"));
    const projects = parseBrainIndex(text, projectsRoot);
    let statuses = new Map();
    try {
      const { text: router } = readBounded(join(root, "ACTIVE_HANDOFF.md"));
      statuses = new Map([...parseRouter(router, projects.map((project) => project.brain))]
        .map(([name, status]) => [name.toLowerCase(), status]));
    } catch { /* A missing router leaves discovery based on the index and workspace. */ }
    return projects.filter((project) => !/đã hủy|retired/i.test(statuses.get(project.brain.toLowerCase()) ?? "") &&
      (project.core || exists(project.root))).slice(0, MAX_DISCOVERED);
  } catch {
    return [];
  }
}

/** The discovery with the same short TTL as the notes, so the 3-second poll rereads BRAIN_INDEX.md at most every 8 s. */
export function createBrainDiscovery({ ttlMs = CACHE_MS, discover = discoverBrainProjects, ...options } = {}) {
  let hit = null;
  const cached = (now = Date.now()) => {
    if (hit && now >= hit.at && now - hit.at < ttlMs) return hit.value;
    let value;
    try { value = discover(options); } catch { value = []; }
    hit = { at: now, value: Array.isArray(value) ? value : [] };
    return hit.value;
  };
  cached.invalidate = () => { hit = null; };
  return cached;
}
