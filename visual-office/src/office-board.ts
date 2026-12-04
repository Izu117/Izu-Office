import "./office-board.css";
import "./flow-map.css";
import "./neon-composer.css";
import "./motion-craft.css";
import { RECONNECT_GRACE_MS, createLocalClock, createWatchFeed } from "./watch-feed.ts";
import { SPARK_MINUTES, boardRooms, boardTelemetry, boardView, createSessionTelemetry, matchesProject, projectDetail, projectStats,
  type ActiveCard, type BoardKpis, type BoardView, type BrainDetail, type LaneStatus, type ProjectStats } from "./board-model.ts";
import { roomsFor, type RoomConfig } from "./office-rooms.ts";
import { createFlowMap } from "./flow-map.ts";
import { formatElapsed } from "./flow-map-model.ts";
import { mountLegacyNotice } from "./legacy-notice.ts";
import { createNeonComposer } from "./neon-composer.ts";
import { routeFor, searchForView, type OfficeView } from "./route.ts";
import { activityTime } from "./claude-activity.ts";
import { createEventFeed, eventId, focusIndex, freshEventIds, visibleEvents, type FeedEvent } from "./event-feed.ts";
import { compactPrompt, gatePillEnabled, nextPendingGateProject, pendingGateProjects, sessionStartPrompt, workspacePath } from "./project-actions.ts";
import { applyTheme, resolveTheme, savedTheme, saveTheme, searchForTheme, type Theme } from "./theme.ts";
import { applyMotionOverride, resolveMotionOverride, savedMotionOverride, saveMotionOverride, searchForMotion } from "./motion-pref.ts";
import { keepFocusVisible, resolveShortcut } from "./shortcuts.ts";
import { tabTitle } from "./tab-title.ts";

// The office page (/, /?scene=board and the retired 2d/v1/v2/studio aliases): read-only, laid out as
// projects | active projects and latest handoffs | selected project, or (/?view=map) as the signal flow map beside the same
// selected-project panel. No dispatch, no chat, no writes; the only stored values are the theme choice (theme.ts) and the
// flow map's motion opt-in (motion-pref.ts).
const VIEW_TITLES: Record<OfficeView, string> = { board: "Bảng giao việc", map: "Sơ đồ luồng" };
let theme: Theme = resolveTheme(location.search, savedTheme());
applyTheme(theme);
document.body.className = "office-board";
document.body.innerHTML = `
  <header class="board-top">
    <span class="board-brand"><span class="board-mark" aria-hidden="true"></span>Izu Office</span>
    <nav class="board-views" aria-label="Chế độ xem">
      <button type="button" title="Chuyển Bảng / Sơ đồ (M)" aria-keyshortcuts="M" data-view="board" aria-pressed="true">Bảng giao việc</button>
      <button type="button" title="Chuyển Bảng / Sơ đồ (M)" aria-keyshortcuts="M" data-view="map" aria-pressed="false">Sơ đồ luồng</button>
    </nav>
    <aside>
      <span class="board-connection" data-state="connecting" role="status"><i aria-hidden="true"></i><span>Đang kết nối</span></span>
      <div class="board-theme" role="group" aria-label="Giao diện">
        <button type="button" data-theme-choice="light" aria-pressed="true">Sáng</button>
        <button type="button" data-theme-choice="dark" aria-pressed="false">Tối</button>
      </div>
    </aside>
  </header>
  <main data-connection="connecting">
    <div class="board-heading">
      <h1>Bảng giao việc</h1>
      <div class="board-heading-meta">
        <button type="button" class="neon-composer-trigger" aria-haspopup="dialog" aria-controls="neon-composer" title="Soạn lệnh Neon (N)" aria-keyshortcuts="N">Soạn lệnh Neon</button>
        <button type="button" class="board-gates" aria-controls="board-detail-title" title="Nhảy tới dự án có cổng chờ (G)" aria-keyshortcuts="G" hidden></button>
        <p class="board-sync">Chưa nhận dữ liệu.</p>
      </div>
    </div>
    <p class="board-notice" role="status" hidden></p>
    <div class="board-kpi-strip" role="group" aria-label="Chỉ số trực tiếp">
      <div class="board-kpi-tile" data-kpi="projects"><span class="board-kpi-title"><svg class="board-kpi-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5.5 8 2.5l6 3-6 3-6-3Zm0 3.2 6 3 6-3M2 11.7l6 3 6-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>Dự án chạy</span><p class="board-kpi-value"><span class="board-lamp" aria-hidden="true" hidden></span><strong>—</strong></p><p class="board-kpi-note">Chưa xác nhận</p></div>
      <div class="board-kpi-tile" data-kpi="lanes"><span class="board-kpi-title"><svg class="board-kpi-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5h3.5v3.5H3.5Zm5.5 0h3.5v3.5H9ZM6.25 9.5h3.5V13h-3.5ZM5.25 7v1.4h5.5V7M8 8.4V9.5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>Tác nhân live</span><p class="board-kpi-value"><strong>—</strong></p><p class="board-kpi-note">Chưa xác nhận</p></div>
      <button type="button" class="board-kpi-tile" data-kpi="watchdog" aria-controls="board-detail-title" disabled><span class="board-kpi-title"><svg class="board-kpi-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8.8" r="5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 6v3l2 1.2M6.2 2h3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>Watchdog &gt; 5p</span><span class="board-kpi-value"><strong>—</strong></span><span class="board-kpi-note">Chưa xác nhận</span></button>
      <div class="board-kpi-tile" data-kpi="completed"><span class="board-kpi-title"><svg class="board-kpi-ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m5.5 8.1 1.7 1.7 3.4-3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>Hoàn tất phiên</span><p class="board-kpi-value"><strong>0</strong></p><p class="board-kpi-note">lượt xong</p></div>
    </div>
    <div class="board-layout" data-view="board">
      <section class="flow-map" aria-labelledby="flow-map-title">
        <h2 id="flow-map-title">Luồng tín hiệu</h2>
      </section>
      <nav aria-labelledby="board-projects-title">
        <h2 id="board-projects-title">Dự án</h2>
        <div class="board-filter">
          <input type="search" class="board-filter-input" placeholder="Lọc dự án (/)" aria-label="Lọc dự án" aria-keyshortcuts="/" autocomplete="off" spellcheck="false">
          <button type="button" class="board-filter-clear" aria-label="Xoá lọc" hidden>×</button>
        </div>
        <div class="board-rooms"></div>
        <p class="board-filter-none" role="status" hidden>Không có dự án khớp</p>
      </nav>
      <div class="board-center">
        <section aria-labelledby="board-active-title">
          <div class="board-section-heading"><h2 id="board-active-title">Đang hoạt động</h2><p class="board-secondary"></p></div>
          <div class="board-active"></div>
        </section>
        <section class="board-latest" aria-labelledby="board-latest-title">
          <div class="board-section-heading"><h2 id="board-latest-title">Giao việc gần nhất</h2><p class="board-secondary">Một lượt theo từng dự án</p></div>
          <table>
            <thead><tr><th scope="col">Dự án</th><th scope="col">Tuyến giao việc</th><th scope="col">Khởi chạy</th><th scope="col">Trạng thái</th></tr></thead>
            <tbody></tbody>
          </table>
          <p class="board-empty" hidden></p>
        </section>
      </div>
      <section class="board-detail" aria-labelledby="board-detail-title">
        <div class="board-section-heading"><h2 id="board-detail-title">Chi tiết dự án</h2></div>
        <div class="board-actions">
          <button type="button" class="board-copy" data-copy="prompt" title="Copy lệnh mở phiên"><svg class="board-copy-ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m5 6.5 2 1.7-2 1.8m3.5 0H11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="board-copy-label"><span>Mở phiên</span><span>Đã chép</span><span>Lỗi</span></span></button>
          <button type="button" class="board-copy" data-copy="path" title="Copy đường dẫn"><svg class="board-copy-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.2 1.5H12.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg><span class="board-copy-label"><span>Thư mục</span><span>Đã chép</span><span>Lỗi</span></span></button>
          <button type="button" class="board-copy" data-copy="compact" title="Copy lệnh compact-all"><svg class="board-copy-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.2 8 2.8l5 2.4-5 2.4-5-2.4Zm0 3 5 2.4 5-2.4M3 11.2l5 2.4 5-2.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="board-copy-label"><span>Compact</span><span>Đã chép</span><span>Lỗi</span></span></button>
          <span class="board-sr-only" role="status" aria-live="polite"></span>
        </div>
        <div class="board-detail-body" aria-live="polite"></div>
      </section>
    </div>
    <section class="board-events" aria-labelledby="board-events-title">
      <div class="board-section-heading"><h2 id="board-events-title">Sự kiện gần nhất</h2><p class="board-secondary">Chỉ trong phiên này</p></div>
      <ol class="board-event-list"></ol>
      <p class="board-empty">Chưa ghi nhận chuyển trạng thái mới trong phiên này.</p>
    </section>
  </main>`;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const connectionBox = $(".board-connection");
