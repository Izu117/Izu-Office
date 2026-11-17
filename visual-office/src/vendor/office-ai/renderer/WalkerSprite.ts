import { Rectangle, Sprite, Texture } from "pixi.js";
import { frameAt, walkFacing } from "../../../scene-v2";

export interface WalkCharacter {
  front: string;
  back: string | null;
  frames: 4;
  cell: [number, number];
  backCell?: [number, number];
  scale: number;
  /** Cell to hold when standing, per strip (the one with the feet closest together). Default 1. */
  stand?: { front: number; back: number };
  /** Cells where the front and back views have matching foot positions: the view may change there. */
  plant?: number[];
  /** Optional single-cell standing texture for the back view (same size as backCell), used by hold() instead of a stride cell. */
  idleBack?: string;
}

const SHORT_TURN_PX = 8;
/** A pending view change is applied after this long even if no matching cell came up (two cells). */
const PLANT_WAIT_MS = 250;
/** A new heading within this angle of the one that set the current look keeps the look (small waypoint wobble). */
const SAME_HEADING_RAD = 0.35;
/** Mostly-horizontal motion (|dy| below this fraction of |dx|) never swaps front/back art by itself. */
const STRIP_DEADBAND = 0.5;

/** A single sprite with prebuilt strip frames; the owning scene drives its clock. */
export class WalkerSprite extends Sprite {
  private readonly frontFrames: Texture[];
  private readonly backFrames: Texture[];
  private frames: Texture[];
  private strip: "front" | "back" = "front";
  private faced = false;
  private heading = 0;
  private walking = false;
  private lastElapsed = 0;
  private pending?: { strip: "front" | "back"; mirror: boolean; at: number };
  private readonly idleBack?: Texture;
  private readonly standCell: { front: number; back: number };
  private readonly plantCells: readonly number[];
  private readonly renderScale: number;

  constructor(character: WalkCharacter, front: Texture, back?: Texture, idleBack?: Texture) {
    const makeFrames = (texture: Texture, cell: [number, number]): Texture[] => {
      if (character.frames !== 4 || !Array.isArray(cell) || cell.length !== 2
        || !cell.every((size) => Number.isInteger(size) && size > 0)
        || texture.width !== cell[0] * 4 || texture.height !== cell[1]) {
        throw new Error("Invalid walk strip dimensions");
      }
      texture.source.scaleMode = "linear";
      return Array.from({ length: 4 }, (_, index) => new Texture({
        source: texture.source, frame: new Rectangle(index * cell[0], 0, cell[0], cell[1]),
      }));
    };
    if (!Number.isFinite(character.scale) || character.scale <= 0) throw new Error("Invalid walk scale");
    const frontFrames = makeFrames(front, character.cell);
    super(frontFrames[1]);
    this.frontFrames = frontFrames;
    this.backFrames = back ? makeFrames(back, character.backCell ?? character.cell) : frontFrames;
    this.frames = frontFrames;
    this.renderScale = character.scale;
    const backCell = character.backCell ?? character.cell;
    if (idleBack && back && idleBack.width === backCell[0] && idleBack.height === backCell[1]) {
      idleBack.source.scaleMode = "linear";
      this.idleBack = idleBack;
    }
    const cellOk = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 4;
    this.standCell = character.stand && cellOk(character.stand.front) && cellOk(character.stand.back) ? character.stand : { front: 1, back: 1 };
    this.plantCells = Array.isArray(character.plant) && character.plant.length && character.plant.every(cellOk) ? character.plant : [0, 1, 2, 3];
    this.anchor.set(0.5, 1);
    const width = Math.max(character.cell[0], (character.backCell ?? character.cell)[0]);
    const height = Math.max(character.cell[1], (character.backCell ?? character.cell)[1]);
    this.hitArea = new Rectangle(-width / 2, -height, width, height);
    this.stand();
  }

  /** Shared by staff, workers and the visitor. A genuinely new direction applies at once (a reversal is immediate);
   *  turns shorter than SHORT_TURN_PX, headings within SAME_HEADING_RAD of the current one, and mostly-horizontal
   *  drift across the front/back boundary keep the current art, so small waypoint changes never flicker the figure.
   *  Near-vertical drift keeps the mirror while the strip stays the same. */
  face(dx: number, dy: number, force = false): void {
    if (!force && this.faced) {
      if (Math.hypot(dx, dy) < SHORT_TURN_PX) return;
      const turn = Math.abs(Math.atan2(dy, dx) - this.heading);
      if (Math.min(turn, 2 * Math.PI - turn) < SAME_HEADING_RAD) return;
    }
    let facing: { readonly strip: "front" | "back"; readonly mirror: boolean } = walkFacing(dx, dy);
    if (!force && this.faced && facing.strip !== this.strip && Math.abs(dy) < Math.abs(dx) * STRIP_DEADBAND) {
      facing = { strip: this.strip, mirror: this.strip === "front" ? dx < 0 : dx > 0 };
    }
    const keepMirror = !force && this.faced && facing.strip === this.strip && Math.abs(dx) < Math.abs(dy) * 0.25;
    const mirror = keepMirror ? this.scale.x < 0 : facing.mirror;
    const heading = Math.atan2(dy, dx);
    if (!force && this.faced && this.walking && facing.strip !== this.strip) {
      // A view change while walking waits for a cell where both views plant the foot alike (at most PLANT_WAIT_MS);
      // the travel direction itself changes at once and the step phase carries through the turn.
      this.pending = { strip: facing.strip, mirror, at: this.lastElapsed };
      this.heading = heading;
      return;
    }
    this.pending = undefined;
    this.apply(facing.strip, mirror);
    this.faced = true;
    this.heading = heading;
  }

  private apply(strip: "front" | "back", mirror: boolean): void {
    this.strip = strip;
    this.frames = strip === "back" ? this.backFrames : this.frontFrames;
    this.scale.set((mirror ? -1 : 1) * this.renderScale, this.renderScale);
  }

  step(elapsedMs: number): void {
    this.walking = true;
    this.lastElapsed = elapsedMs;
    const cell = frameAt(elapsedMs);
    const wait = this.pending ? elapsedMs - this.pending.at : 0;
    if (this.pending && (this.plantCells.includes(cell) || wait >= PLANT_WAIT_MS)) {
      this.apply(this.pending.strip, this.pending.mirror);
      this.pending = undefined;
    }
    this.texture = this.frames[cell];
  }

  /** Walk clock that starts a stride on this strip's standing cell, so the first step does not pop. */
  standMs(): number { return this.standCell[this.strip] * 125; }

  /** Stand still on the current strip and mirror, on the cell where the feet are planted together. */
  hold(): void {
    if (this.pending) { this.apply(this.pending.strip, this.pending.mirror); this.pending = undefined; }
    this.walking = false;
    this.texture = this.strip === "back" && this.idleBack ? this.idleBack : this.frames[this.standCell[this.strip]];
  }

  stand(): void {
    this.faced = false;
    this.walking = false;
    this.pending = undefined;
    this.strip = "front";
    this.frames = this.frontFrames;
    this.texture = this.frontFrames[this.standCell.front];
    this.scale.set(this.renderScale);
  }

  destroyFrames(): void {
    for (const frame of this.frontFrames) frame.destroy(false);
    if (this.backFrames !== this.frontFrames) for (const frame of this.backFrames) frame.destroy(false);
  }
}
