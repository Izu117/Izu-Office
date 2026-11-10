import { windowSlots } from "./layout.ts";

export const LIGHT = { dx: 6, dy: 3 } as const;
export const SHADOW_COLOR = 0x2b1d17;

const shadows = {
  agent: { rx: 22, ry: 9, alpha: 0.30 },
  desk: { rx: 57.2, ry: 19.8, alpha: 0.28 },
  prop: { rx: 37, ry: 12, alpha: 0.26 },
  plant: { rx: 27, ry: 10, alpha: 0.24 },
  sign: { rx: 35, ry: 8, alpha: 0.32 },
} as const;

export type ShadowKind = keyof typeof shadows;
export function contactShadow(kind: ShadowKind) { return shadows[kind]; }

export const ambient = {
  tint: 0xfff1d6, tintAlpha: 0.10,
  vignette: 0x3a2f4a, vignetteAlpha: 0.16,
  lamps: [
    { col: 12, row: 2, color: 0xffcf88, radius: 112, alpha: 0.12 },
    { col: 8, row: 5, color: 0xffd6a0, radius: 88, alpha: 0.08 },
    { col: 0, row: 5, color: 0xffdba6, radius: 96, alpha: 0.09 },
  ],
  windows: windowSlots.map(({ wall, col, row }) => ({
    col: col + (wall === "left" ? 1.5 : 0),
    row: row + (wall === "right" ? 1.5 : 0),
    color: 0xffe6b8, radius: 110, alpha: 0.10,
  })),
} as const;