const connectionLabel = connectionBox.querySelector("span")!;
const main = $("main");
const syncEl = $(".board-sync");
const noticeEl = $(".board-notice");
const roomsBox = $(".board-rooms");
const activeBox = $(".board-active");
const activeSummary = $(".board-center .board-secondary");
const tbody = $<HTMLTableSectionElement>("tbody");
const handoffEmpty = $(".board-empty");
const detailBox = $(".board-detail-body");
const layout = $(".board-layout");
const heading = $("h1");
const viewButtons = new Map([...document.querySelectorAll<HTMLButtonElement>(".board-views button")].map((button) => [button.dataset.view as OfficeView, button]));
const themeButtons = [...document.querySelectorAll<HTMLButtonElement>(".board-theme button")];
const gatesPill = $<HTMLButtonElement>(".board-gates");
const copyButtons = [...document.querySelectorAll<HTMLButtonElement>(".board-copy")];
const copyLive = $(".board-sr-only");
const eventsPanel = $(".board-events");
const eventList = $(".board-event-list");
const eventEmpty = $(".board-events .board-empty");
const kpiStrip = $(".board-kpi-strip");
const kpiTile = (name: string) => $(`.board-kpi-tile[data-kpi="${name}"]`);
const filterInput = $<HTMLInputElement>(".board-filter-input");
const filterClear = $<HTMLButtonElement>(".board-filter-clear");
const filterNone = $(".board-filter-none");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; data?: Record<string, string>; attrs?: Record<string, string> } = {}, ...children: Node[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [key, value] of Object.entries(props.data ?? {})) node.dataset[key] = value;
  for (const [key, value] of Object.entries(props.attrs ?? {})) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
const setText = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };

// Selection belongs to this page only. It never filters or reorders the global lists.
// The six fixed projects, then any project the watcher discovered from the Shared Brain index (roomsFor), appended in order.
let projects = boardRooms();
let selected = projects.find((room) => room.id === "hoc")?.id ?? projects[0].id;
let selectionSeq = 0;
const navButtons = new Map<string, HTMLButtonElement>();

function addNavButton(room: RoomConfig): void {
  const indicator = el("span", { class: "board-indicator", attrs: { "aria-hidden": "true" }, data: { tone: "unknown" } });
  const label = el("span", { class: "board-room-state" });
  const ide = el("span", { class: "board-ide-pill", attrs: { hidden: "" } });
  const head = el("span", { class: "board-room-head" }, el("span", { class: "board-room-name", text: room.name }), el("span", { class: "board-room-dots", attrs: { "aria-hidden": "true" } }));
  const button = el("button", { attrs: { type: "button", "aria-controls": "board-detail-title" }, data: { room: room.id } }, indicator, head, label, ide);
  roomsBox.append(button);
  navButtons.set(room.id, button);
}
for (const room of projects) addNavButton(room);

function roomButtonForFocus(id: string): HTMLButtonElement | undefined {
  const button = navButtons.get(id);
  if (button && !button.hidden) return button;
  return projects.map((room) => navButtons.get(room.id)).find((roomButton) => roomButton && !roomButton.hidden);
}

