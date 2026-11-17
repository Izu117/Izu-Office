import { Container, Graphics, Text } from "pixi.js";
import type { WalkerSprite } from "./WalkerSprite";
import type { ActivityRoom, SceneActivity, XY } from "../../../scene-v2";
import { assignSlots, CHIP, stableOrder, VisitQueue, type SceneWorker, type VisitRequest } from "../../../activity-scene";
import type { WorkerStatus } from "../../../presence";

// Spec 006a scene beats: one shared OWNER visitor hands work to a room's Claude; Claude's subagents stand at
// fixed slots with a status chip and walk to Claude only for a verified, successful report-back.
// All motion is ticked by BackdropScene (paused while the tab is hidden); render objects are pooled.

const WALK_SPEED = 70;
const VISITOR_SPEED = 85;
const FADE_MS = 350;
const CARD_MS = 750;
const BUBBLE_MS = 2400;
const HOLD_MS = 700;
const REDUCED_HOLD_MS = 1800;
const FAILED_LINGER_MS = 2600;
const REPORT_STAY_MS = 1100; // the reporting worker stays beside Claude briefly before leaving
const HEAD = 120; // tag offset above the feet (walk cells are ~111 px tall at 0.5 scale)
const OWNER_GOLD = 0xc8961e;

export interface ClaudeHandle { walker: WalkerSprite; x: number; y: number; absent?: boolean }
export interface DirectorDeps {
  activity: SceneActivity;
  actorsLayer: Container;
  labelsLayer: Container;
  makeWalker(character: string): WalkerSprite;
  claude(room: string): ClaudeHandle | undefined;
}

/** Preferred look for a child id (FNV-1a), stable across reloads. */
const lookIndex = (id: string, count: number) => {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) { hash ^= id.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
  return hash % count;
};

const textStyle = { fontFamily: "Arial, sans-serif", fontSize: 13, fill: 0xffffff, align: "center" as const };

/** A walker on the floor (depth-sorted in the actors layer) plus a tag that follows it in the labels layer. */
class Figure {
  readonly body = new Container();
  readonly ring = new Graphics();
  readonly tag = new Container();
  private readonly tagBg = new Graphics();
  private readonly tagText = new Text({ text: "", style: textStyle });
  private tagKey = "";
  x = 0;
  y = 0;
  /** Extra lift for the tag so neighbouring workers' chips do not overlap. */
  lift = 0;
  path: XY[] = [];
  index = 0;
  elapsed = 0;
  speed = WALK_SPEED;
  onArrive?: () => void;

  constructor(readonly character: string, readonly walker: WalkerSprite, actors: Container, labels: Container) {
    this.tagText.anchor.set(0.5);
    this.tag.addChild(this.tagBg, this.tagText);
    this.body.addChild(this.ring, walker);
    for (const node of [this.body, this.tag, walker]) node.eventMode = "none";
    actors.addChild(this.body);
    labels.addChild(this.tag);
    this.show(false);
  }

  show(visible: boolean): void {
    this.body.visible = visible;
    this.tag.visible = visible && this.tagKey !== "";
  }

  alpha(value: number): void {
    this.body.alpha = value;
    this.tag.alpha = value;
  }

  place(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.body.position.set(x, y);
    this.body.zIndex = y;
    this.tag.position.set(x, y - HEAD - this.lift);
  }

  chip(text: string, fill: number): void {
    const key = text + "|" + fill;
    if (key === this.tagKey) return;
    this.tagKey = key;
    this.tagText.text = text;
    const width = this.tagText.width + 14, height = this.tagText.height + 6;
    this.tagBg.clear().roundRect(-width / 2, -height / 2, width, height, 6).fill(fill).stroke({ color: 0xffffff, width: 1.5, alpha: 0.85 });
    this.tag.visible = this.body.visible;
  }

  ringStyle(color: number | null): void {
    this.ring.clear();
    if (color !== null) this.ring.ellipse(0, -2, 24, 9).stroke({ color, width: 3 });
    this.ring.visible = color !== null;
  }

