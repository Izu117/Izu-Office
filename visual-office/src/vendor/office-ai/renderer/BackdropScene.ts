import { Application, Container, FillGradient, Graphics, Rectangle, Sprite, Text, Texture, type Ticker } from "pixi.js";
import { WalkerSprite, type WalkCharacter } from "./WalkerSprite";
import { ActivityDirector } from "./ActivityDirector";
import type { SceneWorker } from "../../../activity-scene";
import type { WorkerStatus } from "../../../presence";
import { agents, rooms, type DemoState } from "../../../demo";
import { SceneV2, type PixelPoint, type ScenePoint, type Seat } from "../../../scene-v2";
import { IdleBehavior, type IdleZone } from "../../../idle-behavior";
import { clockMinutes, mixColor, skyAt } from "../../../day-night";
import { CLOCK, clockPlate, DIGIT_SEGMENTS, formatMinutes, SEGMENTS, type ClockPlate } from "../../../wall-clock";
import { FALLBACK_MAX_TEXTURE, prescaleSize, sharpFactor } from "../../../sharp-scale";

interface Actor {
  walker: WalkerSprite;
  overlay: Sprite;
  label: Text;
  seat: Seat;
  point: ScenePoint;
  target?: ScenePoint;
  arrive?: () => void;
  /** The current walk is an idle leisure trip (it may be rerouted home when real work arrives). */
  idleTrip?: boolean;
  queued?: DemoState;
  hovered: boolean;
  /** Time left standing in the walking view before the stop's own facing is taken (the arcade turn). */
  turnLeft?: number;
  /** Idle leisure stop in progress (coffee sip, sofa rest, arcade play). */
  leisure?: { kind: IdleZone["activity"]; t0: number };
  path: PixelPoint[];
  index: number;
  elapsed: number;
  /** Per-project Claude: not selectable, shown only while presence is true. */
  projectClaude?: boolean;
  absent?: boolean;
}

const PROJECT_CLAUDE_PREFIX = "claude-";
const EDGE_COLOR = "#363d4f"; // matches the page background and the backdrop margin
const EDGE_FADE_PX = 40;
const IDLE_WALK_SPEED = 70; // px/s along a route; the walk loop and the idle scheduler's route-time estimate share it
// Leisure stops for idle trips: only spots with art for the character are used (see allowedSpot).
const LEISURE: Record<string, IdleZone["activity"]> = {
  "coffee-1": "coffee", "coffee-2": "coffee", arcade: "gaming", cooler: "chatting", atm: "phone", board: "chatting",
};
// Direction a standing character looks, as a walk-direction vector (the walk strips only have front and back views).
const FACING = { ne: [1, -1], nw: [-1, -1], se: [1, 1], sw: [-1, 1] } as const;
// Backdrop-space geometry for the time-of-day layers (1376x768 painted room).
const WINDOW_QUADS: number[][] = [
  [101, 248, 200, 202, 200, 262, 101, 312], [264, 176, 364, 116, 364, 196, 264, 256],
  [524, 24, 626, 2, 626, 84, 524, 100], [1171, 216, 1270, 266, 1270, 336, 1171, 292],
];
const LAMP = { x: 1160, y: 482 };
const ARCADE_SCREEN = [1062, 510, 1099, 520, 1090, 551, 1057, 537];
const ARCADE_COLORS = [0x7df9ff, 0xff7ad9, 0xffe66d, 0x9dff8a];

/** Painted office; the legacy isometric scene remains a separate renderer. */
export class BackdropScene {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly actorsLayer = new Container();
  private readonly labelsLayer = new Container();
  private readonly actors = new Map<string, Actor>();
  private readonly occupied = new Map<string, string>();
  private director?: ActivityDirector;
  private readonly textures = new Map<string, Texture>();
  private backdrop?: Texture;
  private scene!: SceneV2;
  private container!: HTMLElement;
  private resizeObserver?: ResizeObserver;
  private selectedId: string | null = null;
  private focusId = "all";
  private reduced = false;
  private initialized = false;
  private behavior?: IdleBehavior;
  private clock = 0;
  private lightTimer = Infinity;
  private sky?: { red: number; green: number; blue: number; window: number; lamp: number };
  private skyTarget = { grade: 0xffffff, window: 1, lamp: 0 };
  private grade?: Graphics;
  private windowShade?: Graphics;
  private windowLight?: Graphics;
  private lampGlow?: Graphics;
  private arcadeGlow?: Graphics;
  private clockGeometry?: ClockPlate;
  private clockPlateLayer?: Graphics;
  private clockSegments?: Graphics;
  private clockText = "";
  private gaming?: Actor;
  private readonly onSelect: (id: string) => void;
  private readonly onState: (id: string, state: DemoState) => void;

