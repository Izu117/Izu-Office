import { agents } from "./demo.ts";
import { isoToScreen } from "./vendor/office-ai/renderer/utils/isometric.ts";

export const SIZE = 13;
export const wallHeight = 88;
export const windowSlots = (["left", "right"] as const).flatMap((wall) =>
  [2.5 / SIZE, 6.5 / SIZE, 10.5 / SIZE].map((t) => {
    const col = wall === "left" ? -1 : -1 + SIZE * t;
    const row = wall === "left" ? -1 + SIZE * t : -1;
    const base = isoToScreen(col, row);
    return { wall, t, file: `window_${wall}.png`, col, row, x: base.x, y: base.y - 0.55 * wallHeight };
  }));
export const grid = (coordinates: readonly [number, number]) => ({
  col: coordinates[0],
  row: coordinates[1],
});

export function floorTheme(col: number, row: number) {
  // Hash-shuffled 2x2 blocks prevent long identical runs without repeating stripes.
  let hash = Math.imul(Math.floor(col / 2), 374761393) ^ Math.imul(Math.floor(row / 2), 668265263);
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
  hash ^= hash >>> 16;
  const variants = ["a", "b", "c", "d"];
  for (let index = 3; index > 0; index--) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
    const other = (hash >>> 0) % (index + 1);
    [variants[index], variants[other]] = [variants[other], variants[index]];
  }
  return { type: `floor_oak_${variants[(col & 1) + (row & 1) * 2]}`, alpha: 1 };
}

export const floorBacking = 0xe8d8bb;

export const roomAccent = { lora: 0xb89be0, hoc: 0x6fcf9a, auto: 0xf2a36b } as const;

export function accentForAgent(id: string, room: string): number | null {
  if (id !== "sol-lab" && id !== "sol-web" && id !== "sol-game") return null;
  return Object.hasOwn(roomAccent, room) ? roomAccent[room as keyof typeof roomAccent] : null;
}

// Each six-tile textile holds the desk fronts and their rear chairs, off both aisles.
export const rugs = [
  { room: "lora", col: 8, row: 7, cols: 3, rows: 2, tint: 0xab98b6 },
  { room: "hoc", col: 2, row: 7, cols: 3, rows: 2, tint: 0x96ae88 },
  { room: "auto", col: 8, row: 1, cols: 3, rows: 2, tint: 0xc69d7e },
] as const;

export function rugTiles(rug: { room: string; col: number; row: number; cols: number; rows: number }) {
  return Array.from({ length: rug.cols * rug.rows }, (_, index) => {
    const u = index % rug.cols, v = Math.floor(index / rug.cols);
    const minCol = u === 0, maxCol = u === rug.cols - 1;
    const minRow = v === 0, maxRow = v === rug.rows - 1;
    const piece = minCol && minRow ? "round_n" : maxCol && minRow ? "round_e"
      : maxCol && maxRow ? "round_s" : minCol && maxRow ? "round_w"
      : minCol ? "edge_nw" : maxCol ? "edge_se"
      : minRow ? "edge_ne" : maxRow ? "edge_sw" : "center";
    return { col: rug.col + u, row: rug.row + v, frame: `rug_${rug.room}_${piece}` };
  });
}

export function overviewCamera(width: number, height: number, bounds: { x: number; y: number; width: number; height: number }) {
  if (width < 560) {
    return { zoom: Math.min((width - 22) / (SIZE * 128), (height - 40) / (SIZE * 64 + 105), 0.85),
      center: { col: 5.35, row: 5.35 } };
  }
  const zoom = Math.max(0.18, Math.min((width - 24) / bounds.width, (height - 24) / bounds.height, 1.1));
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  return { zoom, center: { col: x / 128 + y / 64, row: y / 64 - x / 128 } };
}

// Raised above the coordinator's crown, still aligned with its desk corner.
export const coordinatorSign = { col: 0, row: -2.3, scale: 1.15, standHeight: 120 };

// Station-only offsets keep the shared pool's text in clear space beside its seats.
export const poolLabelOffsets: Record<string, { x: number; y: number }> = {
  "deepseek-01": { x: 0, y: 40 },
  "deepseek-02": { x: -64, y: 40 },
  "deepseek-03": { x: 128, y: -80 },
  "deepseek-04": { x: 224, y: -40 },
  "deepseek-05": { x: -128, y: 0 },
  "deepseek-06": { x: 192, y: -80 },
  "deepseek-07": { x: 0, y: 40 },
  "deepseek-08": { x: 0, y: 72 },
};