  faceTo(x: number, y: number): void {
    const dx = x - this.x, dy = y - this.y;
    if (Math.hypot(dx, dy) > 1) this.walker.face(dx, dy);
    this.walker.hold();
  }

  go(path: XY[], speed: number, onArrive: () => void): void {
    this.path = path;
    this.index = 1;
    this.speed = speed;
    this.elapsed = this.walker.standMs(); // the stride starts on the standing cell
    this.onArrive = onArrive;
    this.place(path[0][0], path[0][1]);
  }

  get moving(): boolean { return this.index > 0 && this.index < this.path.length; }

  /** Advance along the polyline; snaps to the end when `snap` (reduced motion). */
  advance(ms: number, snap: boolean): void {
    if (!this.moving) return;
    if (snap) {
      const [x, y] = this.path[this.path.length - 1];
      this.place(x, y);
      this.index = this.path.length;
    } else {
      let budget = this.speed * ms / 1000;
      this.elapsed += ms;
      let x = this.x, y = this.y;
      while (this.index < this.path.length) {
        const [nx, ny] = this.path[this.index];
        const dx = nx - x, dy = ny - y;
        const distance = Math.hypot(dx, dy);
        if (distance > 0.5) this.walker.face(dx, dy);
        if (distance > budget) { x += dx * budget / distance; y += dy * budget / distance; break; }
        x = nx; y = ny; budget -= distance;
        this.index++;
      }
      this.place(x, y);
      this.walker.step(this.elapsed);
    }
    if (this.index >= this.path.length) {
      this.walker.hold();
      const done = this.onArrive;
      this.onArrive = undefined;
      this.path = [];
      this.index = 0;
      done?.();
    }
  }
}

type Phase = "in" | "walk" | "give" | "hold" | "back" | "out";
interface Visit { room: string; phase: Phase; ms: number; path: XY[] }
interface Worker {
  fig: Figure; room: string; slot: number; status: WorkerStatus;
  mode: "idle" | "reporting" | "leaving"; ms: number; fadeIn: number; linger: number; stay: number;
}
interface Card { node: Container; from: XY; to: XY; ms: number; done: () => void }
interface Bubble { node: Container; bg: Graphics; text: Text; ms: number; baseY: number }

export class ActivityDirector {
  private readonly queue = new VisitQueue();
  private readonly pool = new Map<string, Figure[]>();
  private readonly workers = new Map<string, Worker>();
  private readonly slotsByRoom = new Map<string, Map<string, number>>();
  private readonly overflow = new Map<string, { node: Container; bg: Graphics; text: Text }>();
  private readonly bubbles = new Map<string, Bubble>();
  private readonly cards: Card[] = [];
  /** Per room: the worker currently reporting to Claude, and the ones waiting their turn. */
  private readonly reporter = new Map<string, string>();
  private readonly reportQueue = new Map<string, string[]>();
  private readonly cardPool: Container[] = [];
  private lastList: readonly SceneWorker[] = [];
  private resync = false;
  private visitor?: Figure;
  private visit?: Visit;
  private reduced = false;
  private clock = 0;
  /** Counters for the browser check (no content). */
  readonly stats = { visits: 0, reports: 0 };

  constructor(private readonly deps: DirectorDeps) {}

  setReduced(reduced: boolean): void { this.reduced = reduced; }

  /** A fresh human prompt: queue one visit of the shared visitor for that project, session and prompt. */
  queueVisit(request: VisitRequest): void {
    if (!this.deps.activity.rooms[request.room]) { this.bubble(request.room, "Nhận việc mới", 0x243e70); return; }
    if (!this.queue.push(request)) return; // the same prompt again, or the queue is full
    if (!this.visit) this.startNextVisit();
  }

