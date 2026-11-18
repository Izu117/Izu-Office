import { officeSnapshot, type Connection, type OfficeSnapshot } from "./office-snapshot.ts";

/** Same cadence and staleness rule as the daily 2D viewer: poll every 3 s, and a snapshot older than 9 s is stale when the tab returns. */
export const POLL_MS = 3000;
export const STALE_AFTER_MS = 9000;

export type WatchFeed = {
  readonly connection: Connection;
  readonly snapshot: OfficeSnapshot | null;
  start(): void;
};

type Deps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  doc?: Pick<Document, "hidden" | "addEventListener">;
  every?: (run: () => void, ms: number) => unknown;
};

/**
 * One poller for /__izu/watch. A failed or malformed read keeps the last snapshot and marks it "stale";
 * with no snapshot yet it is "unavailable". Hidden tabs do not poll. `onChange` runs after every attempt.
 */
export function createWatchFeed(onChange: () => void, deps: Deps = {}): WatchFeed {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = deps.now ?? Date.now;
  const doc = deps.doc ?? document;
  const every = deps.every ?? ((run, ms) => window.setInterval(run, ms));
  let connection: Connection = "connecting";
  let snapshot: OfficeSnapshot | null = null;
  let receivedAt = 0;
  let pending = false;

  async function poll(): Promise<void> {
    if (pending || doc.hidden) return;
    pending = true;
    try {
      const response = await fetchImpl("/__izu/watch", { cache: "no-store", signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error("Watch HTTP " + response.status);
      const next = officeSnapshot(await response.json(), now());
      if (!next) throw new Error("Invalid watch snapshot");
      snapshot = next;
      receivedAt = now();
      connection = "connected";
    } catch {
      connection = snapshot ? "stale" : "unavailable";
    } finally {
      pending = false;
      onChange();
    }
  }

  return {
    get connection() { return connection; },
    get snapshot() { return snapshot; },
    start() {
      doc.addEventListener("visibilitychange", () => {
        if (doc.hidden) { onChange(); return; }
        if (snapshot && now() - receivedAt >= STALE_AFTER_MS) { connection = "stale"; onChange(); }
        void poll();
      });
      every(() => void poll(), POLL_MS);
      void poll();
    },
  };
}
