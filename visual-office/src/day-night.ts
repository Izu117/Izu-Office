// Time-of-day lighting for Scene V2. Pure helpers (no DOM, no Pixi) so tests can call them directly.
import { bangkokMinutes } from "./wall-clock.ts";

export interface Sky {
  /** Multiply colour applied over the whole scene (0xffffff = daylight, untouched). */
  grade: number;
  /** 0..1 extra light through the windows (bright by day, none at night). */
  window: number;
  /** 0..1 strength of lit lamps (floor lamp, machines). */
  lamp: number;
}

interface Key { hour: number; grade: number; window: number; lamp: number }

// Local-clock keyframes: night, dawn, day, dusk, night. Colours interpolate per channel.
const KEYS: readonly Key[] = [
  { hour: 0, grade: 0x9aa6d4, window: 0, lamp: 1 },
  { hour: 5.5, grade: 0x9aa6d4, window: 0, lamp: 1 },
  { hour: 6.75, grade: 0xffc6a0, window: 0.45, lamp: 0.45 },
  { hour: 8.5, grade: 0xffffff, window: 1, lamp: 0 },
  { hour: 16.5, grade: 0xffffff, window: 1, lamp: 0 },
  { hour: 18, grade: 0xffc48f, window: 0.55, lamp: 0.4 },
  { hour: 19.25, grade: 0xe59a8c, window: 0.15, lamp: 0.8 },
  { hour: 20.5, grade: 0x9aa6d4, window: 0, lamp: 1 },
  { hour: 24, grade: 0x9aa6d4, window: 0, lamp: 1 },
];

const channel = (color: number, shift: number) => (color >> shift) & 0xff;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function mixColor(a: number, b: number, t: number): number {
  const k = Math.min(Math.max(t, 0), 1);
  return (Math.round(mix(channel(a, 16), channel(b, 16), k)) << 16)
    | (Math.round(mix(channel(a, 8), channel(b, 8), k)) << 8)
    | Math.round(mix(channel(a, 0), channel(b, 0), k));
}

/** Sky for a minute of the local day (0..1439); out-of-range values wrap. */
export function skyAt(minutes: number): Sky {
  const hour = ((((minutes % 1440) + 1440) % 1440)) / 60;
  let index = 0;
  while (index < KEYS.length - 2 && hour >= KEYS[index + 1].hour) index++;
  const from = KEYS[index], to = KEYS[index + 1];
  const t = (hour - from.hour) / (to.hour - from.hour);
  return { grade: mixColor(from.grade, to.grade, t), window: mix(from.window, to.window, t), lamp: mix(from.lamp, to.lamp, t) };
}

/** `?clock=HH:MM` pins the clock for verification; anything else uses GMT+7 wall time (Asia/Bangkok). */
export function clockMinutes(search: string, now: Date): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(new URLSearchParams(search).get("clock") ?? "");
  if (match) {
    const hours = Number(match[1]), minutes = Number(match[2]);
    if (hours < 24 && minutes < 60) return hours * 60 + minutes;
  }
  return bangkokMinutes(now);
}
