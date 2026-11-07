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
          && typeof update.at === "string" && typeof update.result === "string")) tasks.push(task);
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