  /** A verified delivery of child `key`. Only a completed child walks over and shows green. */
  reportBack(key: string, room: string, status: WorkerStatus): void {
    const worker = this.workers.get(key);
    const spec = this.deps.activity.rooms[room];
    if (status !== "completed") {
      const chip = CHIP[status];
      this.bubble(room, "Báo cáo: " + chip.text, chip.fill);
      if (worker && worker.mode === "idle") { worker.status = status; this.styleWorker(worker); worker.linger = FAILED_LINGER_MS; }
      return;
    }
    this.stats.reports++;
    if (!worker || !spec || worker.mode !== "idle") { this.bubble(room, "Báo cáo xong", 0x1f7a4f); return; }
    // The worker holds its slot from now on; reports to the same Claude go one at a time.
    worker.mode = "reporting";
    worker.fig.ringStyle(null);
    if (this.reporter.has(room)) {
      worker.fig.chip(CHIP.queued.text, CHIP.queued.fill); // neutral until its turn starts
      const waiting = this.reportQueue.get(room) ?? [];
      waiting.push(key);
      this.reportQueue.set(room, waiting);
      return;
    }
    this.startReport(key, room);
  }

  private startReport(key: string, room: string): void {
    const worker = this.workers.get(key);
    const spec = this.deps.activity.rooms[room];
    if (!worker || !spec) { this.nextReport(room); return; }
    this.reporter.set(room, key);
    worker.fig.chip(CHIP.reporting.text, CHIP.reporting.fill); // green only when its own turn starts
    const claude = this.deps.claude(room);
    const finish = () => {
      worker.fig.faceTo(claude?.x ?? worker.fig.x, claude?.y ?? worker.fig.y);
      this.turnClaude(room, worker.fig.x, worker.fig.y);
      const after = () => { this.bubble(room, "Báo cáo xong", 0x1f7a4f); worker.stay = this.reduced ? REDUCED_HOLD_MS : REPORT_STAY_MS; };
      if (this.reduced || !claude) after();
      else this.card(worker.fig, claude, 0x1f7a4f, after);
    };
    if (this.reduced) { finish(); return; }
    const slot = spec.slots[worker.slot];
    worker.fig.go([slot, ...(spec.reportVia ?? []), spec.report], WALK_SPEED, finish);
  }

  /** Persistent status from the snapshot: who stands where, with which chip, and the +N per room. */
  setWorkers(list: readonly SceneWorker[]): void {
    this.lastList = list;
    const rooms = Object.keys(this.deps.activity.rooms);
    for (const room of rooms) {
      const spec = this.deps.activity.rooms[room];
      const matching = list.filter((row) => row.room === room);
      // Priority (active first) only decides who is shown when there is overflow.
      const rows = matching.length <= spec.slots.length ? stableOrder(matching) : matching;
      const held = new Set([...this.workers].filter(([, w]) => w.room === room && (w.mode !== "idle" || w.linger > 0)).map(([key]) => key));
      const previous = this.slotsByRoom.get(room) ?? new Map<string, number>();
      const { slots, overflow } = assignSlots(previous, rows.map((row) => row.key), held, spec.slots.length);
      this.slotsByRoom.set(room, slots);
      // Workers that left the snapshot or lost their slot to a higher-priority newcomer: clear them first.
      for (const [key, worker] of this.workers) {
        if (worker.room === room && worker.mode === "idle" && worker.linger <= 0 && !slots.has(key)) this.leave(key, worker);
      }
      for (const row of rows) {
        const slot = slots.get(row.key);
        if (slot === undefined) continue;
        let worker = this.workers.get(row.key);
        if (!worker) {
          // A replacement appears only after the outgoing figure in that slot is gone (see release → resync).
          const taken = [...this.workers.values()].some((other) => other.room === room && other.slot === slot);
          if (taken) continue;
          worker = this.spawnWorker(row.key, room, spec, slot, row.status);
        }
        if (worker.mode === "idle" && worker.linger <= 0 && worker.status !== row.status) {
          worker.status = row.status;
          this.styleWorker(worker);
        }
      }
      this.setOverflow(room, spec, overflow);
    }
  }

