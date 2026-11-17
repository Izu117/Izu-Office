/** Slow blinking cursor on the monitor of a room whose observed state is "running". Nothing else animates. */
export const BLINK_HALF_MS = 700;

export type CursorInput = {
  state: string;
  connection: string;
  hidden: boolean;
  reducedMotion: boolean;
};

/** The cursor runs only for live data on a visible tab, and never under reduced motion. */
export function cursorActive(input: CursorInput): boolean {
  return input.state === "running" && input.connection === "connected" && !input.hidden && !input.reducedMotion;
}

/** Which half of the blink cycle `now` falls in. */
export function cursorLit(now: number): boolean {
  return Math.floor(now / BLINK_HALF_MS) % 2 === 0;
}