// Outside the floor footprint: signs cannot cover a desk or a walking character.
export const roomSigns = [
  { room: "auto", col: 13.9, row: 3.5, label: "03  /  AUTO", color: 0x86472c },
  { room: "hoc", col: 3.5, row: 13.9, label: "02  /  HỐC LIST", color: 0x315f4c },
  { room: "lora", col: 10, row: 13.9, label: "01  /  LoRA", color: 0x635075 },
] as const;

// Footprint pivots measured from the retained SCENE-1 original, after trim.
export const scene1Assets = [
  { kind: "scene1_desk", file: "scene1-desk.png", anchor: [205 / 309, 307 / 316] },
  { kind: "scene1_sofa", file: "scene1-sofa.png", anchor: [153 / 302, 281 / 286] },
  { kind: "scene1_coffee", file: "scene1-coffee.png", anchor: [125 / 248, 304 / 309] },
] as const;

// Mirrored from public/static/props/props.json; props.test.mjs checks parity.
export const propAssets = [
  { kind: "prop_bookshelf", file: "bookshelf.png", anchor: [0.5, 0.9067] },
  { kind: "prop_plant_large", file: "plant_large.png", anchor: [0.5, 0.9067] },
  { kind: "prop_floor_lamp", file: "floor_lamp.png", anchor: [0.5, 0.9459] },
  { kind: "prop_water_cooler", file: "water_cooler.png", anchor: [0.5, 0.904] },
  { kind: "prop_sofa", file: "sofa.png", anchor: [0.5, 0.89] },
  { kind: "prop_coffee_bar", file: "coffee_bar.png", anchor: [0.5, 0.9013] },
  { kind: "prop_server_rack_row", file: "server_rack_row.png", anchor: [0.5, 0.8947] },
  { kind: "prop_arcade", file: "arcade.png", anchor: [0.5, 0.92] },
] as const;

export const steamOrigin = { fx: 0.30, fy: 0.06 };
export const arcadeScreenRect = { fx: 0.30, fy: 0.30, fw: 0.38, fh: 0.22 };

export const furniture = [
  [1, 1, "prop_bookshelf"], [4, 1, "prop_plant_large"], [1, 4, "prop_sofa"], [0, 5, "prop_coffee_bar"],
  [7, 1, "plant_small"], [12, 2, "prop_floor_lamp"], [11, 5, "prop_plant_large"], [8, 5, "prop_arcade"],
  [1, 7, "plant_small"], [1, 10, "prop_bookshelf"], [5, 11, "plant_small"], [1, 11, "swatches"],
  [7, 7, "plant_small"], [11, 8, "prop_server_rack_row"], [11, 12, "prop_plant_large"],
  [12, 6, "prop_water_cooler"], [6, 12, "plant_small"],
] as const;

export const idleZones = [
  { id: "coffee", position: { col: 0, row: 6 }, activity: "coffee" },
  { id: "lounge", position: { col: 1, row: 5 }, activity: "sitting" },
  { id: "arcade", position: { col: 8, row: 6 }, activity: "gaming" },
  { id: "meeting", position: { col: 6, row: 4 }, activity: "chatting" },
  { id: "phone", position: { col: 4, row: 5 }, activity: "phone" },
] as const;

export const desks = agents.map((agent) => ({
  agentId: agent.id,
  position: grid(agent.desk),
  isOccupied: true,
}));

// Rear approaches sort before the desktop. Tight pool slots stand beside it instead;
// all points stay on the grid, clear of furniture, other desks and the inner cross aisle.
export function deskApproach(desk: { col: number; row: number }) {
  const { col, row } = desk;
  if (col === 7 && row === 9) return { col, row: 11 };
  if (col === 4 && row === 12) return { col: 2, row };
  if (col === 2 && row === 5) return { col, row: row - 2 };
  if ((col === 3 && row === 4) || (col === 10 && (row === 3 || row === 7))) {
    return { col: col + 2, row };
  }
  return row === 0 ? { col: col - 1, row } : { col, row: row - 1 };
}

export const deskDepth = ({ col, row }: { col: number; row: number }) => col + row + 0.12;

export const walkableGrid = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(true));
for (const [col, row] of furniture) walkableGrid[row][col] = false;