/** Keep the navigation in the same order as the snapshot and number shortcuts. */
function syncProjects(): void {
  const next = boardRooms(roomsFor(feed.snapshot));
  if (next.map((room) => room.id).join("\n") === projects.map((room) => room.id).join("\n")) return;
  const active = document.activeElement;
  const focusedAt = projects.findIndex((room) => navButtons.get(room.id) === active);
  const focusedId = projects[focusedAt]?.id;
  projects = next;
  projectIds = projects.map((room) => room.id);
  for (const [id, button] of navButtons) if (!projectIds.includes(id)) { button.remove(); navButtons.delete(id); }
  for (const room of projects) if (!navButtons.has(room.id)) addNavButton(room);
  projectIds.forEach((id, index) => {
    const button = navButtons.get(id)!;
    const current = roomsBox.children[index];
    if (button !== current) roomsBox.insertBefore(button, current ?? null);
  });
  if (typeof applyFilter === "function") applyFilter();
  if (focusedId && document.activeElement !== navButtons.get(focusedId)) {
    const id = projectIds[focusIndex(projectIds, focusedId, focusedAt)];
    const button = typeof roomButtonForFocus === "function" ? roomButtonForFocus(id) : navButtons.get(id);
    const target = button ?? (typeof filterInput !== "undefined" ? filterInput : undefined);
    target?.focus({ preventScroll: true });
  }
  if (!projectIds.includes(selected)) select(projects[0].id);
}

function select(id: string): void {
  if (id !== selected) for (const button of copyButtons) resetCopy(button);
  if (typeof navButtons !== "undefined" && typeof clearFilter === "function") {
    if (navButtons.get(id)?.hidden) clearFilter();
  }
  selectionSeq++;
  selected = id;
  paintDetail();
  paintSelection();
  paintMap();
}
// Built once, outside render(): a poll never recreates it after it is dismissed.
mountLegacyNotice(main, routeFor(location.search).legacy, () => (view === "map" ? viewButtons.get("map") : navButtons.get(selected)));
document.addEventListener("click", (event) => {
  const target = (event.target as Element).closest<HTMLElement>("button[data-room]");
  if (target?.dataset.room) select(target.dataset.room);
});

// The filter hides sidebar buttons in place so project order and shortcut numbers stay fixed.
function applyFilter(): void {
  const query = filterInput.value;
  let shown = 0;
  for (const room of projects) {
    const match = matchesProject(room.name, query);
    navButtons.get(room.id)!.hidden = !match;
    if (match) shown++;
  }
  filterClear.hidden = query === "";
  filterNone.hidden = shown > 0;
}
function clearFilter(): void {
  filterInput.value = "";
  applyFilter();
}
filterInput.addEventListener("input", applyFilter);
filterInput.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing) return;
  event.preventDefault();
  clearFilter();
  roomButtonForFocus(selected)?.focus();
});
filterClear.addEventListener("click", () => { clearFilter(); filterInput.focus({ preventScroll: true }); });

// Theme: only colours change, so switching never moves anything. A URL that pins ?theme= is rewritten to match.
function paintTheme(): void {
  applyTheme(theme);
  for (const button of themeButtons) button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
}
for (const button of themeButtons) button.addEventListener("click", () => {
  const next = button.dataset.themeChoice as Theme;
  if (next === theme) return;
  theme = next;
  saveTheme(theme);
  const search = searchForTheme(location.search, theme);
  if (search !== location.search) history.replaceState(history.state, "", location.pathname + search + location.hash);
  paintTheme();
});
paintTheme();

// Pending gates (Shared Brain notes): the pill cycles the selection through every project that has one. Focus stays on
// the pill so repeated presses keep cycling. Only connected data navigates: a stale snapshot leaves the pill inert.
function paintGates(): void {
  gatesPill.hidden = !feed.snapshot;
  const count = pendingGateProjects(projects, feed.snapshot).length;
  setText(gatesPill, count ? `${count} dự án có cổng chờ` : "Không có cổng chờ");
  gatesPill.disabled = !gatePillEnabled(feed.connection, count);
  gatesPill.dataset.pending = String(count > 0);
}
function gotoNextGate(): boolean {
  if (!gatePillEnabled(feed.connection, pendingGateProjects(projects, feed.snapshot).length)) return false;
  const next = nextPendingGateProject(projects, feed.snapshot, selected);
  if (next) select(next);
  return true;
}
gatesPill.addEventListener("click", gotoNextGate);

// Copy helpers for the selected project. Every label is stacked in one grid cell, so the button keeps its width.
const copyTimers = new Map<HTMLButtonElement, number>();
function resetCopy(button: HTMLButtonElement): void {
  window.clearTimeout(copyTimers.get(button));
  delete button.dataset.copyState;
  if (typeof copyLive !== "undefined" && copyLive.textContent && copyButtons.every((item) => !item.dataset.copyState)) copyLive.textContent = "";
}
let copySeq = 0;
async function writeClipboard(text: string, boardSelection?: number): Promise<boolean> {
  const seq = ++copySeq;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (seq !== copySeq || (boardSelection !== undefined && boardSelection !== selectionSeq)) return false;
    // Keep the temporary textarea inside the active dialog so native modality allows selection.
    const active = document.activeElement as HTMLElement | SVGElement | null;
    const host = document.querySelector(".neon-composer[open]") ?? document.body;
    const area = el("textarea", { class: "board-copy-buffer", attrs: { readonly: "", "aria-hidden": "true" } });
    area.value = text;
    host.append(area);
    area.select();
    let done = false;
    try { done = document.execCommand("copy"); } catch { done = false; }
    area.remove();
    active?.focus({ preventScroll: true });
    return done;
  }
}
for (const button of copyButtons) button.addEventListener("click", async () => {
  // A copy that resolves after the selection moved on reports nothing: select() already cleared the old project's state.
  const project = selected;
  const selection = selectionSeq;
  const catalog = feed.snapshot?.catalog;
  const action = button.dataset.copy;
  const text = action === "compact" ? compactPrompt(project, catalog)
    : action === "prompt" ? sessionStartPrompt(project, catalog) : workspacePath(project, catalog);
  const done = text !== null && await writeClipboard(text, selection);
  if (project !== selected) return;
  if (selection !== selectionSeq) return;
  resetCopy(button);
  button.dataset.copyState = done ? "done" : "failed";
  const actionLabel = action === "compact" ? "lệnh compact-all" : action === "prompt" ? "lệnh mở phiên" : "đường dẫn";
  if (typeof copyLive !== "undefined") setText(copyLive, done ? `Đã chép ${actionLabel}` : `Không chép được ${actionLabel}`);
  copyTimers.set(button, window.setTimeout(() => resetCopy(button), 1800));
});