  constructor(
    onSelect: (id: string) => void,
    onState: (id: string, state: DemoState) => void,
  ) {
    this.onSelect = onSelect;
    this.onState = onState;
  }

  async init(container: HTMLElement): Promise<void> {
    this.container = container;
    const root = import.meta.env.BASE_URL + "static/";
    const response = await fetch(root + "scene/scene.json");
    if (!response.ok) throw new Error("Scene HTTP " + response.status);
    this.scene = new SceneV2(await response.json());
    const image = this.scene.data.image;
    const backdropUrl = root + "scene/" + image.file;
    const painted = await this.loadTexture(backdropUrl);
    const walkResponse = await fetch(root + "scene/walk/walk.json");
    if (!walkResponse.ok) throw new Error("Walk HTTP " + walkResponse.status);
    const walk = await walkResponse.json() as { characters: Record<string, WalkCharacter> };
    const files = new Set<string>();
    for (const point of [...this.scene.data.seats, ...this.scene.data.rest]) {
      if (point.overlay) files.add(point.overlay.file);
    }
    for (const seat of this.scene.data.seats) {
      if (!seat.agent) continue;
      const character = walk.characters[this.scene.data.cast[seat.agent]];
      if (!character) throw new Error("Missing walk character for " + seat.agent);
      files.add("walk/" + character.front);
      if (character.back) files.add("walk/" + character.back);
      if (character.idleBack) files.add("walk/" + character.idleBack);
    }
    const activity = this.scene.data.activity;
    for (const id of activity ? [activity.visitor, ...activity.workers] : []) {
      const character = walk.characters[id];
      if (!character) throw new Error("Missing walk character for activity " + id);
      files.add("walk/" + character.front);
      if (character.back) files.add("walk/" + character.back);
      if (character.idleBack) files.add("walk/" + character.idleBack);
    }
    await Promise.all([...files].map((file) => this.loadTexture(root + "scene/" + file)));
    await this.app.init({
      width: Math.max(25, container.clientWidth), height: Math.max(25, container.clientHeight),
      background: 0x363d4f, antialias: false, autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2), preference: "webgl",
    });
    // Keep the ticker at 60 fps (walks are distance per elapsed ms, so speed is unchanged).
    this.app.ticker.maxFPS = 60;
    this.backdrop = this.prescaleBackdrop(painted, image.w, image.h);
    if (this.backdrop !== painted) painted.destroy(true);
    this.textures.set(backdropUrl, this.backdrop);
    this.initialized = true;
    this.app.canvas.setAttribute("aria-label", "Văn phòng Izu Office · Scene v2");
    this.app.canvas.tabIndex = 0;
    container.appendChild(this.app.canvas);
    const backdrop = new Sprite(this.backdrop);
    backdrop.width = this.scene.data.image.w;
    backdrop.height = this.scene.data.image.h;
    backdrop.eventMode = "none";
    this.actorsLayer.sortableChildren = true;
    this.labelsLayer.eventMode = "none";
    this.world.addChild(backdrop, ...this.edgeFades(image.w, image.h), this.actorsLayer, ...this.lightLayers(image.w, image.h), this.labelsLayer);
    this.app.stage.addChild(this.world);
    for (const occluder of this.scene.data.occluders) {
      const patch = new Sprite(this.backdrop);
      patch.width = backdrop.width;
      patch.height = backdrop.height;
      patch.zIndex = occluder.baseY;
      const mask = new Graphics();
      const [first, ...remaining] = occluder.polygon;
      mask.moveTo(first[0], first[1]);
      for (const [x, y] of remaining) mask.lineTo(x, y);
      mask.closePath().fill(0xffffff);
      // The mask lives in world space: the patch is scaled to logical size when the backdrop is drawn at 2x,
      // and a child mask would be scaled with it and land at half the coordinates.
      this.world.addChild(mask);
      patch.mask = mask;
      patch.eventMode = "none";
      this.actorsLayer.addChild(patch);
    }
    const projectClaudes = this.scene.data.seats.filter((seat) => seat.agent?.startsWith(PROJECT_CLAUDE_PREFIX))
      .map((seat) => ({ id: seat.agent!, short: "Claude · " + (rooms.find((room) => room.id === seat.room)?.name ?? seat.room), projectClaude: true }));
    for (const agent of [...agents.map((entry) => ({ id: entry.id, short: entry.short, projectClaude: false })), ...projectClaudes]) {
      const seat = this.scene.seatForAgent(agent.id);
      if (!seat) continue; // Pool members without painted seats are omitted.
      const character = walk.characters[this.scene.data.cast[agent.id]];
      const walker = new WalkerSprite(character,
        this.textures.get(root + "scene/walk/" + character.front)!,
        character.back ? this.textures.get(root + "scene/walk/" + character.back) : undefined,
        character.idleBack ? this.textures.get(root + "scene/walk/" + character.idleBack) : undefined);
      const overlay = new Sprite();
      this.actorsLayer.addChild(walker, overlay);
      const label = new Text({ text: agent.short, style: {
        fontFamily: "Arial, sans-serif", fontSize: 18, fill: 0xffffff,
        stroke: { color: 0x243e70, width: 4 }, align: "center",
      } });
      label.anchor.set(0.5, 0);
      label.eventMode = "none";
      this.labelsLayer.addChild(label);
      const actor: Actor = { walker, overlay, label, seat, point: seat, hovered: false,
        path: [], index: 0, elapsed: 0, projectClaude: agent.projectClaude, absent: agent.projectClaude };
      this.actors.set(agent.id, actor);
      for (const sprite of [walker, overlay]) {
        sprite.eventMode = "static";
        sprite.cursor = agent.projectClaude ? "default" : "pointer";
        if (!agent.projectClaude) sprite.on("pointertap", () => this.onSelect(agent.id));
        sprite.on("pointerover", () => { actor.hovered = true; this.updateLabel(agent.id, actor); });
        sprite.on("pointerout", () => { actor.hovered = false; this.updateLabel(agent.id, actor); });
      }
      this.showPoint(actor);
      this.updateLabel(agent.id, actor);
    }
    if (activity) {
      this.director = new ActivityDirector({
        activity, actorsLayer: this.actorsLayer, labelsLayer: this.labelsLayer,
        makeWalker: (id) => {
          const character = walk.characters[id];
          return new WalkerSprite(character, this.textures.get(root + "scene/walk/" + character.front)!,
            character.back ? this.textures.get(root + "scene/walk/" + character.back) : undefined,
        character.idleBack ? this.textures.get(root + "scene/walk/" + character.idleBack) : undefined);
        },
        claude: (room) => {
          // Watcher project "izu" is the hub: it renders on the existing hub Claude (agent "claude").
          const actor = this.actors.get(room === "izu" ? "claude" : PROJECT_CLAUDE_PREFIX + room);
          return actor ? { walker: actor.walker, x: actor.point.x, y: actor.point.y, absent: actor.absent } : undefined;
        },
      });
      this.director.setReduced(this.reduced);
    }
    this.startIdleTrips();
    this.selectAgent(this.selectedId ?? "claude");
    this.resizeObserver = new ResizeObserver(() => {
      this.app.renderer.resize(Math.max(25, container.clientWidth), Math.max(25, container.clientHeight));
      this.focus(this.focusId);
    });
    this.resizeObserver.observe(container);
    this.focus(this.focusId);
    this.app.ticker.add(this.onTick);
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    if (this.initialized) this.app.ticker.remove(this.onTick);
    if (this.initialized) this.app.destroy(true, { children: true });
    for (const actor of this.actors.values()) actor.walker.destroyFrames();
    this.actors.clear();
    for (const texture of this.textures.values()) texture.destroy(true);
    this.textures.clear();
    this.occupied.clear();
    this.behavior = undefined;
    this.initialized = false;
  }

  focus(id: string): void {
    this.focusId = id;
    if (!this.initialized) return;
    const width = Math.max(25, this.container.clientWidth), height = Math.max(25, this.container.clientHeight);
    const fit = this.scene.fitCamera(width, height);
    const seats = this.scene.data.seats.filter((seat) => seat.room === id);
    if (id === "all" || !seats.length) {
      this.world.scale.set(fit.scale);
      this.world.position.set(fit.x, fit.y);
      return;
    }
    const point = this.scene.data.focus?.[id];
    const x = point ? point.x : seats.reduce((sum, seat) => sum + seat.x, 0) / seats.length;
    const y = point ? point.y : seats.reduce((sum, seat) => sum + seat.y, 0) / seats.length;
    const scale = Math.min(fit.scale * 1.54, 2.5);
    this.world.scale.set(scale);
    this.world.position.set(width / 2 - x * scale, height / 2 - y * scale);
  }

  zoomBy(delta: number): void {
    if (!this.initialized || !Number.isFinite(delta)) return;
    const old = this.world.scale.x;
    const scale = Math.max(0.05, Math.min(2.5, old + delta));
    const cx = this.app.screen.width / 2, cy = this.app.screen.height / 2;
    this.world.position.set(cx - (cx - this.world.x) * scale / old, cy - (cy - this.world.y) * scale / old);
    this.world.scale.set(scale);
  }

  selectAgent(id: string): void {
    this.selectedId = id;
    for (const [agentId, actor] of this.actors) {
      this.updateLabel(agentId, actor);
    }
  }

  setDemoState(id: string, state: DemoState): void {
    const actor = this.actors.get(id);
    if (!actor || actor.seat.room === "pool") return;
    // A real state always wins over an idle trip: stop the scheduler and any leisure animation for this actor.
    this.behavior?.suspend(id);
    this.stopLeisure(actor);
    if (actor.target) {
      // Real work during an idle walk: turn around from where the actor is, do not finish the detour.
      if (actor.idleTrip && actor.target.id !== actor.seat.id && (state === "working" || state === "reviewing")) {
        this.rerouteHome(id, actor, state);
        return;
      }
      actor.queued = state;
      return;
    }
    const atRest = actor.point.id !== actor.seat.id;
    const resting = state === "idle" || (state === "walking" && !atRest);
    const occupied = new Map(this.occupied);
    if (occupied.get(actor.point.id) === id) occupied.delete(actor.point.id);
    const rest = resting ? this.scene.restSpotFor(id, occupied) : undefined;
    const target = rest ?? actor.seat;
    const finalState = state === "walking" ? "idle" : state;
    if (rest) this.occupied.set(rest.id, id);
    this.startMove(id, actor, target, () => {
      this.onState(id, finalState);
      if (finalState === "idle") this.behavior?.resume(id);
      this.runQueued(id, actor);
    }, "walking");
  }

  /** Shared walk: the old spot stays reserved until arrival, then `finish` runs. */
  private makeArrive(actor: Actor, target: ScenePoint, finish: () => void): () => void {
    return () => {
      // Keep the previous spot reserved until the actor actually leaves its route.
      if (actor.point.id !== target.id) this.occupied.delete(actor.point.id);
      actor.point = target;
      actor.target = undefined;
      actor.arrive = undefined;
      actor.idleTrip = false;
      actor.path = [];
      actor.index = 0;
      this.showPoint(actor, !this.reduced && (target as { turnMs?: number }).turnMs !== undefined);
      finish();
    };
  }

  private startMove(id: string, actor: Actor, target: ScenePoint, finish: () => void, announce?: DemoState, idleTrip = false): void {
    const arrive = this.makeArrive(actor, target, finish);
    if (this.reduced || target.id === actor.point.id) { arrive(); return; }
    actor.target = target;
    actor.arrive = arrive;
    actor.idleTrip = idleTrip;
    actor.overlay.visible = false;
    actor.turnLeft = undefined;
    actor.walker.visible = true;
    actor.walker.position.set(actor.point.x, actor.point.y);
    actor.walker.zIndex = actor.point.y;
    actor.elapsed = actor.walker.standMs(); // the stride starts on the standing cell
    actor.path = this.scene.route(actor.point, target);
    actor.index = 1;
    if (announce) this.onState(id, announce);
  }

  /** Time the actor needs for the rest of its current route, so the scheduler can tell a long walk from a stuck one. */
  private routeMs(actor: Actor): number | undefined {
    if (!actor.target) return undefined; // arrived at once (reduced motion or already there)
    let length = 0, x = actor.walker.x, y = actor.walker.y;
    for (let i = actor.index; i < actor.path.length; i++) { length += Math.hypot(actor.path[i].x - x, actor.path[i].y - y); x = actor.path[i].x; y = actor.path[i].y; }
    return length > 0 ? length / IDLE_WALK_SPEED * 1000 : undefined;
  }

  /** Idle trip interrupted by real work: free the abandoned spot and walk home along the existing graph from here. */
  private rerouteHome(id: string, actor: Actor, state: DemoState): void {
    const abandoned = actor.target!;
    if (this.occupied.get(abandoned.id) === id) this.occupied.delete(abandoned.id);
    const here = { x: actor.walker.x, y: actor.walker.y };
    actor.path = this.scene.routeFrom(here, actor.path[actor.index - 1], actor.path[actor.index], actor.seat);
    actor.index = 1;
    actor.target = actor.seat;
    actor.idleTrip = false;
    actor.queued = undefined;
    actor.arrive = this.makeArrive(actor, actor.seat, () => { this.onState(id, state); this.runQueued(id, actor); });
    this.onState(id, "walking");
  }

  private runQueued(id: string, actor: Actor): void {
    const queued = actor.queued;
    actor.queued = undefined;
    if (queued) this.setDemoState(id, queued);
  }

  // ---- idle trips (desk -> coffee / sofa / arcade -> desk), driven by the shared IdleBehavior scheduler ----
  private allowedSpot(id: string, spot: ScenePoint & { pose?: string; agents?: string[] }): boolean {
    return spot.overlay ? !!spot.agents?.includes(id) : spot.pose === "stand";
  }

  private startIdleTrips(): void {
    const zones: IdleZone[] = this.scene.data.rest.filter((spot) => spot.id in LEISURE)
      .map((spot) => ({ id: spot.id, position: { col: 0, row: 0 }, activity: LEISURE[spot.id] }));
    const ids = [...this.actors].filter(([, actor]) => !actor.projectClaude && actor.seat.room !== "pool").map(([id]) => id);
    this.behavior = new IdleBehavior(ids, zones, {
      // Idle trips never call onState: the roster keeps showing "Sẵn sàng" and the live feed is untouched.
      travel: (id, zone, arrived) => {
        const actor = this.actors.get(id);
        const spot = this.scene.data.rest.find((item) => item.id === zone.id);
        if (!actor || !spot || actor.target || actor.absent || actor.point.id === spot.id
          || (this.occupied.has(spot.id) && this.occupied.get(spot.id) !== id)) return false;
        this.occupied.set(spot.id, id);
        this.startMove(id, actor, spot, () => {
          this.startLeisure(actor, zone.activity);
          arrived();
          this.runQueued(id, actor);
        }, undefined, true);
        return this.routeMs(actor) ?? true;
      },
      returnToDesk: (id, arrived) => {
        const actor = this.actors.get(id);
        if (!actor || actor.target) return false;
        this.stopLeisure(actor);
        this.startMove(id, actor, actor.seat, () => { arrived(); this.runQueued(id, actor); }, undefined, true);
        return this.routeMs(actor) ?? true;
      },
      allowed: (id, zone) => {
        const actor = this.actors.get(id);
        const spot = this.scene.data.rest.find((item) => item.id === zone.id);
        return !!actor && !!spot && !actor.absent && actor.point.id !== spot.id && this.allowedSpot(id, spot)
          && (!this.occupied.has(spot.id) || this.occupied.get(spot.id) === id);
      },
    }, Math.random, { sequentialLegs: true });
    // Characters the demo marks as working stay at their desks until a real "idle" arrives.
    for (const id of ids) if (agents.find((agent) => agent.id === id)?.state !== "idle") this.behavior.suspend(id);
  }

  private startLeisure(actor: Actor, kind: IdleZone["activity"]): void {
    actor.leisure = { kind, t0: this.clock };
    if (kind === "gaming") this.gaming = actor;
  }

  private stopLeisure(actor: Actor): void {
    if (!actor.leisure) return;
    if (this.gaming === actor) this.gaming = undefined;
    actor.leisure = undefined;
    this.showPoint(actor);
  }

  private animateLeisure(actor: Actor): void {
    const leisure = actor.leisure;
    if (!leisure || actor.target) return;
    const t = this.clock - leisure.t0;
    // Characters stand at every leisure stop in their own walking art, so only the arcade player moves (a small hop).
    if (leisure.kind === "gaming") {
      actor.walker.y = actor.point.y - (Math.floor(t / 140) % 2);
    }
  }

  // ---- time of day ----
  /** Light layers in draw order: grade, window shade/light, lamp, arcade, then the wall clock under the labels. */
  private lightLayers(width: number, height: number): Container[] {
    this.grade = new Graphics().rect(0, 0, width, height).fill(0xffffff);
    this.grade.blendMode = "multiply";
    this.windowShade = new Graphics();
    for (const points of WINDOW_QUADS) this.windowShade.poly(points).fill(0xffffff);
    this.windowShade.blendMode = "multiply";
    this.windowLight = new Graphics();
    for (const points of WINDOW_QUADS) this.windowLight.poly(points).fill(0xfff0c8);
    this.windowLight.blendMode = "add";
    this.lampGlow = new Graphics();
    for (const [radius, alpha] of [[180, 0.02], [158, 0.025], [136, 0.03], [114, 0.035], [92, 0.04], [72, 0.05], [54, 0.06], [38, 0.07], [24, 0.08]]) {
      this.lampGlow.circle(LAMP.x, LAMP.y, radius).fill({ color: 0xffd28a, alpha });
    }
    this.lampGlow.blendMode = "add";
    this.arcadeGlow = new Graphics().poly(ARCADE_SCREEN).fill(0xffffff);
    this.arcadeGlow.blendMode = "add";
    this.arcadeGlow.alpha = 0;
    this.clockGeometry = clockPlate();
    this.clockText = "";
    this.clockPlateLayer = new Graphics()
      .poly(this.clockGeometry.frame).fill(CLOCK.frame)
      .poly(this.clockGeometry.panel).fill(CLOCK.plate);
    this.clockSegments = new Graphics();
    const layers = [this.grade, this.windowShade, this.windowLight, this.lampGlow, this.arcadeGlow,
      this.clockPlateLayer, this.clockSegments];
    for (const layer of layers) layer.eventMode = "none";
    return layers;
  }

  /** Eases toward the local-time sky (or the ?clock=HH:MM test clock); snaps under reduced motion. */
  private updateLight(elapsed: number): void {
    if (!this.grade) return;
    this.lightTimer += elapsed;
    if (this.lightTimer >= 1000) {
      this.lightTimer = 0;
      const minutes = clockMinutes(location.search, new Date());
      this.skyTarget = skyAt(minutes);
      this.updateClock(minutes);
    }
    const target = this.skyTarget;
    const k = !this.sky || this.reduced ? 1 : 1 - Math.exp(-elapsed / 1200);
    const red = (target.grade >> 16) & 0xff, green = (target.grade >> 8) & 0xff, blue = target.grade & 0xff;
    const sky = this.sky ?? { red, green, blue, window: target.window, lamp: target.lamp };
    sky.red += (red - sky.red) * k;
    sky.green += (green - sky.green) * k;
    sky.blue += (blue - sky.blue) * k;
    sky.window += (target.window - sky.window) * k;
    sky.lamp += (target.lamp - sky.lamp) * k;
    this.sky = sky;
    this.grade.tint = (Math.round(sky.red) << 16) | (Math.round(sky.green) << 8) | Math.round(sky.blue);
    this.windowShade!.tint = mixColor(0xffffff, 0x7888bc, 1 - sky.window);
    this.windowLight!.alpha = sky.window * 0.3;
    this.lampGlow!.alpha = sky.lamp;
    const playing = !!this.gaming && !this.gaming.target;
    const glow = this.arcadeGlow!;
    glow.tint = ARCADE_COLORS[Math.floor(this.clock / 160) % ARCADE_COLORS.length];
    glow.alpha = playing ? (this.reduced ? 0.4 : 0.42 + 0.18 * Math.sin(this.clock / 90)) : 0.1 * sky.lamp;
  }

  /** Repaint only when the displayed minute string changes (also under reduced motion: it is not an animation). */
  private updateClock(minutes: number): void {
    const text = formatMinutes(minutes);
    if (text === this.clockText) return;
    this.clockText = text;
    const geometry = this.clockGeometry, graphics = this.clockSegments;
    if (!geometry || !graphics) return;
    graphics.clear();
    const digits = text.replace(":", "");
    for (let slot = 0; slot < geometry.digits.length; slot++) {
      const lit = DIGIT_SEGMENTS[Number(digits[slot])] ?? [];
      for (const segment of SEGMENTS) {
        graphics.poly(geometry.digits[slot][segment]).fill(lit.includes(segment) ? CLOCK.lit : CLOCK.unlit);
      }
    }
    for (const dot of geometry.colon) graphics.poly(dot).fill(CLOCK.lit);
  }

  /** Show or hide a per-project Claude (id `claude-<room>`); other ids are ignored. */
  setPresence(id: string, present: boolean): void {
    const actor = this.actors.get(id);
    if (!actor?.projectClaude || actor.absent === !present) return;
    actor.absent = !present;
    this.showPoint(actor);
  }

  /** Spec 006a: a fresh human prompt for `room` (one shared visitor, queued). */
  queueVisit(room: string, sessionId: string, promptId: string): void { this.director?.queueVisit({ room, sessionId, promptId }); }

  /** Spec 006a: a verified delivery of one child; only a completed child walks over and shows green. */
  reportBack(key: string, room: string, status: WorkerStatus): void { this.director?.reportBack(key, room, status); }

  /** Spec 006a: persistent subagent status from the latest snapshot. */
  setWorkers(list: readonly SceneWorker[]): void { this.director?.setWorkers(list); }

  activityStats(): { visits: number; reports: number } | null { return this.director ? { ...this.director.stats } : null; }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
    this.director?.setReduced(reduced);
    for (const actor of this.actors.values()) {
      if (reduced && actor.turnLeft !== undefined) this.showPoint(actor);
      if (reduced && actor.target) actor.arrive?.();
    }
  }

  private updateLabel(id: string, actor: Actor): void {
    actor.label.visible = !actor.absent && (id === this.selectedId || actor.hovered);
    actor.label.position.set(actor.walker.x, actor.walker.y + 4);
  }

  private showPoint(actor: Actor, turn = false): void {
    const point = actor.point;
    const allowed = point === actor.seat || this.scene.data.rest.some((spot) =>
      spot === point && spot.agents?.includes(actor.seat.agent!));
    const overlay = allowed ? point.overlay : undefined;
    actor.walker.position.set(point.x, point.y);
    actor.walker.zIndex = point.y;
    const face = (point as { face?: keyof typeof FACING }).face;
    actor.turnLeft = undefined;
    if (turn && face) { actor.walker.hold(); actor.turnLeft = (point as unknown as { turnMs: number }).turnMs; } // stand planted as walked, turn later
    else if (face) { actor.walker.face(FACING[face][0], FACING[face][1], true); actor.walker.hold(); } else actor.walker.stand();
    actor.walker.visible = !overlay;
    actor.overlay.visible = !!overlay;
    if (actor.absent) { actor.walker.visible = false; actor.overlay.visible = false; }
    if (overlay) {
      actor.overlay.texture = this.textures.get(import.meta.env.BASE_URL + "static/scene/" + overlay.file)!;
      actor.overlay.position.set(overlay.x, overlay.y);
      actor.overlay.width = overlay.w;
      actor.overlay.height = overlay.h;
      actor.overlay.hitArea = new Rectangle(0, 0, overlay.w, overlay.h);
      actor.overlay.zIndex = point.y;
    }
    this.updateLabel(actor.seat.agent!, actor);
  }

  private readonly onTick = (ticker: Ticker): void => {
    if (document.hidden) return;
    const elapsed = Math.max(0, Math.min(ticker.deltaMS, 100));
    this.director?.tick(elapsed);
    this.clock += elapsed;
    this.updateLight(elapsed);
    if (this.reduced) return;
    this.behavior?.tick(elapsed);
    for (const [id, actor] of this.actors) {
      this.animateLeisure(actor);
      if (actor.turnLeft !== undefined && !actor.target && (actor.turnLeft -= elapsed) <= 0) this.showPoint(actor);
      if (!actor.target) continue;
      let budget = IDLE_WALK_SPEED * elapsed / 1000;
      actor.elapsed += elapsed;
      while (actor.index < actor.path.length) {
        const next = actor.path[actor.index];
        const dx = next.x - actor.walker.x, dy = next.y - actor.walker.y;
        const distance = Math.hypot(dx, dy);
        if (distance > 0 && budget <= 0) break;
        if (distance > 0) actor.walker.face(dx, dy);
        if (distance > budget) {
          actor.walker.position.set(actor.walker.x + dx * budget / distance, actor.walker.y + dy * budget / distance);
          break;
        }
        actor.walker.position.set(next.x, next.y);
        budget -= distance;
        actor.index++;
      }
      actor.walker.zIndex = actor.walker.y;
      actor.walker.step(actor.elapsed);
      this.updateLabel(id, actor);
      if (actor.index === actor.path.length) actor.arrive?.();
    }
  };

  /** The painted room is cropped at the top and bottom of the source image (window tops, the front armchair).
   *  Fade those two edges into the page colour so the crop reads as depth instead of a hard cut. */
  private edgeFades(width: number, height: number): Graphics[] {
    const band = EDGE_FADE_PX;
    const make = (y: number, from: string, to: string) => {
      const fade = new FillGradient({ type: "linear", start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, textureSpace: "local",
        colorStops: [{ offset: 0, color: EDGE_COLOR + from }, { offset: 1, color: EDGE_COLOR + to }] });
      const graphics = new Graphics().rect(0, y, width, band).fill(fade);
      graphics.eventMode = "none";
      return graphics;
    };
    return [make(0, "ff", "00"), make(height - band, "00", "ff")];
  }

  /** Classic sharp-bilinear: nearest prescale once, GPU LINEAR filtering when drawn at logical size. */
  private prescaleBackdrop(texture: Texture, width: number, height: number): Texture {
    // Pixi 8 exposes no max texture size, so ask the WebGL context; non-WebGL falls back to 4096.
    const gl = (this.app.renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    const maxTextureSize = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : FALLBACK_MAX_TEXTURE;
    const factor = sharpFactor(window.devicePixelRatio || 1, maxTextureSize, width, height);
    if (factor === 1) return texture;
    const size = prescaleSize(width, height, factor);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return texture;
    context.imageSmoothingEnabled = false;
    context.drawImage(texture.source.resource as unknown as CanvasImageSource, 0, 0, size.width, size.height);
    const prescaled = Texture.from({ resource: canvas, label: "scene-backdrop@" + factor + "x" });
    prescaled.source.scaleMode = "linear";
    return prescaled;
  }

  private async loadTexture(url: string): Promise<Texture> {
    const cached = this.textures.get(url);
    if (cached) return cached;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Texture HTTP " + response.status + ": " + url);
    const texture = Texture.from({ resource: await createImageBitmap(await response.blob()), label: url });
    texture.source.scaleMode = "linear";
    this.textures.set(url, texture);
    return texture;
  }
}
