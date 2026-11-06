import { agents } from "./demo.ts";

export const SIZE = 13;
export const grid = (coordinates: readonly [number, number]) => ({
  col: coordinates[0],
  row: coordinates[1],
});

export function floorTheme(col: number, row: number) {
  if (col === 6 || row === 6 || col === 0 || row === 0 || col === 12 || row === 12) {
    return { type: "floor_tile", tint: 0x58637c };
  }
  if (col > 6 && row < 6) return { type: "floor_wood", tint: 0xaf7969 };
  if (col < 6 && row > 6) return { type: "floor_tile", tint: 0x548d8c };
  if (col > 6 && row > 6) return { type: "floor_carpet", tint: 0xcbabed };
  return { type: "floor_carpet", tint: 0x9ba3b5 };
}

export const furniture = [
  [1, 1, "bookshelf"], [4, 1, "plant_large"], [1, 4, "sofa_2seat"], [2, 4, "coffee_machine"],
  [7, 1, "plant_small"], [8, 1, "whiteboard"], [12, 2, "lamp_floor"], [11, 5, "plant_large"],
  [1, 7, "plant_small"], [4, 7, "whiteboard"], [1, 10, "bookshelf"], [5, 11, "plant_small"],
  [7, 7, "plant_small"], [8, 7, "whiteboard"], [11, 8, "desk_standing"], [11, 11, "plant_large"],
  [12, 6, "water_cooler"], [6, 12, "plant_small"],
] as const;

export const desks = agents.map((agent) => ({
  agentId: agent.id,
  position: grid(agent.desk),
  isOccupied: true,
}));

export const walkableGrid = Array.from({ length: SIZE }, () => Array<boolean>(SIZE).fill(true));
for (const [col, row] of furniture) walkableGrid[row][col] = false;
