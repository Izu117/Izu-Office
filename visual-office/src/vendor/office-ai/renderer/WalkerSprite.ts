import { Rectangle, Sprite, Texture } from "pixi.js";
import { frameAt, walkFacing } from "../../../scene-v2";

export interface WalkCharacter {
  front: string;
  back: string | null;
  frames: 4;
  cell: [number, number];
  backCell?: [number, number];
  scale: number;
}

/** A single sprite with prebuilt strip frames; the owning scene drives its clock. */
export class WalkerSprite extends Sprite {
  private readonly frontFrames: Texture[];
  private readonly backFrames: Texture[];
  private frames: Texture[];
  private readonly renderScale: number;

  constructor(character: WalkCharacter, front: Texture, back?: Texture) {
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
    this.anchor.set(0.5, 1);
    const width = Math.max(character.cell[0], (character.backCell ?? character.cell)[0]);
    const height = Math.max(character.cell[1], (character.backCell ?? character.cell)[1]);
    this.hitArea = new Rectangle(-width / 2, -height, width, height);
    this.stand();
  }

  face(dx: number, dy: number): void {
    const facing = walkFacing(dx, dy);
    this.frames = facing.strip === "back" ? this.backFrames : this.frontFrames;
    this.scale.set((facing.mirror ? -1 : 1) * this.renderScale, this.renderScale);
  }

  step(elapsedMs: number): void { this.texture = this.frames[frameAt(elapsedMs)]; }

  /** Stand still on the current strip and mirror (frame 1), e.g. on arrival facing someone. */
  hold(): void { this.texture = this.frames[1]; }

  stand(): void {
    this.frames = this.frontFrames;
    this.texture = this.frontFrames[1];
    this.scale.set(this.renderScale);
  }

  destroyFrames(): void {
    for (const frame of this.frontFrames) frame.destroy(false);
    if (this.backFrames !== this.frontFrames) for (const frame of this.backFrames) frame.destroy(false);
  }
}
