/* Browser adaptation of OfficeAI OfficeScene. See the prototype THIRD_PARTY.md. */
import { Application, Container, Graphics, Sprite, Spritesheet, Text, Texture } from "pixi.js";
import type { AgentState, Status, Tier } from "../types/agent";
import type { GridPosition } from "../types/office";
import { AgentSprite } from "./AgentSprite";
import { CameraController } from "./CameraController";
import { DeskManager } from "./DeskManager";
import { Pathfinder } from "./Pathfinder";
import { isoToScreen } from "./utils/isometric";
import { agents, rooms, type DemoState } from "../../../demo";
import { accentForAgent, arcadeScreenRect, coordinatorSign, deskApproach, deskDepth, desks, floorBacking, floorTheme, furniture, grid, idleZones, overviewCamera, poolLabelOffsets, propAssets, roomSigns, rugs, rugTiles, scene1Assets, SIZE, steamOrigin, walkableGrid, wallHeight, windowSlots } from "../../../layout";
import { IdleBehavior } from "../../../idle-behavior";
import { ambient, contactShadow, LIGHT, SHADOW_COLOR, type ShadowKind } from "../../../lighting";
import { arcadeFlicker, lampPulse, plantSway, steamWisp, STEAM_PERIOD, windowDrift } from "../../../ambient-motion";
import { workstationAssets, workstationForAgent, workstationScale } from "../../../workstations";

const poses: Record<DemoState, Status> = {
  idle: "idle",
  walking: "walking_to_desk",
  working: "tool_use",
  reviewing: "thinking",
};
type DemoAgent = (typeof agents)[number];
const tileCenter = { x: 0, y: -28 };

export class OfficeScene {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly floorLayer = new Container();
  private readonly shadowLayer = new Container();
  private readonly agentLayer = new Container();
  private readonly lightLayer = new Container();
  private readonly signLayer = new Container();
  private readonly agentShadows: { sprite: AgentSprite; shadow: Graphics }[] = [];
  private readonly deskManager = new DeskManager();
  private readonly pathfinder = new Pathfinder(walkableGrid);
  private readonly sprites = new Map<string, AgentSprite>();
  private readonly deskVisuals = new Map<string, {
    desk: Container; chair?: Sprite; chairShadow?: Graphics; seated?: Sprite; seat: GridPosition;
  }>();
  private readonly agentSheets = new Map<Tier, Spritesheet>();
  private tilesheet!: Spritesheet;
  private floorSheet!: Spritesheet;
  private readonly scene1Textures = new Map<string, Texture>();
  private camera!: CameraController;
  private container!: HTMLElement;
  private resizeObserver!: ResizeObserver;
  private focusId = "all";
  private selectedId: string | null = null;
  private behavior?: IdleBehavior;
  private reduced = false;
  private ambientTime = 0;
  private readonly steam: { graphic: Graphics; frames: ReturnType<typeof steamWisp>[]; x: number; y: number }[] = [];
  private readonly arcadeScreens: Graphics[] = [];
  private readonly foliage: Graphics[] = [];
  private readonly lampPools: Graphics[] = [];
  private readonly windowPools: Graphics[] = [];

  constructor(
    private readonly onSelect: (id: string) => void,
    private readonly onState: (id: string, state: DemoState) => void,
  ) {}

