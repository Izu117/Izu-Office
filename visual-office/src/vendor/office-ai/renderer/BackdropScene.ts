import { Application, Container, FillGradient, Graphics, Rectangle, Sprite, Text, Texture, type Ticker } from "pixi.js";
import { WalkerSprite, type WalkCharacter } from "./WalkerSprite";
import { ActivityDirector } from "./ActivityDirector";
import type { SceneWorker } from "../../../activity-scene";
import type { WorkerStatus } from "../../../presence";
import { agents, rooms, type DemoState } from "../../../demo";
import { SceneV2, type PixelPoint, type ScenePoint, type Seat } from "../../../scene-v2";
import { FALLBACK_MAX_TEXTURE, prescaleSize, sharpFactor } from "../../../sharp-scale";

interface Actor {
  walker: WalkerSprite;
  overlay: Sprite;
  label: Text;
  seat: Seat;
  point: ScenePoint;
  target?: ScenePoint;
  arrive?: () => void;
  queued?: DemoState;
  hovered: boolean;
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
    }
    const activity = this.scene.data.activity;
    for (const id of activity ? [activity.visitor, ...activity.workers] : []) {
      const character = walk.characters[id];
      if (!character) throw new Error("Missing walk character for activity " + id);
      files.add("walk/" + character.front);
      if (character.back) files.add("walk/" + character.back);
    }
    await Promise.all([...files].map((file) => this.loadTexture(root + "scene/" + file)));
    await this.app.init({
      width: Math.max(25, container.clientWidth), height: Math.max(25, container.clientHeight),
      background: 0x363d4f, antialias: false, autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2), preference: "webgl",
    });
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
    this.world.addChild(backdrop, ...this.edgeFades(image.w, image.h), this.actorsLayer, this.labelsLayer);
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
        character.back ? this.textures.get(root + "scene/walk/" + character.back) : undefined);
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
            character.back ? this.textures.get(root + "scene/walk/" + character.back) : undefined);
        },
        claude: (room) => {
          // Watcher project "izu" is the hub: it renders on the existing hub Claude (agent "claude").
          const actor = this.actors.get(room === "izu" ? "claude" : PROJECT_CLAUDE_PREFIX + room);
          return actor ? { walker: actor.walker, x: actor.point.x, y: actor.point.y, absent: actor.absent } : undefined;
        },
      });
      this.director.setReduced(this.reduced);
    }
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
    if (actor.target) { actor.queued = state; return; }
    const atRest = actor.point.id !== actor.seat.id;
    const resting = state === "idle" || (state === "walking" && !atRest);
    const occupied = new Map(this.occupied);
    if (occupied.get(actor.point.id) === id) occupied.delete(actor.point.id);
    const rest = resting ? this.scene.restSpotFor(id, occupied) : undefined;
    const target = rest ?? actor.seat;
    const finalState = state === "walking" ? "idle" : state;
    if (rest) this.occupied.set(rest.id, id);
    const arrive = () => {
      // Keep the previous spot reserved until the actor actually leaves its route.
      if (actor.point.id !== target.id) this.occupied.delete(actor.point.id);
      actor.point = target;
      actor.target = undefined;
      actor.arrive = undefined;
      actor.path = [];
      actor.index = 0;
      this.showPoint(actor);
      this.onState(id, finalState);
      const queued = actor.queued;
      actor.queued = undefined;
      if (queued) this.setDemoState(id, queued);
    };
    if (this.reduced || target.id === actor.point.id) { arrive(); return; }
    actor.target = target;
    actor.arrive = arrive;
    actor.overlay.visible = false;
    actor.walker.visible = true;
    actor.walker.position.set(actor.point.x, actor.point.y);
    actor.walker.zIndex = actor.point.y;
    actor.elapsed = 0;
    actor.path = this.scene.route(actor.point, target);
    actor.index = 1;
    this.onState(id, "walking");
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
      if (reduced && actor.target) actor.arrive?.();
    }
  }

  private updateLabel(id: string, actor: Actor): void {
    actor.label.visible = !actor.absent && (id === this.selectedId || actor.hovered);
    actor.label.position.set(actor.walker.x, actor.walker.y + 4);
  }

  private showPoint(actor: Actor): void {
    const point = actor.point;
    const allowed = point === actor.seat || this.scene.data.rest.some((spot) =>
      spot === point && spot.agents?.includes(actor.seat.agent!));
    const overlay = allowed ? point.overlay : undefined;
    actor.walker.position.set(point.x, point.y);
    actor.walker.zIndex = point.y;
    actor.walker.stand();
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
    if (this.reduced) return;
    for (const [id, actor] of this.actors) {
      if (!actor.target) continue;
      let budget = 70 * elapsed / 1000;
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
