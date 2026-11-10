export const STEAM_PERIOD = 2.4;

export function steamWisp(t: number, i: number) {
  const wrapped = ((t / STEAM_PERIOD + i / 3) % 1 + 1) % 1;
  const age = wrapped < 1e-12 || wrapped > 1 - 1e-12 ? 0 : wrapped;
  return {
    dx: Math.sin(age * Math.PI * 2 + i) * 2,
    dy: -age * 18,
    alpha: Math.sin(age * Math.PI) * 0.22,
    scale: 0.65 + age * 0.55,
  };
}

export function arcadeFlicker(t: number): number {
  // Paired 180ms hash ticks keep every brightness hold at least 360ms.
  // Each pair of holds has different steps, bounding a repeated step to 720ms.
  const hold = Math.floor(Math.floor(t / 0.18) / 2);
  const pair = Math.floor(hold / 2);
  let hash = Math.imul(pair ^ (pair >>> 16), 374761393);
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return (hash % 3 + (hold % 2 === 0 ? 0 : 1 + ((hash >>> 8) % 2))) % 3;
}

export function plantSway(t: number, phase: number): number {
  return Math.sin(t * Math.PI * 2 / 5.4 + phase) * 0.026;
}

export function lampPulse(t: number, phase: number): number {
  return 1 + Math.sin(t * Math.PI * 2 / 5 + phase) * 0.08;
}

export function windowDrift(t: number, phase: number): number {
  return 1 + Math.sin(t * Math.PI * 2 / 8 + phase) * 0.03;
}