// Recent events: diffed in memory from connected polls only; the preview shows its own fixed list only on the map while
// it is on.
const events = createEventFeed();
/** This page's own memory of real events, for the session count and the 15-minute rhythm; the listed feed is much shorter. */
const session = createSessionTelemetry();
let demoSince = 0;
let lastEvents = "";
// Real events already shown (or absorbed while the preview was listed): only a first sighting gets the one-shot highlight.
let seenEvents: ReadonlySet<string> = new Set();
function paintEvents(): void {
  const tracked = freshEventIds(seenEvents, events.events());
  seenEvents = tracked.seen;
  const list = visibleEvents(view, flowMap.demo, events.events(), demoSince);
  const now = Date.now();
  const rows = list.map((event) => ({ ...event, id: eventId(event), time: activityTime(event.at, now) }));
  const key = JSON.stringify(rows.map((row) => [row.id, row.time, row.text, row.demo, row.seed]));
  if (key === lastEvents) return;
  lastEvents = key;
  // Rebuilding the list drops the focused row; give focus back to the same event, or the row now in its place.
  const buttons = () => [...eventList.querySelectorAll<HTMLButtonElement>("button[data-event-id]")];
  const active = document.activeElement;
  const focusedAt = active instanceof HTMLButtonElement && eventList.contains(active) ? buttons().indexOf(active) : -1;
  const focusedId = focusedAt >= 0 ? (active as HTMLButtonElement).dataset.eventId! : null;
  eventList.replaceChildren(...rows.map((row) => el("li", {}, el("button", { attrs: { type: "button", "aria-controls": "board-detail-title" }, data: { room: row.projectId, demo: String(row.demo), eventId: row.id, ...(tracked.fresh.has(row.id) && !row.demo ? { fresh: "true" } : {}) } },
    el("time", { text: row.time }),
    el("span", { class: "board-event-text", text: row.text }),
    ...(row.demo ? [el("span", { class: "board-event-tag", text: "Xem thử" })] : []),
    ...(row.seed ? [el("span", { class: "board-event-tag", data: { kind: "seed" }, text: "Gần đây" })] : [])))));
  eventEmpty.hidden = rows.length > 0;
  if (focusedId !== null) buttons()[focusIndex(rows.map((row) => row.id), focusedId, focusedAt)]?.focus({ preventScroll: true });
}
// Once played, the highlight is dropped, so moving the panel between views never replays it.
eventList.addEventListener("animationend", (event) => {
  if (event.animationName === "board-event-flash") delete (event.target as HTMLElement).dataset.fresh;
});
// Reparenting the panel or turning motion on would otherwise (re)play the flash on rows still marked fresh.
function clearFreshEvents(): void {
  for (const node of eventList.querySelectorAll<HTMLElement>("[data-fresh]")) delete node.dataset.fresh;
}

const composerTrigger = $<HTMLButtonElement>(".neon-composer-trigger");
const composer = createNeonComposer(writeClipboard, document, composerTrigger);
composerTrigger.addEventListener("click", () => {
  composerTrigger.focus({ preventScroll: true });
  composer.open(selected);
});

// One page, two layouts. Switching keeps the selection and the poller, and only rewrites the `view` query parameter.
const initialMotionOverride = resolveMotionOverride(location.search, savedMotionOverride());
applyMotionOverride(initialMotionOverride);
const flowMap = createFlowMap(select, document, (demo) => {
  if (demo) demoSince = Date.now();
  paintEvents();
  paintComposerTelemetry();
}, () => composer.open(selected), {
  initialMotionOverride,
  onMotionOverrideChange: (on) => {
    saveMotionOverride(on);
    clearFreshEvents();
    applyMotionOverride(on);
    const search = searchForMotion(location.search, on);
    if (search !== location.search) history.replaceState(history.state, "", location.pathname + search + location.hash);
  },
});
$(".flow-map").append(flowMap.root);
let view: OfficeView = routeFor(location.search).view;
function setView(next: OfficeView, updateUrl: boolean): void {
  // Before the outgoing layout is hidden (flow-map.css), pull focus out of it onto the next view's button.
  keepFocusVisible(document.activeElement, layout.querySelectorAll(next === "board" ? ":scope > .flow-map" : ":scope > nav, :scope > .board-center"), viewButtons.get(next));
  view = next;
  layout.dataset.view = next;
  // The event panel sits under the flow map stage, or at the foot of the board's centre column.
  clearFreshEvents();
  (next === "map" ? $(".flow-map") : $(".board-center")).append(eventsPanel);
  setText(heading, VIEW_TITLES[next]);
  // The map keeps its full height; the telemetry tiles belong to the board.
  kpiStrip.hidden = next === "map";
  paintTitle();
  for (const [id, button] of viewButtons) button.setAttribute("aria-pressed", String(id === next));
  if (updateUrl) history.replaceState(history.state, "", location.pathname + searchForView(location.search, next) + location.hash);
  paintMap();
  paintEvents();
  paintComposerTelemetry();
}
for (const [id, button] of viewButtons) button.addEventListener("click", () => { if (id !== view) setView(id, true); });

// Single-key shortcuts (shortcuts.ts). A key is consumed only when it actually did something.
let projectIds = projects.map((room) => room.id);
// N and / wait for keyup because Chromium can insert the shortcut character into a field focused during keydown.
let pendingComposerKey: string | null = null;
let pendingFilterKey = false;
document.addEventListener("keydown", (event) => {
  const composerOpen = document.querySelector(".neon-composer[open]") !== null;
  const action = resolveShortcut(event, { composerOpen, projectIds });
  if (!action) return;
  if (action.kind === "next-gate" && !gotoNextGate()) return;
  // The filter lives in the board's project column, which the map hides.
  if (action.kind === "focus-filter" && view === "map") return;
  // Consumed before acting.
  event.preventDefault();
  if (action.kind === "composer") pendingComposerKey = event.key.toLowerCase();
  else if (action.kind === "toggle-view") setView(view === "map" ? "board" : "map", true);
  else if (action.kind === "select-project") select(action.projectId);
  else if (action.kind === "focus-filter") pendingFilterKey = true;
});
document.addEventListener("keyup", (event) => {
  if (pendingFilterKey && event.key === "/") {
    pendingFilterKey = false;
    if (document.querySelector(".neon-composer[open]") === null && view !== "map") {
      filterInput.focus({ preventScroll: true });
    }
  }
  if (pendingComposerKey === null || event.key.toLowerCase() !== pendingComposerKey) return;
  pendingComposerKey = null;
  if (document.querySelector(".neon-composer[open]") === null) composer.open(selected);
});
// Alt+Tab mid-press can leave a shortcut without a keyup here.
window.addEventListener("blur", () => {
  pendingComposerKey = null;
  pendingFilterKey = false;
});
// Live run/gate badge in the tab title, from real data only (never the preview).
function paintTitle(): void {
  const title = tabTitle(feed.connection, feed.snapshot, Date.now(), VIEW_TITLES[view]);
  if (document.title !== title) document.title = title;
}
// The hidden map is not repainted, so its beams are parked rather than left running out of sight.
function paintMap(): void {
  if (view === "map") flowMap.render(feed.connection, feed.snapshot, Date.now(), selected);
  else flowMap.stopMotion();
}

