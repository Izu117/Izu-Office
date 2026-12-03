import { officeSnapshot, type Connection, type OfficeSnapshot } from "./office-snapshot.ts";

/** Same cadence and staleness rule as the daily 2D viewer: poll every 3 s, and a snapshot older than 9 s is stale when the tab returns. */
export const POLL_MS = 3000;
export const STALE_AFTER_MS = 9000;

export type WatchFeed = {
  readonly connection: Connection;
  readonly snapshot: OfficeSnapshot | null;
  start(): void;
};

export type EventSourceLike = {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  onerror: ((event: Event) => void) | null;
  close(): void;
};

type Deps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  doc?: Pick<Document, "hidden" | "addEventListener">;
  every?: (run: () => void, ms: number) => unknown;
  eventSourceFactory?: (url: string) => EventSourceLike;
};

/**
 * One feed for the watcher. Server-sent events (/__izu/stream) are primary; the 3 s poll of /__izu/watch is the fallback
 * and the only path where EventSource is missing. While the stream is open and fresh the poll tick does nothing.
 * A failed or malformed read keeps the last snapshot and marks it "stale"; with no snapshot yet it is "unavailable".
 * Hidden tabs hold no stream and do not poll. `onChange` runs after every attempt.
 */
export function createWatchFeed(onChange: () => void, deps: Deps = {}): WatchFeed {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const doc = deps.doc ?? document;
  const every = deps.every ?? ((run, ms) => window.setInterval(run, ms));
  const factory = deps.eventSourceFactory ?? (typeof EventSource === "function" ? (url: string): EventSourceLike => new EventSource(url) : undefined);
  let connection: Connection = "connecting";
  let snapshot: OfficeSnapshot | null = null;
  let receivedAt = 0;
  let pending = false;
  let source: EventSourceLike | null = null;
  let openedAt = 0;
  let generation = 0;
  let pollFallback = false;

  function closeStream(): void {
    const current = source;
    source = null;
    if (!current) return;
    current.onerror = null;
    current.close();
  }

  function accept(event: { data?: unknown }, from: EventSourceLike): void {
    if (from !== source || typeof event.data !== "string") return;
    let next: OfficeSnapshot | null = null;
    try { next = officeSnapshot(JSON.parse(event.data), now()); } catch { next = null; }
    if (!next) return;
    generation += 1;
    pollFallback = false;
    snapshot = next;
    receivedAt = now();
    connection = "connected";
    onChange();
  }

  /** Opens the stream when possible; returns whether one is open. */
  function openStream(): boolean {
    if (source) return true;
    if (!factory || doc.hidden) return false;
    try {
      const opened = factory("/__izu/stream");
      source = opened;
      openedAt = now();
      opened.addEventListener("snapshot", (event) => accept(event, opened));
      opened.addEventListener("message", (event) => accept(event, opened));
      opened.onerror = () => {
        if (source !== opened) return;
        closeStream();
        connection = snapshot ? "stale" : "unavailable";
        onChange();
        void poll();
      };
    } catch {
      source = null;
      return false;
    }
    return true;
  }

  /** A hung stream (open, never a snapshot) polls every tick while recovery is retried, until a real snapshot arrives. */
  function tick(): void {
    if (doc.hidden) return;
    if (source && now() - Math.max(receivedAt, openedAt) >= STALE_AFTER_MS) {
      closeStream();
      connection = snapshot ? "stale" : "unavailable";
      pollFallback = true;
      onChange();
    }
    if (source && !pollFallback) return;
    if (pollFallback) void poll();
    if (!openStream() && !pollFallback) void poll();
  }

  async function poll(): Promise<void> {
    if (pending || doc.hidden) return;
    pending = true;
    const seq = ++generation;
    try {
      const response = await fetchImpl("/__izu/watch", { cache: "no-store", signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error("Watch HTTP " + response.status);
      const next = officeSnapshot(await response.json(), now());
      if (!next) throw new Error("Invalid watch snapshot");
      if (seq !== generation || doc.hidden) return;
      snapshot = next;
      receivedAt = now();
      connection = "connected";
    } catch {
      if (seq !== generation || doc.hidden) return;
      connection = snapshot ? "stale" : "unavailable";
    } finally {
      pending = false;
      if (seq === generation && !doc.hidden) onChange();
    }
  }

  return {
    get connection() { return connection; },
    get snapshot() { return snapshot; },
    start() {
      doc.addEventListener("visibilitychange", () => {
        if (doc.hidden) { generation += 1; closeStream(); onChange(); return; }
        if (snapshot && now() - receivedAt >= STALE_AFTER_MS) { connection = "stale"; onChange(); }
        if (!openStream()) void poll();
      });
      every(tick, POLL_MS);
      if (!openStream()) void poll();
    },
  };
}
