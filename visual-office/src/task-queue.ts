export const progressLabels = {
  queued: "Chờ gửi",
  working: "Đang làm",
  blocked: "Bị chặn",
  done: "Hoàn tất",
};

export type Progress = keyof typeof progressLabels;

export interface TaskUpdate {
  at: string;
  status: Progress;
  result: string;
}

export interface LocalTask {
  id: string;
  room: string;
  recipient: string;
  body: string;
  createdAt: string;
  updates: TaskUpdate[];
  handedOffAt?: string;
  sessionId?: string;
  sessionObservedAt?: string;
  run?: DeepSeekRun;
}

export interface DeepSeekResult {
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  elapsedMs: number;
  text: string;
  tokens: { input: number; output: number; reasoning: number } | null;
  cost: number | null;
  toolEvents: number;
  stderrTail: string;
  error?: string;
}
export interface DeepSeekRun extends DeepSeekResult {
  runId: string;
  status: "running" | "succeeded" | "failed";
  finishedAt?: string;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export function deepSeekResult(value: unknown): DeepSeekResult {
  const data = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const usage = data.tokens as DeepSeekResult["tokens"];
  const bytes = new TextEncoder().encode(typeof data.text === "string" ? data.text : "");
  let end = Math.min(bytes.length, 32 * 1024);
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
  return {
    ok: data.ok === true, exitCode: finite(data.exitCode) ? data.exitCode : null,
    timedOut: data.timedOut === true, cancelled: data.cancelled === true,
    elapsedMs: finite(data.elapsedMs) ? Math.max(0, data.elapsedMs) : 0,
    text: new TextDecoder().decode(bytes.subarray(0, end)),
    tokens: usage && [usage.input, usage.output, usage.reasoning].every(finite) ? usage : null,
    cost: finite(data.cost) ? data.cost : null, toolEvents: finite(data.toolEvents) ? data.toolEvents : 0,
    stderrTail: typeof data.stderrTail === "string" ? data.stderrTail.slice(-4096) : "",
    ...(typeof data.error === "string" ? { error: data.error } : {}),
  };
}

function validRun(value: unknown): value is DeepSeekRun {
  if (!value || typeof value !== "object") return false;
  const run = value as DeepSeekRun;
  return typeof run.runId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(run.runId)
    && ["running", "succeeded", "failed"].includes(run.status)
    && typeof run.ok === "boolean" && (run.exitCode === null || finite(run.exitCode))
    && typeof run.timedOut === "boolean" && typeof run.cancelled === "boolean"
    && finite(run.elapsedMs) && typeof run.text === "string" && finite(run.toolEvents)
    && typeof run.stderrTail === "string" && (run.cost === null || finite(run.cost))
    && (run.tokens === null || !!run.tokens && [run.tokens.input, run.tokens.output, run.tokens.reasoning].every(finite))
    && (run.error === undefined || typeof run.error === "string")
    && (run.finishedAt === undefined || typeof run.finishedAt === "string")
    && (run.status === "running" || typeof run.finishedAt === "string");
}

// Personal contract. The IMAO contract is reserved for mock workers.
export type TaskContract = Pick<LocalTask, "id" | "room" | "recipient" | "body" | "createdAt">;

const prefix = "izu-office:queue:v1:";
export const currentStatus = (task: LocalTask): Progress => task.updates.at(-1)?.status ?? "queued";

export function readQueue(): LocalTask[] {
  const tasks: LocalTask[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const task = JSON.parse(localStorage.getItem(key) ?? "null") as LocalTask | null;
      if (task && key === prefix + task.id && typeof task.body === "string"
        && typeof task.room === "string" && typeof task.recipient === "string"
        && typeof task.createdAt === "string" && Array.isArray(task.updates)
        && (task.handedOffAt === undefined || typeof task.handedOffAt === "string")
        && task.updates.every((update) => update && Object.hasOwn(progressLabels, update.status)
          && typeof update.at === "string" && typeof update.result === "string")) {
        if (!validRun(task.run)) delete task.run;
        else task.run = { ...task.run, ...deepSeekResult(task.run) };
        tasks.push(task);
      }
    } catch {
      // Leave unreadable records in storage. Other tasks still load.
    }
  }
  return tasks.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
}

export function enqueue(room: string, recipient: string, body: string): LocalTask {
  const contract: TaskContract = { id: crypto.randomUUID(), room, recipient, body, createdAt: new Date().toISOString() };
  const task: LocalTask = { ...contract, updates: [] };
  localStorage.setItem(prefix + task.id, JSON.stringify(task));
  return task;
}

async function saveTask(id: string, change: (task: LocalTask) => void): Promise<LocalTask> {
  const save = () => {
    const task = readQueue().find((entry) => entry.id === id);
    if (!task) throw new Error("Task not found");
    change(task);
    localStorage.setItem(prefix + id, JSON.stringify(task));
    return task;
  };
  return navigator.locks ? navigator.locks.request(prefix + id, save) : save();
}

export function updateTask(id: string, status: Progress, result: string): Promise<LocalTask> {
  return saveTask(id, (task) => task.updates.push({ at: new Date().toISOString(), status, result }));
}

export function saveDeepSeekRun(id: string, run: DeepSeekRun): Promise<LocalTask> {
  return saveTask(id, (task) => { task.run = { ...run, ...deepSeekResult(run) }; });
}

export async function recoverInterruptedRuns(): Promise<number> {
  let recovered = 0;
  for (const task of readQueue()) {
    if (task.run?.status !== "running") continue;
    await saveTask(task.id, (current) => {
      if (current.run?.status !== "running") return;
      current.run = {
        ...current.run, status: "failed", ok: false, finishedAt: new Date().toISOString(),
        error: "Trang đã tải lại khi đang chạy. Kết quả (nếu có) nằm trong runs/deepseek-runs/" + current.run.runId,
      };
      recovered++;
    });
  }
  return recovered;
}

export function confirmHandoff(id: string): Promise<LocalTask> {
  return saveTask(id, (task) => { task.handedOffAt ??= new Date().toISOString(); });
}

export function bindSession(id: string, sessionId: string, observedAt: string): Promise<LocalTask> {
  return saveTask(id, (task) => {
    task.sessionId = sessionId;
    task.sessionObservedAt = observedAt;
  });
}

export function readLegacyNotes(recipient: string): string[] {
  const notes: unknown = JSON.parse(localStorage.getItem("izu-office:local-tasks:" + recipient) ?? "[]");
  return Array.isArray(notes) ? notes.filter((note): note is string => typeof note === "string") : [];
}