function paintComposerTelemetry(): void {
  composer.update(view === "map" && flowMap.demo ? null : feed.snapshot, feed.connection);
}

let lastView = "";
let lastDetail = "";

function paintSelection(): void {
  for (const [id, button] of navButtons) button.setAttribute("aria-pressed", String(id === selected));
  for (const row of tbody.rows) row.classList.toggle("is-selected", row.dataset.row === selected);
  // The stats block follows the selection too; select() paints the detail panel first.
  paintStats();
}

function paintView(view: BoardView): void {
  if (connectionBox.dataset.state !== view.connection) connectionBox.dataset.state = view.connection;
  main.dataset.connection = view.connection;
  setText(connectionLabel, view.connectionLabel);
  setText(syncEl, view.sync);
  noticeEl.hidden = view.notice === null;
  if (view.notice) setText(noticeEl, view.notice);
  for (const project of view.projects) {
    const button = navButtons.get(project.id)!;
    const indicator = button.querySelector<HTMLElement>(".board-indicator")!;
    if (indicator.dataset.tone !== project.tone) indicator.dataset.tone = project.tone;
    setText(button.querySelector<HTMLElement>(".board-room-state")!, project.label);
    const ide = button.querySelector<HTMLElement>(".board-ide-pill")!;
    ide.hidden = !project.ideLabel;
    setText(ide, project.ideLabel ?? "");
    // The pill may be ellipsized in a narrow column; the tooltip keeps every name.
    if (ide.title !== (project.ideLabel ?? "")) ide.title = project.ideLabel ?? "";
  }
  const key = JSON.stringify([view.activeSummary, view.handoffs, view.handoffEmpty]);
  if (key === lastView) return;
  lastView = key;
  // Rebuilding the table drops the focused node; remember which project had focus and give it back afterwards.
  const focused = document.activeElement instanceof HTMLElement && tbody.contains(document.activeElement) ? document.activeElement.dataset.room : undefined;
  setText(activeSummary, view.activeSummary);
  tbody.replaceChildren(...view.handoffs.map((item) => el("tr", { data: { row: item.id } },
    el("td", {}, el("button", { text: item.name, attrs: { type: "button", "aria-controls": "board-detail-title" }, data: { room: item.id } })),
    el("td", { text: item.route }),
    el("td", {}, el("time", { text: item.launched })),
    el("td", { class: "board-status", text: item.status, data: { state: item.tone } }))));
  if (focused) (tbody.querySelector<HTMLElement>(`button[data-room="${focused}"]`) ?? navButtons.get(focused))?.focus({ preventScroll: true });
  handoffEmpty.hidden = view.handoffs.length > 0;
  if (view.handoffEmpty) setText(handoffEmpty, view.handoffEmpty);
  paintSelection();
}

const setData = (node: HTMLElement, key: string, value: string) => { if (node.dataset[key] !== value) node.dataset[key] = value; };
/** Writes optional text and hides the node while there is none. */
function setOptional(node: HTMLElement, text: string | undefined): void {
  node.hidden = !text;
  setText(node, text ?? "");
}
function setVar(node: HTMLElement, name: string, value: string): void {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
}
const hueDot = (hue: string) => el("i", { class: "board-hue-dot", data: { hue }, attrs: { "aria-hidden": "true" } });

function paintKpis(kpis: BoardKpis, live: boolean): void {
  const part = (name: string, selector: string) => kpiTile(name).querySelector<HTMLElement>(selector)!;
  const write = (name: string, value: string, note: string) => {
    setText(part(name, "strong"), value);
    setText(part(name, ".board-kpi-note"), note);
  };
  // Without current data the live tiles show a dash: a zero would be a claim.
  write("projects", live ? `${kpis.runningProjects} / ${kpis.totalProjects}` : "—", live ? "dự án đang theo dõi" : "Chưa xác nhận");
  part("projects", ".board-lamp").hidden = !(live && kpis.runningProjects > 0);
  setText(part("lanes", "strong"), live ? String(kpis.runningLanes) : "—");
  const note = part("lanes", ".board-kpi-note");
  const signature = JSON.stringify([live, kpis.providerBreakdown]);
  if (note.dataset.signature !== signature) {
    note.dataset.signature = signature;
    note.replaceChildren(...(kpis.providerBreakdown.length
      ? kpis.providerBreakdown.map((item) => el("span", { class: "board-agent-pill" }, hueDot(item.hueKey), document.createTextNode(item.count > 1 ? `${item.short} ×${item.count}` : item.short)))
      : [document.createTextNode(live ? "Chưa thấy tác nhân chạy" : "Chưa xác nhận")]));
  }
  write("watchdog", live ? String(kpis.watchdogCount) : "—", !live ? "Chưa xác nhận" : kpis.watchdogCount ? "lượt quá 5 phút · bấm để xem" : "Chưa thấy lượt quá hạn");
  const watchdog = kpiTile("watchdog") as HTMLButtonElement;
  watchdog.disabled = kpis.overdueProjectId === null;
  setData(watchdog, "alert", String(kpis.overdueProjectId !== null));
  // The page-wide data-room click handler does the jump.
  if (kpis.overdueProjectId === null) delete watchdog.dataset.room;
  else setData(watchdog, "room", kpis.overdueProjectId);
  setText(part("completed", "strong"), String(kpis.sessionCompleted));
}

