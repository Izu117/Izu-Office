"""Key a magenta-background workstation render into a transparent sprite.
Usage: python key_workstation.py <src> <out.png> [width=200]. Local only, no model calls."""
import sys
from collections import deque
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
width = int(sys.argv[3]) if len(sys.argv) > 3 else 200
im = Image.open(src).convert("RGB")
W, H = im.size
px = im.load()
def bg(p):
    r, g, b = p
    return r - g > 70 and b - g > 50 and r > 110 and b > 110  # magenta and its shaded variants
seen = bytearray(W * H); q = deque()
for x in range(W):
    for y in (0, H - 1): q.append((x, y))
for y in range(H):
    for x in (0, W - 1): q.append((x, y))
while q:
    x, y = q.popleft()
    if not (0 <= x < W and 0 <= y < H) or seen[y * W + x] or not bg(px[x, y]): continue
    seen[y * W + x] = 1
    q.extend(((x+1, y), (x-1, y), (x, y+1), (x, y-1)))
a = Image.new("L", (W, H), 255); ap = a.load()
for y in range(H):
    for x in range(W):
        r, g, b = px[x, y]
        if seen[y * W + x] or (r > 170 and b > 170 and g < 130 and r - g > 80 and b - g > 80): ap[x, y] = 0
im.putalpha(a)
# grow background by 1px to drop magenta fringe
from PIL import ImageFilter
al = im.getchannel("A").filter(ImageFilter.MinFilter(3)); im.putalpha(al)
# drop pink fringe pixels (magenta-tinted, still opaque) within 2px of transparency, including enclosed gaps
_a = im.getchannel("A"); _near = _a.point(lambda v: 255 - v).filter(ImageFilter.MaxFilter(5))
_px, _ap, _np = im.load(), _a.load(), _near.load()
for y in range(H):
    for x in range(W):
        r, g, b = _px[x, y][:3]
        if _ap[x, y] and _np[x, y] and r - g > 45 and b - g > 45 and r > 90 and b > 90: _ap[x, y] = 0
im.putalpha(_a)
im = im.crop(im.getbbox())
h = round(im.height * width / im.width)
im = im.resize((width, h), Image.BOX)
im.save(out); print(out, im.size)