  async init(container: HTMLElement): Promise<void> {
    this.container = container;
    await this.app.init({
      width: container.clientWidth,
      height: container.clientHeight,
      backgroundAlpha: 0,
      antialias: false,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: "webgl",
    });
    const canvas = this.app.canvas;
    canvas.setAttribute("aria-label", "Văn phòng isometric Izu Office");
    canvas.tabIndex = 0;
    container.appendChild(canvas);
    this.agentLayer.sortableChildren = true;
    this.shadowLayer.eventMode = "none";
    this.lightLayer.eventMode = "none";
    this.world.addChild(this.floorLayer, this.shadowLayer, this.agentLayer, this.lightLayer, this.signLayer);
    this.app.stage.addChild(this.world);

    this.camera = new CameraController(this.world);
    this.camera.attach(canvas, container.clientWidth, container.clientHeight);
    this.camera.setWorldBounds(SIZE, SIZE);
    this.camera.setClickHandler((x, y) => {
      const id = this.getAgentAtPosition(x, y);
      if (id) this.onSelect(id);
    });
    this.resizeObserver = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = container;
      this.app.renderer.resize(clientWidth, clientHeight);
      this.camera.resize(clientWidth, clientHeight);
      this.drawLighting();
      this.focus(this.focusId);
    });
    this.resizeObserver.observe(container);

    await this.loadAssets();
    this.loadLayout();
    this.drawLighting();
    for (const agent of agents) this.addAgent(agent);
    this.updateWorkstations();
    this.updateAgentShadows();
    this.behavior = new IdleBehavior(agents.map((agent) => agent.id), idleZones, {
      travel: (id, zone, arrived) => this.travel(id, zone.position, () => {
        this.sprites.get(id)?.setLeisure(zone.activity);
        arrived();
      }),
      returnToDesk: (id, arrived) => {
        const agent = agents.find((item) => item.id === id)!;
        return this.travel(id, this.seat(agent), () => {
          const sprite = this.sprites.get(id)!;
          sprite.setState("idle");
          if (agent.room === "pool") sprite.setDisconnected(agent.avatar === "sky" ? 0xa9ceff : 0xffffff);
          arrived();
        });
      },
    });
    this.app.ticker.add((ticker) => {
      if (!document.hidden && !this.reduced) this.behavior?.tick(Math.min(ticker.deltaMS, 50));
      this.tickAmbient(ticker.deltaMS);
      this.updateWorkstations();
      this.updateAgentShadows();
    });
    this.focus("all");
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.camera?.detach();
    for (const sprite of this.sprites.values()) sprite.destroy();
    this.app.destroy(true, { children: true });
  }

  focus(id: string): void {
    this.focusId = id;
    const room = rooms.find((item) => item.id === id);
    const { clientWidth: width, clientHeight: height } = this.container;
    const view = overviewCamera(width, height, this.world.getLocalBounds());
    const overview = view.zoom;
    const zoom = room ? Math.min(overview * (width < 560 ? 2 : 1.54), 1.08) : overview;
    const center = room?.focus ?? view.center;
    this.camera.setView(center.col, center.row, zoom);
  }

  zoomBy(delta: number): void {
    this.camera.zoomBy(delta);
  }

  selectAgent(id: string): void {
    if (this.selectedId) this.sprites.get(this.selectedId)?.setSelected(false);
    this.selectedId = id;
    this.sprites.get(id)?.setSelected(true);
  }

  setDemoState(id: string, state: DemoState): void {
    const agent = agents.find((item) => item.id === id && item.room !== "pool");
    const sprite = this.sprites.get(id);
    if (!agent || !sprite) return;

    const position = sprite.getGridPosition();
    const rest = grid(agent.rest);
    const seat = this.seat(agent);
    const atRest = position.col === rest.col && position.row === rest.row;
    const target = state === "walking" ? (atRest ? seat : rest) : state === "idle" ? rest : seat;
    const finalState = state === "walking" ? "idle" : state;
    this.behavior?.suspend(id);
    const arrive = () => {
      sprite.setState(poses[finalState]);
      this.onState(id, finalState);
      if (finalState === "idle") this.behavior?.resume(id);
    };
    if (this.travel(id, target, arrive) && (position.col !== target.col || position.row !== target.row)) {
      this.onState(id, "walking");
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
    if (reduced) this.updateAmbient(true);
    for (const sprite of this.sprites.values()) sprite.setReducedMotion(reduced);
  }

  private travel(id: string, target: GridPosition, arrive: () => void): boolean {
    const sprite = this.sprites.get(id)!;
    const position = sprite.getGridPosition();
    const path = this.pathfinder.findPath(position, target);
    const onArrive = () => {
      arrive();
      this.updateWorkstations();
      this.updateAgentShadows();
    };
    if (!path.length) {
      if (position.col !== target.col || position.row !== target.row) return false;
      sprite.cancelWalk();
      sprite.clearLeisure();
      // A redirected walk may be partway off its last tile. Walk back rather than snap.
      sprite.walkAlongPath([target], onArrive);
      this.updateWorkstations();
      this.updateAgentShadows();
      return true;
    }
    sprite.cancelWalk();
    sprite.clearLeisure();
    sprite.setState(poses.walking);
    sprite.walkAlongPath(path, onArrive);
    this.updateWorkstations();
    this.updateAgentShadows();
    return true;
  }

  private getAgentAtPosition(screenX: number, screenY: number): string | null {
    const worldX = (screenX - this.world.x) / this.world.scale.x;
    const worldY = (screenY - this.world.y) / this.world.scale.y;
    let closest: string | null = null;
    let closestDistance = 51;
    for (const [id, sprite] of this.sprites) {
      const seated = this.deskVisuals.get(id)?.seated;
      const target = seated?.visible ? seated : sprite;
      const distance = Math.hypot(target.x - worldX, target.y - 50 - worldY);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = id;
      }
    }
    return closest;
  }

  private async loadSpritesheetFromUrl(jsonUrl: string): Promise<Spritesheet> {
    const jsonRes = await fetch(jsonUrl);
    if (!jsonRes.ok) throw new Error(`HTTP ${jsonRes.status} for ${jsonUrl}`);
    const data = await jsonRes.json();
    const dir = jsonUrl.substring(0, jsonUrl.lastIndexOf("/") + 1);
    const imageUrl = dir + data.meta.image;
    const imgRes = await fetch(imageUrl);
    if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status} for ${imageUrl}`);
    const bitmap = await createImageBitmap(await imgRes.blob());
    const texture = Texture.from({ resource: bitmap, label: imageUrl });
    texture.source.scaleMode = "nearest";
    const sheet = new Spritesheet(texture, data);
    await sheet.parse();
    return sheet;
  }

  private async loadAssets(): Promise<void> {
    const root = import.meta.env.BASE_URL + "static/";
    const tiers: Tier[] = ["expert", "senior", "middle", "junior"];
    await Promise.all(tiers.map(async (tier) => {
      const sheet = await this.loadSpritesheetFromUrl(`${root}chibi/${tier}.json`);
      this.agentSheets.set(tier, sheet);
    }));
    this.tilesheet = await this.loadSpritesheetFromUrl(root + "tiles/office-tileset.json");
    this.floorSheet = await this.loadSpritesheetFromUrl(root + "tiles/floor_tiles.json");
    await Promise.all([
      ...scene1Assets.map((asset) => ({ ...asset, directory: "tiles/" })),
      ...propAssets.map((asset) => ({ ...asset, directory: "props/" })),
      ...workstationAssets.map((asset) => ({ ...asset, directory: "props/" })),
      ...["window_left.png", "window_right.png"].map((file) => ({ kind: file, file, directory: "props/" })),
    ].map(async ({ kind, file, directory }) => {
      const url = root + directory + file;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      const bitmap = await createImageBitmap(await response.blob());
      const texture = Texture.from({ resource: bitmap, label: url });
      texture.source.scaleMode = "linear";
      this.scene1Textures.set(kind, texture);
    }));
  }

  private loadLayout(): void {
    this.drawFoundation();
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const { type, alpha } = floorTheme(col, row);
        const tile = this.createTileSprite(type, col, row, this.floorSheet);
        tile.alpha = alpha;
        this.floorLayer.addChild(tile);
      }
    }

    for (const rug of rugs) {
      for (const { col, row, frame } of rugTiles(rug)) {
        const tile = this.createTileSprite(frame, col, row, this.floorSheet);
        this.floorLayer.addChild(tile);
      }
    }

    this.deskManager.loadDesks(desks, 1);
    this.pathfinder.setDeskPositions(this.deskManager.getAllDeskPositions());
    for (const [col, row, kind] of furniture) {
      if (kind === "plant_small") this.plant(col, row, 0.8);
      else if (kind === "swatches") this.studioProp(col, row);
      else this.placeProp(kind, col, row);
    }
    for (const desk of desks) {
      const { col, row } = desk.position;
      const seat = deskApproach(desk.position);
      const oldDesk = desk.agentId === "claude"
        ? this.placeProp("scene1_desk", col, row, deskDepth(desk.position) - col - row).sprite
        : this.workstation(col, row, false);
      const chair = desk.agentId === "claude" ? undefined
        : this.placeProp("chair_n", seat.col, seat.row, -0.2);
      const kind = workstationForAgent(desk.agentId, agents.find((agent) => agent.id === desk.agentId)?.room);
      let seated: Sprite | undefined;
      if (kind) {
        seated = this.createTileSprite(kind, col, row);
        seated.scale.set(workstationScale);
        seated.y -= 12;
        seated.zIndex = deskDepth(desk.position);
        seated.visible = false;
        this.agentLayer.addChild(seated);
      }
      this.deskVisuals.set(desk.agentId, {
        desk: oldDesk, chair: chair?.sprite, chairShadow: chair?.shadow, seated, seat,
      });
    }

    this.drawBackWalls();
    this.board(coordinatorSign.col, coordinatorSign.row, "IZU OFFICE", "BÀN ĐIỀU PHỐI", 0x635075, coordinatorSign.scale, coordinatorSign.standHeight);
    for (const sign of roomSigns) this.sign(sign.col, sign.row, sign.label, sign.color);
  }

  private createTileSprite(kind: string, col: number, row: number, sheet = this.tilesheet): Sprite {
    const screen = isoToScreen(col, row);
    const asset = scene1Assets.find((item) => item.kind === kind) ?? propAssets.find((item) => item.kind === kind)
      ?? workstationAssets.find((item) => item.kind === kind);
    const sprite = new Sprite(asset ? this.scene1Textures.get(kind)! : sheet.textures[kind]);
    sprite.anchor.set(asset?.anchor[0] ?? 0.5, asset?.anchor[1] ?? 1);
    sprite.position.set(screen.x, screen.y);
    sprite.zIndex = col + row;
    return sprite;
  }

  private placeProp(kind: string, col: number, row: number, depthOffset = 0.1): { sprite: Sprite; shadow: Graphics } {
    const sprite = this.createTileSprite(kind, col, row);
    const shadow = this.castShadow(kind === "scene1_desk" ? "desk" : "prop", sprite.x, sprite.y);
    if (kind === "prop_sofa" || kind === "prop_coffee_bar" || kind === "prop_server_rack_row") shadow.scale.set(1.8);
    sprite.zIndex += depthOffset;
    this.agentLayer.addChild(sprite);
    if (kind === "prop_coffee_bar") {
      for (let i = 0; i < 3; i++) {
        const graphic = new Graphics().ellipse(0, 0, 1.5, 4).fill(0xfff4df);
        graphic.eventMode = "none";
        graphic.alpha = 0;
        graphic.zIndex = sprite.zIndex + 0.01;
        const x = sprite.x + (steamOrigin.fx - sprite.anchor.x) * sprite.width;
        const y = sprite.y + (steamOrigin.fy - sprite.anchor.y) * sprite.height;
        graphic.position.set(x, y);
        // Cache a 100Hz cycle once; ticking only reads samples and mutates transforms.
        const frames = Array.from({ length: 240 }, (_, frame) => steamWisp(frame / 100, i));
        this.steam.push({ graphic, frames, x, y });
        this.agentLayer.addChild(graphic);
      }
    }
    if (kind === "prop_arcade") {
      const { fx, fy, fw, fh } = arcadeScreenRect;
      const screen = new Graphics().rect(0, 0, sprite.width * fw, sprite.height * fh).fill(0x66ffff);
      screen.position.set(sprite.x + (fx - sprite.anchor.x) * sprite.width,
        sprite.y + (fy - sprite.anchor.y) * sprite.height);
      screen.blendMode = "add";
      screen.alpha = 0.1;
      screen.eventMode = "none";
      screen.zIndex = sprite.zIndex + 0.01;
      this.arcadeScreens.push(screen);
      this.agentLayer.addChild(screen);
    }
    return { sprite, shadow };
  }

  private workstation(col: number, row: number, leader: boolean): Graphics {
    const { x, y } = isoToScreen(col, row);
    const color = leader ? 0xe9a84d : rugs.find((rug) => col >= rug.col && col < rug.col + rug.cols
      && row >= rug.row && row < rug.row + rug.rows)?.tint ?? 0xc6ae92;
    const desk = new Graphics();
    this.castShadow("desk", x, y - 12);
    desk.poly([-51,-41, 2,-14, 2,15, -51,-12]).fill(0x8ca6d2);
    desk.poly([2,-14, 52,-39, 52,-11, 2,15]).fill(color);
    desk.moveTo(11,-8).lineTo(45,-25).stroke({ color: 0x37578c, alpha: 0.45, width: 2 });
    desk.poly([-51,-41, -1,-66, 52,-39, 2,-14]).fill(0xfffbef)
      .stroke({ color: 0x7592be, width: 2 });
    desk.poly([-26,-44, -6,-55, 19,-43, -3,-32]).fill(0x6c8dbd);
    desk.poly([-26,-44, -25,-64, -3,-76, -3,-56]).fill(0x37578c)
      .stroke({ color: 0x233c6e, width: 2 });
    desk.poly([-23,-47, -22,-62, -6,-70, -6,-56]).fill(0xa9dfff);
    desk.moveTo(-11,-43).lineTo(1,-49).moveTo(-6,-39).lineTo(6,-45)
      .stroke({ color: 0xdceaff, width: 2 });
    desk.ellipse(31,-41,8,4).fill(0xc8d8ef);
    desk.roundRect(26,-53,10,12,2).fill(0xffbc83).stroke({ color: 0xb77f60, width: 1 });
    desk.position.set(x, y - 12);
    desk.scale.set(1.1);
    desk.zIndex = deskDepth({ col, row });
    this.agentLayer.addChild(desk);
    return desk;
  }

  private studioProp(col: number, row: number): void {
    const { x, y } = isoToScreen(col, row);
    const color = 0x59baa0;
    const prop = new Graphics();
    this.castShadow("prop", x, y - 12);
    prop.poly([25,-58, 43,-67, 43,-9, 25,0]).fill(color)
      .stroke({ color: 0x344b70, width: 2 });
    prop.poly([-24,-58, -6,-67, 43,-67, 25,-58]).fill(0xf2f7ff)
      .stroke({ color: 0x344b70, width: 2 });
    prop.roundRect(-24,-58,49,58,4).fill(0x344b70);
    prop.roundRect(-17,-51,35,42,3).fill(0xf2faf9);
    [0xffb383, 0x70c9ac, 0xa490e4].forEach((swatch, index) => {
      prop.roundRect(-12,-46 + index * 11,25,7,2).fill(swatch);
    });
    prop.position.set(x, y - 12);
    prop.zIndex = col + row + 0.1;
    this.agentLayer.addChild(prop);
  }

  private plant(col: number, row: number, scale: number): void {
    const { x, y } = isoToScreen(col, row);
    const plant = new Graphics();
    this.castShadow("plant", x, y - 24).scale.set(scale);
    plant.poly([-15,-19, 15,-19, 10,2, -10,2]).fill(0xe4a88c)
      .stroke({ color: 0xaf7968, width: 2 });
    plant.ellipse(0,-19,15,6).fill(0xffc4a9);
    const foliage = new Graphics();
    foliage.pivot.set(0, -19);
    foliage.position.set(0, -19);
    foliage.poly([-26,-22, 0,-65, 26,-22, 0,-12]).fill(0x50b994)
      .stroke({ color: 0x33896d, width: 2 });
    foliage.poly([-18,-38, 0,-76, 18,-38, 0,-31]).fill(0x83d6aa)
      .stroke({ color: 0x3b9a77, width: 2 });
    plant.addChild(foliage);
    this.foliage.push(foliage);
    plant.position.set(x, y - 24);
    plant.scale.set(scale);
    plant.zIndex = col + row + 0.1;
    this.agentLayer.addChild(plant);
  }

  private drawFoundation(): void {
    const edge = SIZE - 1;
    const left = isoToScreen(-1, edge);
    const right = isoToScreen(edge, -1);
    const front = isoToScreen(edge, edge);
    const top = isoToScreen(-1, -1);
    const slab = new Graphics();
    slab.poly([left.x, left.y, front.x, front.y, front.x, front.y + 29, left.x, left.y + 29])
      .fill(0xa57550);
    slab.poly([front.x, front.y, right.x, right.y, right.x, right.y + 29, front.x, front.y + 29])
      .fill(0xc4996f);
    slab.poly([top.x, top.y, right.x, right.y, front.x, front.y, left.x, left.y])
      .fill(floorBacking);
    this.floorLayer.addChild(slab);
    this.signLayer.addChild(new Graphics()
      .poly([top.x, top.y, right.x, right.y, front.x, front.y, left.x, left.y])
      .stroke({ color: 0x8d684b, alpha: 0.75, width: 3 }));
  }

  private drawBackWalls(): void {
    const edge = SIZE - 1;
    const top = isoToScreen(-1, -1);
    const left = isoToScreen(-1, edge);
    const right = isoToScreen(edge, -1);
    const wall = new Graphics();
    for (const [end, color] of [[left, 0xe4dcc9], [right, 0xfff4de]] as const) {
      wall.poly([top.x, top.y, end.x, end.y, end.x, end.y - wallHeight, top.x, top.y - wallHeight])
        .fill(color).stroke({ color: 0xbda68b, width: 2 });
      for (let i = 1; i < SIZE; i++) {
        const x = end.x * i / SIZE;
        const y = top.y + (end.y - top.y) * i / SIZE;
        wall.moveTo(x, y - wallHeight).lineTo(x, y).stroke({ color: 0xc7b69c, alpha: 0.65, width: 2 });
      }
      wall.poly([top.x, top.y, end.x, end.y, end.x, end.y - 6, top.x, top.y - 6]).fill(0xbda68b);
      wall.moveTo(top.x, top.y - wallHeight).lineTo(end.x, end.y - wallHeight)
        .stroke({ color: 0xbda68b, width: 3 });
    }
    this.floorLayer.addChild(wall);
    for (const slot of windowSlots) {
      const sprite = new Sprite(this.scene1Textures.get(slot.file)!);
      sprite.anchor.set(0.5, 0.5);
      sprite.position.set(slot.x, slot.y);
      this.floorLayer.addChild(sprite);
    }
  }

  private board(col: number, row: number, label: string, value: string, color: number, scale = 1, standHeight = 20): void {
    const { x, y } = isoToScreen(col, row);
    const frame = new Container();
    frame.position.set(x, y - 38);
    frame.scale.set(scale);
    frame.zIndex = col + row + 0.2;
    this.castShadow("sign", x, y - 38 + (standHeight - 16) * scale).scale.set(scale);
    frame.addChild(new Graphics()
      .rect(-4, -15, 8, standHeight).fill(0x8491ad)
      .roundRect(-69, -67, 138, 55, 7).fill(0xf5faff)
      .stroke({ color, width: 3 })
      .roundRect(-62, -61, 124, 43, 4).fill(0xe7f1ff));
    for (const [line, top, size] of [[label, -57, 15], [value, -39, 17]] as const) {
      const text = new Text({
        text: line,
        style: { fill: color, fontFamily: "Consolas, monospace", fontSize: size, fontWeight: "700" },
      });
      text.anchor.set(0.5, 0);
      text.y = top;
      frame.addChild(text);
    }
    this.agentLayer.addChild(frame);
  }

  private sign(col: number, row: number, label: string, color: number, dx = 0): void {
    const point = isoToScreen(col, row);
    const size = 26;
    const text = new Text({
      text: label,
      style: { fill: color, fontSize: size, fontFamily: "Consolas, monospace", fontWeight: "700", letterSpacing: 1 },
    });
    text.anchor.set(0.5);
    text.resolution = 2;
    const badge = new Container();
    badge.position.set(point.x + dx, point.y);
    badge.addChild(
      new Graphics().roundRect(-text.width / 2 - 13, -size * 0.74, text.width + 26, size * 1.48, 7)
        .fill(0xfffefa).stroke({ color, alpha: 0.75, width: 2 }),
      text,
    );
    this.signLayer.addChild(badge);
  }

  private seat(agent: DemoAgent): GridPosition {
    const desk = this.deskManager.assignDesk(agent.id, agent.tier);
    return deskApproach(desk);
  }

  private addAgent(agent: DemoAgent): void {
    const record: AgentState = {
      id: agent.id, name: agent.short, pid: null, model: agent.name, tier: agent.tier,
      role: agent.role, status: poses[agent.state], idleLocation: "desk", currentTask: agent.task,
      tokensIn: 0, tokensOut: 0, subAgents: [], startedAt: "", lastActivity: "", source: "demo",
    };
    const sprite = new AgentSprite(record, this.agentSheets.get(agent.tier) ?? null, accentForAgent(agent.id, agent.room));
    this.agentLayer.addChild(sprite);
    this.sprites.set(agent.id, sprite);
    sprite.snapToGrid(agent.state === "idle" && agent.room !== "pool" ? grid(agent.rest) : this.seat(agent), tileCenter);
    const shadow = this.castShadow("agent", sprite.x, sprite.y);
    shadow.visible = sprite.visible;
    this.agentShadows.push({ sprite, shadow });
    sprite.setLabelLayer(this.signLayer, agent.room === "pool"
      ? { position: this.seat(agent), ...poolLabelOffsets[agent.id] } : undefined);
    sprite.setState(poses[agent.state]);
    if (agent.room === "pool") sprite.setDisconnected(agent.avatar === "sky" ? 0xa9ceff : 0xffffff);
  }

  private castShadow(kind: ShadowKind, x: number, y: number): Graphics {
    const { rx, ry, alpha } = contactShadow(kind);
    const shadow = new Graphics().ellipse(0, 0, rx, ry)
      .fill({ color: kind === "sign" ? 0x101421 : SHADOW_COLOR, alpha: kind === "sign" ? 0.58 : alpha });
    shadow.position.set(x + LIGHT.dx, y + LIGHT.dy);
    this.shadowLayer.addChild(shadow);
    return shadow;
  }

  private updateAgentShadows(): void {
    for (let i = 0; i < this.agentShadows.length; i++) {
      const entry = this.agentShadows[i];
      entry.shadow.position.set(entry.sprite.x + LIGHT.dx, entry.sprite.y + LIGHT.dy);
      entry.shadow.visible = entry.sprite.visible && entry.sprite.renderable;
    }
  }

  private updateWorkstations(): void {
    for (const [id, visuals] of this.deskVisuals) {
      const sprite = this.sprites.get(id);
      const seated = !!visuals.seated && !!sprite?.visible && sprite.isWorkingAtDesk(visuals.seat);
      if (visuals.seated) {
        visuals.seated.visible = seated;
        visuals.seated.tint = sprite?.presentationTint ?? 0xffffff;
      }
      visuals.desk.visible = !seated;
      if (visuals.chair) visuals.chair.visible = !seated;
      if (visuals.chairShadow) visuals.chairShadow.visible = !seated;
      // Labels live in signLayer and remain visible when the standing actor is hidden.
      if (sprite) sprite.renderable = !seated;
      // Reuse the existing desk contact shadow for both presentations.
    }
  }

  private drawLighting(): void {
    this.lampPools.length = 0;
    this.windowPools.length = 0;
    for (const child of this.lightLayer.removeChildren()) child.destroy({ children: true });
    // The same projected corners as the foundation, plus the back walls.
    const top = isoToScreen(-1, -1), left = isoToScreen(-1, SIZE - 1);
    const right = isoToScreen(SIZE - 1, -1), front = isoToScreen(SIZE - 1, SIZE - 1);
    const outline = [top.x, top.y - wallHeight, right.x, right.y - wallHeight, right.x, right.y,
      front.x, front.y, left.x, left.y, left.x, left.y - wallHeight];
    const tint = new Graphics().poly(outline).fill({ color: ambient.tint, alpha: ambient.tintAlpha });
    tint.blendMode = "multiply";
    this.lightLayer.addChild(tint);
    const pools = new Container();
    const mask = new Graphics().poly(outline).fill(0xffffff);
    pools.mask = mask;
    this.lightLayer.addChild(pools, mask);
    // Three discrete bands preserve the pixel-art lighting vocabulary without filters.
    const vignette = new Graphics();
    for (const corner of [top, left, right, front]) {
      for (let band = 3; band >= 1; band--) {
        vignette.ellipse(corner.x, corner.y, 96 * band, 48 * band)
          .fill({ color: ambient.vignette, alpha: ambient.vignetteAlpha / (band * 3) });
      }
    }
    vignette.blendMode = "multiply";
    pools.addChild(vignette);
    for (const light of [...ambient.lamps, ...ambient.windows]) {
      const point = isoToScreen(light.col, light.row);
      const window = ambient.windows.some((patch) => patch === light);
      const pool = new Graphics();
      for (let band = 3; band >= 1; band--) {
        const radius = light.radius * band / 3;
        pool.ellipse(point.x, point.y, radius, radius * (window ? 0.3 : 0.5))
          .fill({ color: light.color, alpha: light.alpha * 2 / (band * 3) });
      }
      // Leave alpha headroom for both halves of the pulse; fills compensate at rest.
      pool.alpha = 0.5;
      pool.blendMode = "add";
      pools.addChild(pool);
      (window ? this.windowPools : this.lampPools).push(pool);
    }
  }

  private tickAmbient(deltaMS: number): void {
    if (document.hidden) return;
    if (this.reduced) {
      this.updateAmbient(true);
      return;
    }
    this.ambientTime += Math.min(deltaMS, 50) / 1000;
    this.updateAmbient(false);
  }

  private updateAmbient(neutral: boolean): void {
    const t = this.ambientTime;
    const frame = Math.min(239, Math.floor((t % STEAM_PERIOD) * 100));
    for (let i = 0; i < this.steam.length; i++) {
      const entry = this.steam[i];
      const sample = entry.frames[frame];
      entry.graphic.position.set(entry.x + (neutral ? 0 : sample.dx), entry.y + (neutral ? 0 : sample.dy));
      entry.graphic.alpha = neutral ? 0 : sample.alpha;
      entry.graphic.scale.set(neutral ? 1 : sample.scale);
    }
    for (let i = 0; i < this.arcadeScreens.length; i++) {
      this.arcadeScreens[i].alpha = neutral ? 0.1 : 0.07 + arcadeFlicker(t) * 0.06;
    }
    for (let i = 0; i < this.foliage.length; i++) {
      this.foliage[i].rotation = neutral ? 0 : plantSway(t, i * 1.7);
    }
    for (let i = 0; i < this.lampPools.length; i++) {
      this.lampPools[i].alpha = 0.5 * (neutral ? 1 : lampPulse(t, i * 1.9));
    }
    for (let i = 0; i < this.windowPools.length; i++) {
      this.windowPools[i].alpha = 0.5 * (neutral ? 1 : windowDrift(t, i * 2.1));
    }
  }
}