function liveCard(card: ActiveCard): HTMLElement {
  return el("article", { class: "board-live", data: { room: card.id } },
    el("div", { class: "board-live-top" },
      // The button is stretched over the whole card (office-board.css), so a click anywhere selects the project.
      el("button", { class: "board-live-open", attrs: { type: "button", "aria-controls": "board-detail-title" }, data: { room: card.id } }, el("strong", { text: card.name })),
      // Only a connected snapshot produces a card, so the lamp (and its pulse) is always a supported live claim.
      el("p", { class: "board-live-status" }, el("span", { class: "board-lamp", attrs: { "aria-hidden": "true" } }), document.createTextNode("Đang chạy")),
      el("span", { class: "board-live-timer" })),
    el("p", { class: "board-live-label" }),
    el("ul", { class: "board-lane-chips" }, ...card.lanes.map((lane) => el("li", { class: "board-lane-chip", data: { hue: lane.hueKey } },
      hueDot(lane.hueKey), el("b", { text: lane.short }), el("span", { class: "board-lane-activity" }), el("span", { class: "board-lane-timer" })))),
    el("div", { class: "board-live-rail", attrs: { "aria-hidden": "true" } }, el("span")));
}

let lastCards = "";
/** Cards are rebuilt only when projects or lanes change; timers, labels and rails are written in place. */
function paintCards(cards: ActiveCard[], empty: string | null): void {
  const key = JSON.stringify([cards.map((card) => [card.id, card.name, card.lanes.map((lane) => [lane.id, lane.short, lane.hueKey])]), cards.length ? null : empty]);
  if (key !== lastCards) {
    lastCards = key;
    const focused = document.activeElement instanceof HTMLElement && activeBox.contains(document.activeElement) ? document.activeElement.dataset.room : undefined;
    activeBox.replaceChildren(...(cards.length ? cards.map(liveCard) : [el("p", { class: "board-empty", text: empty ?? "" })]));
    if (focused) {
      const next = activeBox.querySelector<HTMLButtonElement>(`button[data-room="${focused}"]`)
        ?? roomButtonForFocus(focused) ?? activeBox.querySelector<HTMLButtonElement>(".board-live-open") ?? filterInput;
      next.focus({ preventScroll: true });
    }
  }
  const nodes = activeBox.querySelectorAll<HTMLElement>(".board-live");
  cards.forEach((card, i) => {
    const node = nodes[i];
    const part = (selector: string) => node.querySelector<HTMLElement>(selector)!;
    setData(node, "watchdog", String(card.watchdog));
    setText(part(".board-live-label"), card.label);
    setOptional(part(".board-live-timer"), card.maxElapsedMs === undefined ? undefined : formatElapsed(card.maxElapsedMs));
    setVar(part(".board-live-rail"), "--rail-pct", String(card.watchdogPct / 100));
    node.querySelectorAll<HTMLElement>(".board-lane-chip").forEach((chip, at) => {
      const lane = card.lanes[at];
      setData(chip, "watchdog", String(lane.watchdog));
      setOptional(chip.querySelector<HTMLElement>(".board-lane-activity")!, lane.activity);
      setOptional(chip.querySelector<HTMLElement>(".board-lane-timer")!, lane.elapsedText);
    });
  });
}

function paintDots(cards: ActiveCard[]): void {
  for (const [id, button] of navButtons) {
    const lanes = cards.find((card) => card.id === id)?.lanes ?? [];
    const box = button.querySelector<HTMLElement>(".board-room-dots")!;
    const signature = JSON.stringify(lanes.map((lane) => [lane.hueKey, lane.short]));
    if (box.dataset.signature === signature) continue;
    box.dataset.signature = signature;
    box.title = lanes.map((lane) => lane.short).join(" · ");
    box.replaceChildren(...lanes.map((lane) => hueDot(lane.hueKey)));
  }
}

const LANE_STATUS_TEXT: Record<LaneStatus, string> = { running: "Đang chạy", recent: "Gần đây", quiet: "Yên tĩnh", unknown: "Chưa rõ" };
const SVG_NS = "http://www.w3.org/2000/svg";
const AGENT_ICON_PATH: Record<string, string> = {
  neon: "M8 1.6 9.9 6.1 14.4 8 9.9 9.9 8 14.4 6.1 9.9 1.6 8 6.1 6.1Z",
  claude: "M8 2 13.5 8 8 14 2.5 8Zm0 3.2L5.6 8 8 10.8 10.4 8Z",
  codex: "M8 2 13 4.8v6.4L8 14l-5-2.8V4.8Zm0 0v6m5-3.2L8 8 3 4.8",
  extra: "M9 1.8 4 8.5h4l-1 5.7 5-6.7H8Z",
};

function agentGlyph(hueKey: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "board-stat-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", AGENT_ICON_PATH[hueKey] ?? AGENT_ICON_PATH.extra);
  path.setAttribute("fill", hueKey === "codex" ? "none" : "currentColor");
  if (hueKey === "codex") {
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linejoin", "round");
  }
  svg.append(path);
  return svg;
}

function statsSection(stats: ProjectStats): HTMLElement {
  // aria-live="off": the detail panel is a live region, and these timers change every second.
  return el("section", { class: "board-stats", attrs: { "aria-label": "Thống kê tác nhân & nhịp phiên", "aria-live": "off" } },
    el("h4", { text: "Lane dự án" }),
    stats.lanes.length
      ? el("ul", { class: "board-stats-lanes" }, ...stats.lanes.map((lane) => el("li", { class: "board-stat-lane", data: { hue: lane.hueKey }, attrs: { title: lane.name } },
          el("div", { class: "board-stat-head" }, agentGlyph(lane.hueKey), el("b", { text: lane.short }), hueDot(lane.hueKey)),
          el("div", { class: "board-stat-foot" }, el("span", { class: "board-stat-pill" }), el("span", { class: "board-stat-timer" })),
          el("span", { class: "board-stat-meta" }))))
      : el("p", { class: "board-brain-none", text: "Chưa có dữ liệu lane" }),
    el("div", { class: "board-spark" },
      el("div", { class: "board-spark-bars", attrs: { role: "img" } }, ...Array.from({ length: SPARK_MINUTES }, () => el("span", { class: "board-spark-bar" }))),
      el("p", { class: "board-spark-caption" })));
}

