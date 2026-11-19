import "./office-studio.css";
import sceneUrl from "./studio/scene.webp";
import poseUrl from "./studio/desk-working.png";
import { rooms } from "./office-rooms.ts";
import { createWatchFeed } from "./watch-feed.ts";
import { connectionText, deskFacts, handoffLine, roomState, runningRoomIds, showsWorkingPose, stateLine } from "./studio-live.ts";
import { POSE_BOX, STAGE_HEIGHT, STAGE_WIDTH, badgeAnchors, entrances, zoneBox } from "./studio-layout.ts";

// Opt-in live view (/?scene=studio): the approved print-studio artwork driven by the daily viewer's snapshot logic.
document.title = "Izu Office · Văn phòng in ấn";
document.body.className = "office-studio";
document.body.innerHTML = `
  <div id="studio-stage">
    <header class="studio-top">
      <a class="studio-brand" href="./">Izu Office</a>
      <div class="studio-connection" data-state="connecting" role="status"><i></i><span>Đang kết nối</span></div>
    </header>
    <div class="studio-scene">
      <img class="studio-bg" src="${sceneUrl}" alt="Văn phòng in ấn: LoRA, Hốc List, Auto và xưởng thử nghiệm" draggable="false">
      <img class="studio-pose" src="${poseUrl}" alt="" hidden draggable="false">
      <div class="studio-zones"></div>
      <div class="studio-badges"></div>
      <div class="studio-labels" role="group" aria-label="Chọn phòng"></div>
    </div>
    <footer class="studio-strip">
      <span class="studio-dot" data-state="unknown" aria-hidden="true"></span>
      <div class="studio-main">
        <div class="studio-selected" role="status" aria-live="polite"><strong></strong><span class="studio-sep"> · </span><span class="studio-state"></span></div>
        <div class="studio-handoff" hidden></div>
      </div>
      <dl class="studio-facts">
        <div><dt>Hoạt động Claude gần nhất</dt><dd data-fact="claude">—</dd></div>
        <div><dt>Agent con đang chạy</dt><dd data-fact="workers">—</dd></div>
        <div><dt>Giao việc đang chạy</dt><dd data-fact="delegations">—</dd></div>
        <div><dt>Dữ liệu</dt><dd data-fact="sync">—</dd></div>
      </dl>
    </footer>
  </div>`;

const stage = document.querySelector<HTMLElement>("#studio-stage")!;
const connectionBox = document.querySelector<HTMLElement>(".studio-connection")!;
const connectionLabel = connectionBox.querySelector("span")!;
const pose = document.querySelector<HTMLImageElement>(".studio-pose")!;
const dot = document.querySelector<HTMLElement>(".studio-dot")!;
const nameEl = document.querySelector<HTMLElement>(".studio-selected strong")!;
const stateEl = document.querySelector<HTMLElement>(".studio-state")!;
const handoffEl = document.querySelector<HTMLElement>(".studio-handoff")!;
const facts = document.querySelector<HTMLElement>(".studio-facts")!;
const factEls = Object.fromEntries(["claude", "workers", "delegations", "sync"].map((key) => [key, facts.querySelector<HTMLElement>(`[data-fact="${key}"]`)!]));
const labelsBox = document.querySelector<HTMLElement>(".studio-labels")!;
const badgesBox = document.querySelector<HTMLElement>(".studio-badges")!;
const zonesBox = document.querySelector<HTMLElement>(".studio-zones")!;

let selected = rooms[1].id;
const buttons = new Map<string, HTMLButtonElement>();
const badges = new Map<string, HTMLElement>();

Object.assign(pose.style, { left: POSE_BOX.x + "px", top: POSE_BOX.y + "px", width: POSE_BOX.w + "px", height: POSE_BOX.h + "px" });
for (const room of rooms) {
  const box = zoneBox(room.id);
  const zone = document.createElement("div");
  zone.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
  zone.addEventListener("click", () => select(room.id));
  zonesBox.append(zone);

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = room.name;
  button.dataset.room = room.id;
  button.style.left = entrances[room.id].x + "px";
  button.style.top = entrances[room.id].y + "px";
  button.addEventListener("click", () => select(room.id));
  labelsBox.append(button);
  buttons.set(room.id, button);

  const anchor = badgeAnchors[room.id];
  if (room.watchKey && anchor) {
    const badge = document.createElement("div");
    badge.className = "studio-badge";
    badge.dataset.room = room.id;
    badge.hidden = true;
    badge.innerHTML = `<i aria-hidden="true"></i>Đang chạy`;
    badge.style.left = anchor.x + "px";
    badge.style.top = anchor.y + "px";
    badgesBox.append(badge);
    badges.set(room.id, badge);
  }
}

function select(id: string): void {
  selected = id;
  render();
}
window.addEventListener("keydown", (event) => {
  const index = Number(event.key) - 1;
  if (event.ctrlKey || event.altKey || event.metaKey || !(index >= 0 && index < rooms.length)) return;
  select(rooms[index].id);
});

const setText = (element: HTMLElement, text: string) => { if (element.textContent !== text) element.textContent = text; };

function render(): void {
  const { connection, snapshot } = feed;
  if (connectionBox.dataset.state !== connection) connectionBox.dataset.state = connection;
  setText(connectionLabel, connectionText[connection]);
  const running = new Set(runningRoomIds(connection, snapshot));
  for (const [id, badge] of badges) badge.hidden = !running.has(id);
  pose.hidden = !showsWorkingPose(connection, snapshot);
  for (const room of rooms) buttons.get(room.id)!.setAttribute("aria-pressed", String(room.id === selected));

  const room = rooms.find((item) => item.id === selected)!;
  setText(nameEl, room.name);
  setText(stateEl, stateLine(room, connection, snapshot));
  const state = roomState(room, connection, snapshot);
  dot.dataset.state = state === "running" ? "running" : state === "unknown" ? "stale" : "quiet";
  const handoff = handoffLine(room, connection, snapshot, Date.now());
  handoffEl.hidden = !handoff;
  if (handoff) setText(handoffEl, handoff);
  const details = deskFacts(room, snapshot, Date.now());
  facts.hidden = !details;
  facts.dataset.stale = String(connection === "stale" || connection === "unavailable");
  if (details) for (const key of Object.keys(factEls) as (keyof typeof details)[]) setText(factEls[key], details[key]);
}

function fit(): void {
  const scale = Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT);
  stage.style.transform = `scale(${scale})`;
  stage.style.left = (window.innerWidth - STAGE_WIDTH * scale) / 2 + "px";
  stage.style.top = (window.innerHeight - STAGE_HEIGHT * scale) / 2 + "px";
}
window.addEventListener("resize", fit);

const feed = createWatchFeed(render);
fit();
render();
feed.start();
