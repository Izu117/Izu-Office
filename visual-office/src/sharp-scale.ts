/** Classic "sharp bilinear": nearest prescale the painted backdrop, then let the GPU sample it LINEAR. */
export const MAX_SHARP_FACTOR = 3;
/** WebGL only guarantees 4096; larger limits are used when the renderer reports them. */
export const FALLBACK_MAX_TEXTURE = 4096;

export interface PrescaleSize { width: number; height: number }

/**
 * Integer nearest-neighbour factor for the backdrop texture.
 * 2x is the default (a 1376x768 backdrop stays crisp on 2K panels), 3x is only for 3x-DPR screens,
 * and the factor drops to 1 when `factor * w` or `factor * h` would not fit the texture limit.
 */
export function sharpFactor(devicePixelRatio = 1, maxTextureSize = FALLBACK_MAX_TEXTURE,
  width = 0, height = 0): 1 | 2 | 3 {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const reported = Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? maxTextureSize : FALLBACK_MAX_TEXTURE;
  const limit = Math.min(FALLBACK_MAX_TEXTURE, reported);
  let factor = Math.min(MAX_SHARP_FACTOR, dpr >= 2.5 ? 3 : 2);
  while (factor > 1 && ((width > 0 && width * factor > limit) || (height > 0 && height * factor > limit))) {
    factor--;
  }
  return factor as 1 | 2 | 3;
}

/** Texture size after an integer prescale; the sprite still draws at the logical size. */
export function prescaleSize(width: number, height: number, factor: number): PrescaleSize {
  const k = Number.isFinite(factor) ? Math.max(1, Math.floor(factor)) : 1;
  return { width: width * k, height: height * k };
}