  tick(ms: number): void {
    this.clock += ms;
    this.tickVisit(ms);
    for (const [key, worker] of this.workers) {
      const fig = worker.fig;
      fig.advance(ms, this.reduced);
      if (worker.fadeIn < FADE_MS) { worker.fadeIn = this.reduced ? FADE_MS : worker.fadeIn + ms; fig.alpha(Math.min(1, worker.fadeIn / FADE_MS)); }
      if (worker.mode === "idle" && worker.linger > 0) {
        worker.linger -= ms;
        if (worker.linger <= 0) this.leave(key, worker);
      }
      if (worker.mode === "reporting" && worker.stay > 0) {
        worker.stay -= ms;
        if (worker.stay <= 0) this.leave(key, worker); // the next reporter starts once this one is gone (release)
      }
      if (worker.mode === "leaving") {
        worker.ms += ms;
        fig.alpha(this.reduced ? 0 : Math.max(0, 1 - worker.ms / (FADE_MS + 100)));
        if (this.reduced || worker.ms >= FADE_MS + 100) this.release(key, worker);
      } else if (worker.status === "running" && worker.mode === "idle") {
        // "Working": a slow pulse of the floor ring; the body itself never bounces.
        fig.ring.alpha = this.reduced ? 0.8 : 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(this.clock / 260));
      }
    }
    if (this.resync) { this.resync = false; this.setWorkers(this.lastList); }
    for (let i = this.cards.length - 1; i >= 0; i--) {
      const card = this.cards[i];
      card.ms += ms;
      const t = Math.min(1, card.ms / CARD_MS);
      const x = card.from[0] + (card.to[0] - card.from[0]) * t;
      const y = card.from[1] + (card.to[1] - card.from[1]) * t - 28 * Math.sin(Math.PI * t);
      card.node.position.set(x, y);
      if (t >= 1) {
        card.node.visible = false;
        this.cardPool.push(card.node);
        this.cards.splice(i, 1);
        card.done();
      }
    }
    for (const [room, bubble] of this.bubbles) {
      bubble.ms += ms;
      if (bubble.ms >= BUBBLE_MS) {
        bubble.node.visible = false;
        this.bubbles.delete(room);
        this.bubbleNodes.push(bubble);
        if (!(this.visit?.room === room && (this.visit.phase === "give" || this.visit.phase === "hold"))) {
          const claude = this.deps.claude(room);
          if (claude && !claude.absent) claude.walker.stand();
        }
        continue;
      }
      bubble.node.alpha = Math.min(1, (BUBBLE_MS - bubble.ms) / 500);
      bubble.node.y = this.reduced ? bubble.baseY : bubble.baseY - 10 * (bubble.ms / BUBBLE_MS);
    }
  }

  // --- visitor -------------------------------------------------------------------------------------------

  private startNextVisit(): void {
    const request = this.queue.next();
    if (!request) { this.visit = undefined; return; }
    const room = request.room;
    const spec = this.deps.activity.rooms[room];
    const fig = this.visitorFigure();
    const entry = this.deps.activity.entry;
    this.stats.visits++;
    this.visit = { room, phase: "in", ms: 0, path: [entry, ...spec.route, spec.approach] };
    fig.show(true);
    if (this.reduced) {
      fig.place(spec.approach[0], spec.approach[1]);
      fig.alpha(1);
      this.arriveForHandoff();
      return;
    }
    fig.place(entry[0], entry[1]);
    fig.walker.stand();
    fig.alpha(0);
  }

  private visitorFigure(): Figure {
    if (!this.visitor) {
      this.visitor = this.acquire(this.deps.activity.visitor);
      this.visitor.lift = 0;
      this.visitor.ringStyle(OWNER_GOLD);
      this.visitor.chip("OWNER", OWNER_GOLD);
    }
    return this.visitor;
  }

  private arriveForHandoff(): void {
    const visit = this.visit!, fig = this.visitor!;
    const claude = this.deps.claude(visit.room);
    if (claude) fig.faceTo(claude.x, claude.y);
    this.turnClaude(visit.room, fig.x, fig.y);
    visit.phase = "give";
    visit.ms = 0;
    const handed = () => {
      this.bubble(visit.room, "Nhận việc mới", 0x243e70);
      visit.phase = "hold";
      visit.ms = 0;
    };
    if (this.reduced || !claude) handed();
    else this.card(fig, claude, 0x2f5fb8, handed);
  }

  private tickVisit(ms: number): void {
    const visit = this.visit, fig = this.visitor;
    if (!visit || !fig) return;
    visit.ms += ms;
    switch (visit.phase) {
      case "in":
        fig.alpha(Math.min(1, visit.ms / FADE_MS));
        if (visit.ms >= FADE_MS || this.reduced) {
          visit.phase = "walk";
          fig.go(visit.path, VISITOR_SPEED, () => this.arriveForHandoff());
        }
        break;
      case "walk":
      case "back":
        fig.advance(ms, this.reduced);
        break;
      case "hold":
        if (visit.ms >= (this.reduced ? REDUCED_HOLD_MS : HOLD_MS)) {
          if (this.reduced) { this.endVisit(); break; }
          visit.phase = "back";
          fig.go([...visit.path].reverse(), VISITOR_SPEED, () => { visit.phase = "out"; visit.ms = 0; });
        }
        break;
      case "out":
        fig.alpha(Math.max(0, 1 - visit.ms / FADE_MS));
        if (visit.ms >= FADE_MS) this.endVisit();
        break;
      default:
        break;
    }
  }

  private endVisit(): void {
    const room = this.visit?.room;
    this.visitor?.show(false);
    this.visit = undefined;
    if (room && !this.bubbles.has(room)) {
      const claude = this.deps.claude(room);
      if (claude && !claude.absent) claude.walker.stand();
    }
    this.startNextVisit();
  }

  // --- workers -------------------------------------------------------------------------------------------

  private spawnWorker(key: string, room: string, spec: ActivityRoom, slot: number, status: WorkerStatus): Worker {
    const characters = this.deps.activity.workers;
    // The look follows the child id (stable across reloads) unless a roommate already wears it.
    const used = new Set([...this.workers.values()].filter((w) => w.room === room && w.mode !== "leaving").map((w) => w.fig.character));
    const preferred = characters[lookIndex(key.split("|")[2] ?? key, characters.length)];
    const fig = this.acquire(!used.has(preferred) ? preferred : characters.find((id) => !used.has(id)) ?? preferred);
    fig.lift = 0;
    fig.place(spec.slots[slot][0], spec.slots[slot][1]);
    fig.walker.stand();
    const claude = this.deps.claude(room);
    if (claude) fig.faceTo(claude.x, claude.y);
    fig.show(true);
    fig.alpha(this.reduced ? 1 : 0);
    const worker: Worker = { fig, room, slot, status, mode: "idle", ms: 0, fadeIn: this.reduced ? FADE_MS : 0, linger: 0, stay: 0 };
    this.workers.set(key, worker);
    this.styleWorker(worker);
    return worker;
  }

  private nextReport(room: string): void {
    this.reporter.delete(room);
    const next = this.reportQueue.get(room)?.shift();
    if (next) this.startReport(next, room);
  }

  private styleWorker(worker: Worker): void {
    const chip = CHIP[worker.status];
    worker.fig.chip(chip.text, chip.fill);
    worker.fig.ringStyle(worker.status === "running" ? 0x5aa0ff : null);
  }

  private leave(_key: string, worker: Worker): void {
    if (worker.mode === "leaving") return;
    worker.mode = "leaving";
    worker.ms = 0;
    worker.fig.ringStyle(null);
  }

  private release(key: string, worker: Worker): void {
    this.workers.delete(key);
    this.slotsByRoom.get(worker.room)?.delete(key);
    this.resync = true; // a replacement may have been waiting for this slot
    if (this.reporter.get(worker.room) === key) this.nextReport(worker.room);
    worker.fig.show(false);
    worker.fig.alpha(1);
    const list = this.pool.get(worker.fig.character) ?? [];
    list.push(worker.fig);
    this.pool.set(worker.fig.character, list);
  }

  private acquire(character: string): Figure {
    const pooled = this.pool.get(character)?.pop();
    if (pooled) return pooled;
    return new Figure(character, this.deps.makeWalker(character), this.deps.actorsLayer, this.deps.labelsLayer);
  }

  private setOverflow(room: string, spec: ActivityRoom, count: number): void {
    let entry = this.overflow.get(room);
    if (!entry && count <= 0) return;
    if (!entry) {
      const node = new Container(), bg = new Graphics(), text = new Text({ text: "", style: { ...textStyle, fontSize: 16 } });
      text.anchor.set(0.5);
      node.addChild(bg, text);
      node.eventMode = "none";
      node.position.set(spec.overflow[0], spec.overflow[1]);
      this.deps.labelsLayer.addChild(node);
      entry = { node, bg, text };
      this.overflow.set(room, entry);
    }
    entry.node.visible = count > 0;
    if (count > 0 && entry.text.text !== "+" + count) {
      entry.text.text = "+" + count;
      const width = entry.text.width + 16, height = entry.text.height + 8;
      entry.bg.clear().roundRect(-width / 2, -height / 2, width, height, 8).fill(0x34405a).stroke({ color: 0xffffff, width: 1.5 });
    }
  }

  // --- shared cues ---------------------------------------------------------------------------------------

  private turnClaude(room: string, x: number, y: number): void {
    const claude = this.deps.claude(room);
    if (!claude || claude.absent) return;
    const dx = x - claude.x, dy = y - claude.y;
    if (Math.hypot(dx, dy) > 1) claude.walker.face(dx, dy);
    claude.walker.hold();
  }

  /** A small paper card arcs from one character's hands to Claude's: the handoff / report gesture. */
  private card(from: Figure, claude: ClaudeHandle, color: number, done: () => void): void {
    let node = this.cardPool.pop();
    if (!node) {
      node = new Container();
      node.eventMode = "none";
      node.addChild(new Graphics());
      this.deps.labelsLayer.addChild(node);
    }
    (node.children[0] as Graphics).clear().roundRect(-10, -8, 20, 16, 2).fill(0xffffff).stroke({ color, width: 2.5 })
      .moveTo(-6, -2).lineTo(6, -2).moveTo(-6, 3).lineTo(3, 3).stroke({ color, width: 1.5 });
    node.visible = true;
    const from_: XY = [from.x, from.y - 58], to: XY = [claude.x, claude.y - 58];
    node.position.set(from_[0], from_[1]);
    this.cards.push({ node, from: from_, to, ms: 0, done });
  }

  private readonly bubbleNodes: Bubble[] = [];

  private bubble(room: string, label: string, fill: number): void {
    const claude = this.deps.claude(room);
    if (!claude) return;
    let bubble = this.bubbles.get(room) ?? this.bubbleNodes.pop();
    if (!bubble) {
      const node = new Container(), bg = new Graphics(), text = new Text({ text: "", style: { ...textStyle, fontSize: 18 } });
      text.anchor.set(0.5);
      node.addChild(bg, text);
      node.eventMode = "none";
      this.deps.labelsLayer.addChild(node);
      bubble = { node, bg, text, ms: 0, baseY: 0 };
    }
    bubble.text.text = label;
    const width = bubble.text.width + 22, height = bubble.text.height + 10;
    bubble.bg.clear().roundRect(-width / 2, -height / 2, width, height, 8).fill(fill).stroke({ color: 0xffffff, width: 2 });
    bubble.ms = 0;
    bubble.baseY = claude.y - HEAD - 50; // above any visitor/worker tag beside Claude
    bubble.node.position.set(claude.x, bubble.baseY);
    bubble.node.alpha = 1;
    bubble.node.visible = true;
    this.bubbles.set(room, bubble);
  }
}
