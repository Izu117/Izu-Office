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
import { desks, floorTheme, furniture, grid, SIZE, walkableGrid } from "../../../layout";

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
  private readonly agentLayer = new Container();
  private readonly signLayer = new Container();
  private readonly deskManager = new DeskManager();
  private readonly pathfinder = new Pathfinder(walkableGrid);
  private readonly sprites = new Map<string, AgentSprite>();
  private readonly agentSheets = new Map<Tier, Spritesheet>();
  private tilesheet!: Spritesheet;
  private camera!: CameraController;
  private container!: HTMLElement;
  private resizeObserver!: ResizeObserver;
  private focusId = "all";
  private selectedId: string | null = null;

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
    this.world.addChild(this.floorLayer, this.agentLayer, this.signLayer);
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
      this.focus(this.focusId);
    });
    this.resizeObserver.observe(container);

    await this.loadAssets();
    this.loadLayout();
    for (const agent of agents) this.addAgent(agent);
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
    const overview = Math.min((width - 28) / (SIZE * 128), (height - 55) / (SIZE * 64 + 70), 0.72);
    const zoom = room ? Math.min(overview * (width < 560 ? 2 : 1.54), 1.08) : overview;
    const center = room?.focus ?? { col: 5.8, row: 5.8 };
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
    const agent = agents.find((item) => item.id === id);
    const sprite = this.sprites.get(id);
    if (!agent || !sprite) return;

    sprite.cancelWalk();
    const position = sprite.getGridPosition();
    const rest = grid(agent.rest);
    const seat = this.seat(agent);
    const atRest = position.col === rest.col && position.row === rest.row;
    const target = state === "walking" ? (atRest ? seat : rest) : state === "idle" ? rest : seat;
    const finalState = state === "walking" ? "idle" : state;
    const arrive = () => {
      sprite.snapToGrid(target, tileCenter);
      sprite.setState(poses[finalState]);
      this.onState(id, finalState);
    };
    const path = this.pathfinder.findPath(position, target);
    if (!path.length) {
      if (position.col === target.col && position.row === target.row) arrive();
      return;
    }
    sprite.setState(poses.walking);
    this.onState(id, "walking");
    sprite.walkAlongPath(path, arrive);
  }

  private getAgentAtPosition(screenX: number, screenY: number): string | null {
    const worldX = (screenX - this.world.x) / this.world.scale.x;
    const worldY = (screenY - this.world.y) / this.world.scale.y;
    let closest: string | null = null;
    let closestDistance = 42;
    for (const [id, sprite] of this.sprites) {
      const distance = Math.hypot(sprite.x - worldX, sprite.y - 24 - worldY);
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
      const sheet = await this.loadSpritesheetFromUrl(`${root}sprites/agents/${tier}.json`);
      this.agentSheets.set(tier, sheet);
    }));
    this.tilesheet = await this.loadSpritesheetFromUrl(root + "tiles/office-tileset.json");
  }

  private loadLayout(): void {
    this.drawFoundation();
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const { type, tint } = floorTheme(col, row);
        const tile = this.createTileSprite(type, col, row);
        tile.tint = tint;
        this.floorLayer.addChild(tile);
      }
    }

    this.deskManager.loadDesks(desks, 1);
    this.pathfinder.setDeskPositions(this.deskManager.getAllDeskPositions());
    for (const [col, row, kind] of furniture) {
      if (kind !== "whiteboard") this.placeProp(kind, col, row);
    }
    for (const desk of desks) {
      const { col, row } = desk.position;
      this.placeProp(desk.agentId === "claude" ? "desk_lead" : "desk_standard", col, row);
      this.placeProp("chair_s", col, row + 1, -0.2);
    }

    this.drawBackWalls();
    this.board(8, 1, "TIẾN ĐỘ", "02 / 03", 0xffae83);
    this.board(4, 7, "NHIỆM VỤ", "01 REVIEW", 0x68e4c3);
    this.board(8, 7, "BENCHMARK", "HIMOE OFF", 0xc7baff);
    this.sign(3.1, 0.7, "ĐIỀU PHỐI", 0xffd594);
    this.sign(10.2, 4.7, "01  /  COTK", 0xffae83);
    this.sign(3.0, 11.3, "02  /  HỐC LIST", 0x68e4c3);
    this.sign(8.5, 10.7, "03  /  AI TRAINER", 0xc7baff);
  }

  private createTileSprite(kind: string, col: number, row: number): Sprite {
    const screen = isoToScreen(col, row);
    const sprite = new Sprite(this.tilesheet.textures[kind]);
    sprite.anchor.set(0.5, 1);
    sprite.position.set(screen.x, screen.y);
    sprite.zIndex = col + row;
    return sprite;
  }

  private placeProp(kind: string, col: number, row: number, depthOffset = 0.1): void {
    const sprite = this.createTileSprite(kind, col, row);
    sprite.zIndex += depthOffset;
    this.agentLayer.addChild(sprite);
  }

  private drawFoundation(): void {
    const edge = SIZE - 1;
    const left = isoToScreen(-1, edge);
    const right = isoToScreen(edge, -1);
    const front = isoToScreen(edge, edge);
    const top = isoToScreen(-1, -1);
    const slab = new Graphics();
    slab.poly([left.x, left.y, front.x, front.y, front.x, front.y + 29, left.x, left.y + 29])
      .fill(0x1a233e);
    slab.poly([front.x, front.y, right.x, right.y, right.x, right.y + 29, front.x, front.y + 29])
      .fill(0x293557);
    this.floorLayer.addChild(slab);
    this.signLayer.addChild(new Graphics()
      .poly([top.x, top.y, right.x, right.y, front.x, front.y, left.x, left.y])
      .stroke({ color: 0x8291b1, alpha: 0.65, width: 3 }));
  }

  private drawBackWalls(): void {
    const edge = SIZE - 1;
    const top = isoToScreen(-1, -1);
    const left = isoToScreen(-1, edge);
    const right = isoToScreen(edge, -1);
    const wall = new Graphics();
    for (const [end, color] of [[left, 0x343d57], [right, 0x46516d]] as const) {
      wall.poly([top.x, top.y, end.x, end.y, end.x, end.y - 44, top.x, top.y - 44])
        .fill(color).stroke({ color: 0x697491, width: 2 });
      for (let i = 1; i < SIZE; i++) {
        const x = end.x * i / SIZE;
        const y = top.y + (end.y - top.y) * i / SIZE;
        wall.moveTo(x, y - 44).lineTo(x, y).stroke({ color: 0x72819d, alpha: 0.32, width: 2 });
      }
    }
    this.floorLayer.addChild(wall);
  }

  private board(col: number, row: number, label: string, value: string, color: number): void {
    const { x, y } = isoToScreen(col, row);
    const frame = new Container();
    frame.position.set(x, y - 38);
    frame.zIndex = col + row + 0.2;
    frame.addChild(new Graphics()
      .ellipse(0, 4, 35, 8).fill({ color: 0x101421, alpha: 0.58 })
      .rect(-4, -15, 8, 20).fill(0x8491ad)
      .roundRect(-52, -67, 104, 55, 6).fill(0x202841)
      .stroke({ color, alpha: 0.75, width: 2 })
      .rect(-45, -61, 90, 43).fill(0x131b31));
    for (const [line, top, size] of [[label, -57, 13], [value, -39, 16]] as const) {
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

  private sign(col: number, row: number, label: string, color: number, dx = 0, dy = 0, size = 23): void {
    const point = isoToScreen(col, row);
    const text = new Text({
      text: label,
      style: { fill: color, fontSize: size, fontFamily: "Consolas, monospace", fontWeight: "700", letterSpacing: 1 },
    });
    text.anchor.set(0.5);
    text.resolution = 2;
    const badge = new Container();
    badge.position.set(point.x + dx, point.y + dy);
    badge.addChild(
      new Graphics().roundRect(-text.width / 2 - 13, -size * 0.74, text.width + 26, size * 1.48, 7)
        .fill(0x172039).stroke({ color, alpha: 0.6, width: 2 }),
      text,
    );
    this.signLayer.addChild(badge);
  }

  private seat(agent: DemoAgent): GridPosition {
    const desk = this.deskManager.assignDesk(agent.id, agent.tier);
    return { col: desk.col, row: desk.row + 1 };
  }

  private addAgent(agent: DemoAgent): void {
    const record: AgentState = {
      id: agent.id, name: agent.short, pid: null, model: agent.name, tier: agent.tier,
      role: agent.role, status: poses[agent.state], idleLocation: "desk", currentTask: agent.task,
      tokensIn: 0, tokensOut: 0, subAgents: [], startedAt: "", lastActivity: "", source: "demo",
    };
    const sprite = new AgentSprite(record, this.agentSheets.get(agent.tier) ?? null);
    this.agentLayer.addChild(sprite);
    this.sprites.set(agent.id, sprite);
    sprite.snapToGrid(agent.state === "idle" ? grid(agent.rest) : this.seat(agent), tileCenter);
    sprite.setState(poses[agent.state]);
  }
}