function writeStats(box: HTMLElement, stats: ProjectStats): void {
  box.querySelectorAll<HTMLElement>(".board-stat-lane").forEach((node, i) => {
    const lane = stats.lanes[i];
    const part = (selector: string) => node.querySelector<HTMLElement>(selector)!;
    const prefix = lane.short ? `claude-${lane.short.toLowerCase()}-` : "";
    const metaModel = lane.model && prefix && lane.model.toLowerCase().startsWith(prefix)
      ? "v" + lane.model.slice(prefix.length).replace(/-/g, ".")
      : lane.model;
    const meta = [metaModel, lane.activity].filter(Boolean).join(" · ");
    const fullMeta = [lane.model, lane.activity].filter(Boolean).join(" · ");
    setData(node, "status", lane.status);
    setData(node, "watchdog", String(lane.watchdog));
    setText(part(".board-stat-pill"), LANE_STATUS_TEXT[lane.status]);
    setOptional(part(".board-stat-meta"), meta);
    if (part(".board-stat-meta").title !== fullMeta) part(".board-stat-meta").title = fullMeta;
    setOptional(part(".board-stat-timer"), lane.elapsedText);
  });
  box.querySelectorAll<HTMLElement>(".board-spark-bar").forEach((bar, i) => {
    const count = stats.sparkBuckets[i];
    setVar(bar, "--bar-h", String(count / stats.sparkMax));
    setData(bar, "active", String(count > 0 && stats.live));
    setData(bar, "history", String(count > 0 && !stats.live));
  });
  const spark = box.querySelector<HTMLElement>(".board-spark")!;
  setData(spark, "empty", String(stats.sparkBuckets.every((count) => count === 0)));
  const bars = box.querySelector<HTMLElement>(".board-spark-bars")!;
  const label = `Nhịp 15 phút: ${stats.sparkBuckets.filter((count) => count > 0).length} phút có hoạt động`;
  if (bars.getAttribute("aria-label") !== label) bars.setAttribute("aria-label", label);
  setText(box.querySelector<HTMLElement>(".board-spark-caption")!, `Nhịp 15p · ${stats.sessionRuns} lượt phiên`);
}

/**
 * Runs after paintDetail(): keeps the stats section between the rows and the Shared Brain block. It is replaced only when the
 * project or its lane list changes; everything else is written into the existing nodes.
 */
function paintStats(): void {
  const room = projects.find((item) => item.id === selected)!;
  const stats = projectStats(room, feed.connection, feed.snapshot, Date.now(), session);
  const brain = detailBox.querySelector<HTMLElement>(".board-brain");
  if (!stats || !brain) return;
  const key = JSON.stringify([room.id, stats.lanes.map((lane) => [lane.id, lane.name, lane.short, lane.hueKey])]);
  let box = detailBox.querySelector<HTMLElement>(".board-stats");
  if (box?.dataset.key !== key) {
    const next = statsSection(stats);
    next.dataset.key = key;
    if (box) box.replaceWith(next); else brain.before(next);
    box = next;
  }
  writeStats(box, stats);
}

/**
 * Rebuilds the panel only when its layout changes (project, row terms, Shared Brain content). Values that move with the
 * clock or each read are written into the existing nodes, so a text selection and the scroll position survive.
 */
function paintDetail(): void {
  const room = projects.find((item) => item.id === selected)!;
  const detail = projectDetail(room, feed.connection, feed.snapshot, Date.now());
  if (!detail) {
    if (lastDetail !== "") detailBox.replaceChildren();
    lastDetail = "";
    return;
  }
  const signalText = (node: HTMLElement, text: string, tone = "neutral") => {
    node.hidden = text === "";
    if (text === "") node.removeAttribute?.("data-tone");
    else node.dataset.tone = tone;
    setText(node, text);
  };
  const syncSignals = (signalsBox: HTMLElement) => {
    const pills = signalsBox.querySelectorAll<HTMLElement>(".board-signal-pill");
    const rowMap = new Map(detail.rows);
    const handoffText = detail.handoff ? `${detail.handoff.route} · ${detail.handoff.status}` : "";
    const ideRow = rowMap.get("IDE đang mở");
    const ideText = ideRow ? `IDE · ${ideRow}` : "";
    const claudeRow = rowMap.get("Hoạt động Claude gần nhất");
    const claudeText = claudeRow && claudeRow !== "Chưa thấy" && claudeRow !== "Chưa xác nhận" ? `Claude · ${claudeRow}` : "";
    signalText(pills[0], handoffText, detail.handoff?.tone ?? "neutral");
    signalText(pills[1], ideText, "ide");
    signalText(pills[2], claudeText, "clock");
    signalsBox.hidden = !handoffText && !ideText && !claudeText;
  };
  const brain = detail.brain;
  const layoutKey = JSON.stringify([detail.id, detail.name, detail.rows.map(([term]) => term),
    brain && [brain.status, Boolean(brain.updated), brain.gates, brain.nextSteps, brain.hygiene ?? null]]);
  const stale = String(feed.connection === "stale" || feed.connection === "unavailable");
  if (detailBox.dataset.stale !== stale) detailBox.dataset.stale = stale;
  if (layoutKey !== lastDetail) {
    const sameProject = lastDetail.startsWith("[" + JSON.stringify(detail.id) + ",");
    const prevTech = sameProject ? detailBox.querySelector<HTMLDetailsElement>(".board-tech-drawer") : null;
    const prevMore = sameProject ? detailBox.querySelector<HTMLDetailsElement>(".board-brain-more") : null;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const focusAt = prevTech && active && prevTech.contains?.(active) ? "tech"
      : prevMore && active && prevMore.contains?.(active) ? "more" : null;
    const techOpen = Boolean(prevTech?.open);
    const moreOpen = Boolean(prevMore?.open);
    lastDetail = layoutKey;
    const signalsBox = el("div", { class: "board-detail-signals" },
      el("span", { class: "board-signal-pill", data: { slot: "handoff" }, attrs: { hidden: "" } }),
      el("span", { class: "board-signal-pill", data: { slot: "ide" }, attrs: { hidden: "" } }),
      el("span", { class: "board-signal-pill", data: { slot: "claude" }, attrs: { hidden: "" } }));
    syncSignals(signalsBox);
    const techDrawer = el("details", { class: "board-tech-drawer", ...(techOpen ? { attrs: { open: "" } } : {}) },
      el("summary", { class: "board-tech-summary", text: "Thông số phiên" }),
      el("dl", {}, ...detail.rows.map(([term, value]) => el("div", {}, el("dt", { text: term }), el("dd", { text: value })))));
    if (techOpen) techDrawer.open = true;
    const brainEl = brainSection(brain, moreOpen);
    detailBox.replaceChildren(
      el("div", { class: "board-detail-head" },
        el("h3", { text: detail.name }),
        el("p", { class: "board-status", text: detail.label, data: { state: detail.tone } })),
      signalsBox,
      brainEl,
      techDrawer,
    );
    if (focusAt === "tech") techDrawer.querySelector<HTMLElement>(".board-tech-summary")?.focus?.({ preventScroll: true });
    else if (focusAt === "more") brainEl.querySelector<HTMLElement>(".board-brain-more summary")?.focus?.({ preventScroll: true });
    return;
  }
  const status = detailBox.querySelector<HTMLElement>(".board-status")!;
  setText(status, detail.label);
  if (status.dataset.state !== detail.tone) status.dataset.state = detail.tone;
  const signalsBox = detailBox.querySelector<HTMLElement>(".board-detail-signals");
  if (signalsBox) syncSignals(signalsBox);
  detailBox.querySelectorAll<HTMLElement>("dd").forEach((node, i) => setText(node, detail.rows[i][1]));
  if (brain?.updated) setText(detailBox.querySelector<HTMLElement>(".board-brain-head time")!, "Cập nhật " + brain.updated);
  const badge = brain?.hygiene ? detailBox.querySelector<HTMLElement>(".board-hygiene-badge") : null;
  if (badge && badge.dataset.stale !== String(brain!.hygieneStale)) badge.dataset.stale = String(brain!.hygieneStale);
}

