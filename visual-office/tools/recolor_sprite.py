"""Shift one hue band of a sprite to a new hue (outfit variants). Local only, no model calls.
Usage: python recolor_sprite.py <in.png> <out.png> <h_lo> <h_hi> <new_h> [min_sat=0.35] [sat_mul=1] [val_mul=1]
Hues are 0..1; a band with h_lo > h_hi wraps around red."""
import colorsys, sys
from PIL import Image
src, dst, lo, hi, new = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
ms = float(sys.argv[6]) if len(sys.argv) > 6 else 0.35
sm = float(sys.argv[7]) if len(sys.argv) > 7 else 1.0
vm = float(sys.argv[8]) if len(sys.argv) > 8 else 1.0
im = Image.open(src).convert("RGBA"); px = im.load()
for y in range(im.height):
    for x in range(im.width):
        r, g, b, a = px[x, y]
        if not a: continue
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        inside = (lo <= h <= hi) if lo <= hi else (h >= lo or h <= hi)
        if inside and s >= ms:
            r, g, b = colorsys.hsv_to_rgb(new, min(1, s * sm), min(1, v * vm)); px[x, y] = (round(r * 255), round(g * 255), round(b * 255), a)
im.save(dst)
