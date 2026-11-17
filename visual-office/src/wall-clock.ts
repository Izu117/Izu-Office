// Pixel-art wall clock for Scene V2. Pure time and geometry helpers (no DOM, no Pixi) so tests can call them directly.
/** Backdrop-space placement of the plate in the 1376x768 room; the wall runs +0.33 y per x (down to the right). */
export const CLOCK = {
  x: 700, y: 56, width: 58, height: 22, slope: 0.33,
  plate: 0x1b1b24, frame: 0x5b4a3a, lit: 0xffb347, unlit: 0x3a2410,
} as const;

// GMT+7: Vietnam has no DST, so one fixed zone is enough for both the clock and the lighting.
const WALL_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

/** Minutes of the wall day (0..1439) in Asia/Bangkok, independent of the machine's time zone. */
export function bangkokMinutes(now: Date): number {
  const parts = WALL_CLOCK.formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

/** `HH:MM` for a minute of the day (24 h, zero padded); midnight is 00:00, never 24:00. */
export function formatMinutes(minutes: number): string {
  const total = ((Math.floor(minutes) % 1440) + 1440) % 1440;
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

/** `HH:MM` wall time in GMT+7 for an instant. */
export function formatClock(now: Date): string {
  return formatMinutes(bangkokMinutes(now));
}

export type Segment = "a" | "b" | "c" | "d" | "e" | "f" | "g";
export const SEGMENTS: readonly Segment[] = ["a", "b", "c", "d", "e", "f", "g"];

/** Lit segments per digit, 0-9 (classic 7-segment map). */
export const DIGIT_SEGMENTS: readonly (readonly Segment[])[] = [
  ["a", "b", "c", "d", "e", "f"], // 0
  ["b", "c"], // 1
  ["a", "b", "d", "e", "g"], // 2
  ["a", "b", "c", "d", "g"], // 3
  ["b", "c", "f", "g"], // 4
  ["a", "c", "d", "f", "g"], // 5
  ["a", "c", "d", "e", "f", "g"], // 6
  ["a", "b", "c"], // 7
  ["a", "b", "c", "d", "e", "f", "g"], // 8
  ["a", "b", "c", "d", "f", "g"], // 9
];

// Segment rectangles inside a 10x16 digit cell: 2 px strokes with 1 px corner gaps.
const SEGMENT_BOXES: Record<Segment, readonly [number, number, number, number]> = {
  a: [2, 0, 6, 2],
  b: [8, 2, 2, 5],
  c: [8, 9, 2, 5],
  d: [2, 14, 6, 2],
  e: [0, 9, 2, 5],
  f: [0, 2, 2, 5],
  g: [2, 7, 6, 2],
};
// Top-left of each digit cell in plate-local coordinates (HH:MM with a 2 px colon at the centre).
const DIGIT_ORIGINS: readonly (readonly [number, number])[] = [[-25, -8], [-14, -8], [4, -8], [15, -8]];

type Point = readonly [number, number];

/** Plate-local point -> backdrop point, sheared onto the wall. */
const skew = (x: number, y: number): Point => [CLOCK.x + x, CLOCK.y + y + CLOCK.slope * x];

const corners = (x: number, y: number, width: number, height: number): number[] =>
  [skew(x, y), skew(x + width, y), skew(x + width, y + height), skew(x, y + height)].flat();

export interface ClockPlate {
  /** Outer frame polygon (backdrop coords). */
  frame: number[];
  /** Dark plate inside the 1 px frame. */
  panel: number[];
  /** Per digit slot, the polygon of every segment in backdrop coords. */
  digits: Record<Segment, number[]>[];
  /** The two colon dots. */
  colon: number[][];
}

/** Static geometry of the display: dark plate, amber segment faces, two colon dots. */
export function clockPlate(): ClockPlate {
  const halfWidth = CLOCK.width / 2, halfHeight = CLOCK.height / 2;
  return {
    frame: corners(-halfWidth, -halfHeight, CLOCK.width, CLOCK.height),
    panel: corners(-halfWidth + 1, -halfHeight + 1, CLOCK.width - 2, CLOCK.height - 2),
    digits: DIGIT_ORIGINS.map(([originX, originY]) => {
      const face = {} as Record<Segment, number[]>;
      for (const segment of SEGMENTS) {
        const [x, y, width, height] = SEGMENT_BOXES[segment];
        face[segment] = corners(originX + x, originY + y, width, height);
      }
      return face;
    }),
    colon: [corners(-1, -4, 2, 2), corners(-1, 2, 2, 2)],
  };
}
