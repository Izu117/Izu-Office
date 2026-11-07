import { agents } from "./demo.ts";

export const SIZE = 13;
export const grid = (coordinates: readonly [number, number]) => ({
  col: coordinates[0],
  row: coordinates[1],
});

export function floorTheme(col: number, row: number) {
  if (col === 6 || row === 6 || col === 0 || row === 0 || col === 12 || row === 12) {
    return { type: "floor_tile", tint: (col + row) % 2 === 0 ? 0xe4edfc : 0xcbdaf2 };
  }
  if (col > 6 && row < 6) return { type: "floor_tile", tint: 0xffb47e };
  if (col < 6 && row > 6) return { type: "floor_tile", tint: 0x79d8b8 };
  if (col > 6 && row > 6) return { type: "floor_tile", tint: 0xb6a1ef };
  return { type: "floor_tile", tint: 0xa4cbff };
}

export const furniture = [
  [1, 1, "bookshelf"], [4, 1, "plant_large"], [1, 4, "sofa_2seat"], [2, 4, "coffee_machine"],
  [7, 1, "plant_small"], [8, 1, "whiteboard"], [12, 2, "lamp_floor"], [11, 5, "plant_large"], [8, 5, "arcade"],
  [1, 7, "plant_small"], [4, 7, "whiteboard"], [1, 10, "bookshelf"], [5, 11, "plant_small"], [1, 11, "swatches"],
  [7, 7, "plant_small"], [8, 7, "whiteboard"], [11, 8, "server"], [11, 12, "plant_large"],
  [12, 6, "water_cooler"], [6, 12, "plant_small"],
] as const;

export const idleZones = [
  { id: "coffee", position: { col: 2, row: 3 }, activity: "coffee" },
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

export const walkableGrid = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(true));
for (const [col, row] of furniture) walkableGrid[row][col] = false;
