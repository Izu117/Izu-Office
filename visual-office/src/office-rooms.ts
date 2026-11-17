export type RoomPalette = { accent: string; light: string; hair: string; rug: string };
/** `watchKey` is the project key in /__izu/watch. A room without one has no project assigned and never reads activity. */
/** The signature prop drawn for a room. Decoration only: it never reads a signal. */
export type RoomProps = "image-board" | "task-board" | "monitor-bank" | "workshop";
export type RoomConfig = { id: string; name: string; watchKey: string | null; props: RoomProps; palette: RoomPalette };

/** The rooms on the current floor, in reading order. Add or reorder rooms here; layout, drawing, selection and the canvas height follow. */
export const rooms: readonly RoomConfig[] = [
  { id: "lora", name: "LoRA", watchKey: "lora", props: "image-board",
    palette: { accent: "#8063a0", light: "#d0aed9", hair: "#42313f", rug: "#b69bc8" } },
  { id: "hoc", name: "Hốc List", watchKey: "hoc", props: "task-board",
    palette: { accent: "#367568", light: "#98c9a3", hair: "#3b3633", rug: "#95b49d" } },
  { id: "auto", name: "Auto", watchKey: "auto", props: "monitor-bank",
    palette: { accent: "#af6c42", light: "#f2ba76", hair: "#53382f", rug: "#d4a477" } },
  { id: "unassigned", name: "Xưởng thử nghiệm", watchKey: null, props: "workshop",
    palette: { accent: "#4d719d", light: "#a3c5e1", hair: "#273e56", rug: "#a1b4ca" } },
];

/** Watch keys the snapshot must contain, one per assigned room. */
export const watchKeys: readonly string[] = rooms.flatMap((room) => room.watchKey ? [room.watchKey] : []);

export const ROOM_WIDTH = 224;
export const ROOM_HEIGHT = 120;
export const CORRIDOR_HEIGHT = 15;
const COLUMNS = 2;
const MARGIN_X = 18;
const MARGIN_TOP = 20;
const MARGIN_BOTTOM = 21;
const GAP_X = 28;
const GAP_Y = 31;

export type RoomSlot = { id: string; x: number; y: number };
export type FloorPlan = {
  width: number;
  height: number;
  rooms: RoomSlot[];
  /** Top edge of the horizontal walkway in every gap between two rows. */
  hallways: number[];
  /** Left edge of the vertical walkway between the two columns. */
  aisleX: number;
};

/** Positions and canvas size follow from the room list alone: two columns, as many rows as needed. */
export function planFloor(list: readonly { id: string }[]): FloorPlan {
  const rows = Math.max(1, Math.ceil(list.length / COLUMNS));
  return {
    width: MARGIN_X * 2 + COLUMNS * ROOM_WIDTH + (COLUMNS - 1) * GAP_X,
    height: MARGIN_TOP + rows * ROOM_HEIGHT + (rows - 1) * GAP_Y + MARGIN_BOTTOM,
    rooms: list.map((room, index) => ({
      id: room.id,
      x: MARGIN_X + (index % COLUMNS) * (ROOM_WIDTH + GAP_X),
      y: MARGIN_TOP + Math.floor(index / COLUMNS) * (ROOM_HEIGHT + GAP_Y),
    })),
    hallways: Array.from({ length: rows - 1 }, (_, row) =>
      MARGIN_TOP + (row + 1) * ROOM_HEIGHT + row * GAP_Y + (GAP_Y - CORRIDOR_HEIGHT) / 2),
    aisleX: MARGIN_X + ROOM_WIDTH + 3,
  };
}

/** The room whose rectangle contains the canvas point, using the same slots the drawing uses. */
export function roomAt(plan: FloorPlan, x: number, y: number): string | undefined {
  return plan.rooms.find((slot) => x >= slot.x && x < slot.x + ROOM_WIDTH && y >= slot.y && y < slot.y + ROOM_HEIGHT)?.id;
}

/**
 * Whole-number scale for the floor canvas, or 0 when the space is too small for 2x and the canvas should fill its box instead.
 * Both limits are in device pixels, so a result of 3 means every floor pixel covers exactly 3x3 device pixels.
 */
export function pixelScale(plan: Pick<FloorPlan, "width" | "height">, availableWidth: number, availableHeight: number): number {
  const fit = Math.floor(Math.min(availableWidth / plan.width, availableHeight / plan.height));
  return fit >= 2 ? fit : 0;
}
