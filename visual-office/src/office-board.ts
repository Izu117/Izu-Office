import "./office-board.css";
import "./flow-map.css";
import { createWatchFeed } from "./watch-feed.ts";
import { boardRooms, boardView, projectDetail, type BoardView, type BrainDetail } from "./board-model.ts";
import { createFlowMap } from "./flow-map.ts";
import { mountLegacyNotice } from "./legacy-notice.ts";
import { routeFor, searchForView, type OfficeView } from "./route.ts";

// The office page (/, /?scene=board and the retired 2d/v1/v2/studio aliases): read-only, laid out as
// projects | active projects and latest handoffs | selected project, or (/?view=map) as the signal flow map beside the same
// selected-project panel. No dispatch, no chat, no writes.
const VIEW_TITLES: Record<OfficeView, string> = { board: "Bảng giao việc", map: "Sơ đồ luồng" };
document.body.className = "office-board";
document.body.innerHTML = `
  <header class="board-top">
    <span class="board-brand"><span class="board-mark" aria-hidden="true"></span>Izu Office</span>
    <nav class="board-views" aria-label="Chế độ xem">
      <button type="button" data-view="board" aria-pressed="true">Bảng giao việc</button>
      <button type="button" data-view="map" aria-pressed="false">Sơ đồ luồng</button>
    </nav>
    <aside>
      <span class="board-connection" data-state="connecting" role="status"><i aria-hidden="true"></i><span>Đang kết nối</span></span>
    </aside>
  </header>
  <main data-connection="connecting">
    <div class="board-heading">
      <h1>Bảng giao việc</h1>
      <p class="board-sync">Chưa nhận dữ liệu.</p>
    </div>
    <p class="board-notice" role="status" hidden></p>
    <div class="board-layout" data-view="board">
      <section class="flow-map" aria-labelledby="flow-map-title">
        <h2 id="flow-map-title">Luồng tín hiệu</h2>
      </section>
      <nav aria-labelledby="board-projects-title">
        <h2 id="board-projects-title">Dự án</h2>
        <div class="board-rooms"></div>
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
        <div class="board-detail-body" aria-live="polite"></div>
      </section>
    </div>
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
const projects = boardRooms();
let selected = projects.find((room) => room.id === "hoc")?.id ?? projects[0].id;
const navButtons = new Map<string, HTMLButtonElement>();

for (const room of projects) {
  const indicator = el("span", { class: "board-indicator", attrs: { "aria-hidden": "true" }, data: { tone: "unknown" } });
  const label = el("span", { class: "board-room-state" });
  const button = el("button", { attrs: { type: "button", "aria-controls": "board-detail-title" }, data: { room: room.id } }, indicator, el("span", { class: "board-room-name", text: room.name }), label);
  roomsBox.append(button);
  navButtons.set(room.id, button);
}

function select(id: string): void {
  selected = id;
  paintSelection();
  paintDetail();
  paintMap();
}
// Built once, outside render(): a poll never recreates it after it is dismissed.
mountLegacyNotice(main, routeFor(location.search).legacy, () => (view === "map" ? viewButtons.get("map") : navButtons.get(selected)));
document.addEventListener("click", (event) => {
  const target = (event.target as Element).closest<HTMLElement>("button[data-room]");
  if (target?.dataset.room) select(target.dataset.room);
});

// One page, two layouts. Switching keeps the selection and the poller, and only rewrites the `view` query parameter.
const flowMap = createFlowMap(select);
$(".flow-map").append(flowMap.root);
let view: OfficeView = routeFor(location.search).view;
function setView(next: OfficeView, updateUrl: boolean): void {
  view = next;
  layout.dataset.view = next;
  setText(heading, VIEW_TITLES[next]);
  document.title = "Izu Office · " + VIEW_TITLES[next];
  for (const [id, button] of viewButtons) button.setAttribute("aria-pressed", String(id === next));
  if (updateUrl) history.replaceState(history.state, "", location.pathname + searchForView(location.search, next) + location.hash);
  paintMap();
}
for (const [id, button] of viewButtons) button.addEventListener("click", () => { if (id !== view) setView(id, true); });
function paintMap(): void {
  if (view === "map") flowMap.render(feed.connection, feed.snapshot, Date.now(), selected);
}

let lastView = "";
let lastDetail = "";

function paintSelection(): void {
  for (const [id, button] of navButtons) button.setAttribute("aria-pressed", String(id === selected));
  for (const row of tbody.rows) row.classList.toggle("is-selected", row.dataset.row === selected);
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
  }
  const key = JSON.stringify([view.active, view.activeSummary, view.activeEmpty, view.handoffs, view.handoffEmpty]);
  if (key === lastView) return;
  lastView = key;
  // Rebuilding the table drops the focused node; remember which project had focus and give it back afterwards.
  const focused = document.activeElement instanceof HTMLElement && tbody.contains(document.activeElement) ? document.activeElement.dataset.room : undefined;
  setText(activeSummary, view.activeSummary);
  activeBox.replaceChildren(...(view.active.length
    // Only a connected snapshot reaches this list, so the lamp (and its pulse) is always a supported live claim.
    ? view.active.map((item) => el("article", { class: "board-live", data: { room: item.id } },
        el("p", { class: "board-live-status" }, el("span", { class: "board-lamp", attrs: { "aria-hidden": "true" } }), document.createTextNode("Đang chạy")),
        el("strong", { text: item.name }),
        el("p", { text: item.label })))
    : [el("p", { class: "board-empty", text: view.activeEmpty ?? "" })]));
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

function paintDetail(): void {
  const room = projects.find((item) => item.id === selected)!;
  const detail = projectDetail(room, feed.connection, feed.snapshot, Date.now());
  const key = JSON.stringify([detail, feed.connection]);
  if (key === lastDetail) return;
  lastDetail = key;
  if (!detail) { detailBox.replaceChildren(); return; }
  detailBox.dataset.stale = String(feed.connection === "stale" || feed.connection === "unavailable");
  detailBox.replaceChildren(
    el("h3", { text: detail.name }),
    el("p", { class: "board-status", text: detail.label, data: { state: detail.tone } }),
    el("dl", {}, ...detail.rows.map(([term, value]) => el("div", {}, el("dt", { text: term }), el("dd", { text: value })))),
    brainSection(detail.brain),
  );
}

// Shared Brain notes for the selected project only (read-only, already sanitized by the watcher). Text only, no links.
function brainSection(brain: BrainDetail | null): HTMLElement {
  const head = el("div", { class: "board-brain-head" }, el("h4", { text: "Trạng thái Shared Brain" }));
  if (!brain) return el("section", { class: "board-brain", attrs: { "aria-label": "Shared Brain" } }, head, el("p", { class: "board-brain-none", text: "Chưa có dữ liệu Shared Brain" }));
  if (brain.updated) head.append(el("time", { text: "Cập nhật " + brain.updated }));
  // null: no recognized handoff, so the list is unknown rather than empty.
  const list = (tag: "ul" | "ol", items: string[] | null, empty: string) =>
    items?.length ? el(tag, {}, ...items.map((item) => el("li", { text: item }))) : el("p", { class: "board-brain-none", text: items ? empty : "Chưa có dữ liệu" });
  return el("section", { class: "board-brain", attrs: { "aria-label": "Shared Brain" } },
    head,
    el("p", { class: "board-brain-status", text: brain.status }),
    el("div", { class: "board-brain-gates", data: { pending: String((brain.gates?.length ?? 0) > 0) } }, el("h4", { text: "Cổng đang chờ" }), list("ul", brain.gates, "Không có")),
    el("div", { class: "board-brain-next" }, el("h4", { text: "Bước tiếp theo" }), list("ol", brain.nextSteps, "Chưa ghi")));
}

function render(): void {
  paintView(boardView(feed.connection, feed.snapshot, Date.now()));
  paintDetail();
  paintMap();
}

const feed = createWatchFeed(render);
setView(view, false);
render();
select(selected);
feed.start();