// Shared Brain notes for the selected project only (read-only, already sanitized by the watcher). Text only, no links.
function brainSection(brain: BrainDetail | null, moreOpen = false): HTMLElement {
  const head = el("div", { class: "board-brain-head" }, el("h4", { text: "Shared Brain" }));
  const section = el("section", { class: "board-brain", attrs: { "aria-label": "Shared Brain" } }, head);
  if (brain?.updated) head.append(el("time", { text: "Cập nhật " + brain.updated }));
  const hygiene = brain?.hygiene;
  if (hygiene) {
    const meta = [];
    if (hygiene.handoffLines !== null) meta.push(`${hygiene.handoffLines}/60 dòng`);
    if (hygiene.dirtyCount) meta.push(`+${hygiene.dirtyCount} chưa commit`);
    if (hygiene.aheadCount) meta.push(`ahead ${hygiene.aheadCount}`);
    section.append(el("div", { class: "board-hygiene", attrs: { "aria-label": "Brain Hygiene", role: "group" } },
      el("span", { class: "board-hygiene-badge", text: hygiene.label, data: { status: hygiene.status, stale: String(brain.hygieneStale) } }),
      ...(meta.length ? [el("span", { class: "board-hygiene-meta", text: meta.join(" · ") })] : [])));
  }
  if (!brain?.status) {
    if (!hygiene) section.append(el("p", { class: "board-brain-none", text: "Chưa có dữ liệu Shared Brain" }));
    return section;
  }
  // null: no recognized handoff, so the list is unknown rather than empty.
  const list = (tag: "ul" | "ol", items: string[] | null, empty: string) =>
    items?.length ? el(tag, {}, ...items.map((item) => el("li", { text: item }))) : el("p", { class: "board-brain-none", text: items ? empty : "Chưa có dữ liệu" });
  const hasGates = (brain.gates?.length ?? 0) > 0;
  const gateEmpty = brain.gates !== null && !hasGates;
  const hasLongDetail = brain.status.length > 55 || (brain.nextSteps?.length ?? 0) > 0;
  section.append(
    el("p", { class: "board-brain-status", text: brain.status, ...(hasLongDetail ? { data: { clamped: "true" } } : {}) }),
    el("div", { class: "board-brain-gates", data: { pending: String(hasGates), empty: String(gateEmpty) } },
      el("h4", { text: hasGates ? "Cổng đang chờ" : "Cổng chờ" }),
      list("ul", brain.gates, "Không có")),
    el("div", { class: "board-brain-next" }, el("h4", { text: "Bước tiếp theo" }), list("ol", brain.nextSteps, "Chưa ghi")));
  if (hasLongDetail) {
    const more = el("details", { class: "board-brain-more", ...(moreOpen ? { attrs: { open: "" } } : {}) },
      el("summary", { text: "Chi tiết handoff" }),
      el("div", { class: "board-brain-full" },
        el("p", { class: "board-brain-full-status", text: brain.status }),
        ...(brain.nextSteps?.length ? [el("ol", {}, ...brain.nextSteps.map((step) => el("li", { text: step })))] : [])));
    if (moreOpen) more.open = true;
    section.append(more);
  }
  return section;
}

/** Everything whose wording moves with the clock; it repaints from the last snapshot and reads nothing. */
function paintTimed(): void {
  const now = Date.now();
  const board = boardView(feed.connection, feed.snapshot, now, projects);
  const telemetry = boardTelemetry(feed.connection, feed.snapshot, now, projects, session);
  paintView(board);
  paintKpis(telemetry.kpis, feed.connection === "connected" && feed.snapshot !== null);
  paintCards(telemetry.activeCards, board.activeEmpty);
  paintDots(telemetry.activeCards);
  paintDetail();
  paintStats();
  paintMap();
  paintEvents();
  paintTitle();
}

function render(): void {
  syncProjects();
  events.observe(feed.connection, feed.snapshot);
  session.observe(events.events());
  paintTimed();
  paintGates();
  paintComposerTelemetry();
}

const feed = createWatchFeed(render, { reconnectGraceMs: RECONNECT_GRACE_MS });
setView(view, false);
render();
select(selected);
feed.start();
createLocalClock(paintTimed, () => feed.connection === "connected" || (view === "map" && flowMap.demo)).start();
