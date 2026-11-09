// Pure walk interpolation for AgentSprite.
// No Pixi imports: keeps motion math unit-testable and free of engine state.

export interface WalkPoint {
  x: number;
  y: number;
}

export interface WalkStep {
  /** Feet position after spending at most `budget` pixels of travel. */
  x: number;
  y: number;
  /** Leading waypoints fully reached (and therefore consumed) this step. */
  consumed: number;
  /** Direction of the last segment travelled this step; (0, 0) if stationary. */
  dx: number;
  dy: number;
  /** Horizontal facing after the step: 1 = right, -1 = left. */
  facing: 1 | -1;
  /** True when every waypoint has been consumed. */
  arrived: boolean;
  /** True when the feet actually moved this step. */
  moved: boolean;
}

/** Horizontal deltas at or below this many pixels never flip the facing. */
const FACING_EPSILON_PX = 0.5;

/**
 * Advance along a polyline by `budget` pixels, snapping exactly onto each
 * intermediate waypoint and carrying any unspent budget into the next leg.
 * Facing only changes when a traversed leg has meaningful horizontal motion,
 * so screen-vertical legs (dx === 0) never flip the sprite.
 */
export function advanceWalk(
  position: WalkPoint,
  waypoints: readonly WalkPoint[],
  budget: number,
  facing: 1 | -1,
): WalkStep {
  let x = position.x;
  let y = position.y;
  let remaining = budget > 0 ? budget : 0;
  let consumed = 0;
  let lastDx = 0;
  let lastDy = 0;
  let nextFacing = facing;

  while (consumed < waypoints.length) {
    const target = waypoints[consumed];
    const dx = target.x - x;
    const dy = target.y - y;
    const distance = Math.hypot(dx, dy);

    if (distance > remaining) {
      if (remaining > 0) {
        const ratio = remaining / distance;
        x += dx * ratio;
        y += dy * ratio;
        lastDx = dx;
        lastDy = dy;
        if (Math.abs(dx) > FACING_EPSILON_PX) nextFacing = dx < 0 ? -1 : 1;
      }
      remaining = 0;
      break;
    }

    // Reached the waypoint: snap exactly, spend only the distance covered,
    // and keep the rest of this tick's budget for the next leg.
    if (distance > 0) {
      lastDx = dx;
      lastDy = dy;
      if (Math.abs(dx) > FACING_EPSILON_PX) nextFacing = dx < 0 ? -1 : 1;
    }
    x = target.x;
    y = target.y;
    remaining -= distance;
    consumed += 1;
  }

  return {
    x,
    y,
    consumed,
    dx: lastDx,
    dy: lastDy,
    facing: nextFacing,
    arrived: consumed >= waypoints.length,
    moved: lastDx !== 0 || lastDy !== 0,
  };
}
