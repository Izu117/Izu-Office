/** Geometry of the approved print-studio artwork. Positions are authored in the concept's 1672-px space and mapped to the 2560-wide stage. */
export const STAGE_WIDTH = 2560;
export const STAGE_HEIGHT = 1440;
export const SCENE_TOP = 66;       // header height; the scene band is 2560 x 1296 below it, the strip (78 px) sits under that
export const SCENE_HEIGHT = 1296;
export const STRIP_HEIGHT = 78;
const SCALE = STAGE_WIDTH / 1672;

/** The working-pose overlay's box inside the scene band (pixels of the 2560-wide scene image). */
export const POSE_BOX = { x: 2197, y: 219, w: 182, h: 154 };

export type Point = { x: number; y: number };
const at = (x: number, y: number): Point => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE - SCENE_TOP) });

/** Room-name label, near each room's entrance. */
export const entrances: Record<string, Point> = {
  lora: at(616, 322), hoc: at(1040, 318), auto: at(418, 541), unassigned: at(1180, 541),
};
/** Running badge, beside each watched workstation. Fixed per room: selection never moves it. */
export const badgeAnchors: Record<string, Point> = {
  lora: at(332, 296), hoc: at(1335, 292), auto: at(236, 806),
};
/** Click targets covering each room's floor and walls (not the courtyard or corridor), in concept pixels. */
export const zones: Record<string, { left: number; top: number; right: number; bottom: number }> = {
  lora: { left: 30, top: 65, right: 745, bottom: 385 },
  hoc: { left: 945, top: 65, right: 1640, bottom: 385 },
  auto: { left: 30, top: 500, right: 545, bottom: 850 },
  unassigned: { left: 1045, top: 500, right: 1640, bottom: 850 },
};
export const zoneBox = (id: string) => {
  const zone = zones[id];
  const a = at(zone.left, zone.top), b = at(zone.right, zone.bottom);
  return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
};
