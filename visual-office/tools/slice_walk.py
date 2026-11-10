"""Slice a magenta-background walk strip (N figures in one row) into aligned frames.
Usage: python slice_walk.py <strip> <out_prefix> [frames=4] [height=110]. Local only, no model calls.
Writes <out_prefix>.png (frames side by side, equal cells, shared baseline) and <out_prefix>.gif."""
import sys
from PIL import Image, ImageFilter
src, prefix = sys.argv[1], sys.argv[2]
args=[a for a in sys.argv if not a.startswith("--")]
n = int(args[3]) if len(args) > 3 else 4
target = int(args[4]) if len(args) > 4 else 110
im = Image.open(src).convert("RGB"); W, H = im.size; px = im.load()
alpha = Image.new("L", (W, H), 255); ap = alpha.load()
# Background = pixels connected to the border that look like the border colour (works for magenta or purple washes),
# plus enclosed pixels very close to a nearby border colour. A global colour key would eat purple clothes.
from collections import deque
def near(a, b, t): return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]) < t
seen = bytearray(W * H); q = deque()
for x in range(W): q.append((x, 0, px[x, 0])); q.append((x, H - 1, px[x, H - 1]))
for y in range(H): q.append((0, y, px[0, y])); q.append((W - 1, y, px[W - 1, y]))
while q:
    x, y, ref = q.popleft()
    if not (0 <= x < W and 0 <= y < H) or seen[y * W + x] or not near(px[x, y], ref, 40): continue
    seen[y * W + x] = 1; ap[x, y] = 0; c = px[x, y]
    q.extend(((x + 1, y, c), (x - 1, y, c), (x, y + 1, c), (x, y - 1, c)))
for y in range(H):
    for x in range(W):
        if ap[x, y] and (near(px[x, y], px[0, y], 45) or near(px[x, y], px[W - 1, y], 45)): ap[x, y] = 0
if "--no-shadow" in sys.argv:  # drop dark ground-shadow blobs under the feet
    for x in range(W):
        for y in range(H - 1, -1, -1):
            if not ap[x, y]: continue
            r, g, b = px[x, y]
            if r + g + b < 150: ap[x, y] = 0
            else: break
alpha = alpha.filter(ImageFilter.MinFilter(3))
cols = [any(alpha.getpixel((x, y)) for y in range(0, H, 2)) for x in range(W)]
runs, start = [], None
for x, on in enumerate(cols + [False]):
    if on and start is None: start = x
    if not on and start is not None:
        if x - start > 20: runs.append((start, x))
        start = None
assert len(runs) == n, f"expected {n} figures, found {len(runs)}: {runs}"
im.putalpha(alpha); frames = []
for x1, x2 in runs:
    f = im.crop((x1, 0, x2, H)); frames.append(f.crop(f.getbbox()))
scale = target / max(f.height for f in frames)
frames = [f.resize((round(f.width * scale), round(f.height * scale)), Image.LANCZOS) for f in frames]
cw, ch = max(f.width for f in frames) + 4, max(f.height for f in frames) + 2
sheet = Image.new("RGBA", (cw * n, ch), (0, 0, 0, 0)); cells = []
for i, f in enumerate(frames):
    cell = Image.new("RGBA", (cw, ch), (0, 0, 0, 0)); cell.alpha_composite(f, ((cw - f.width) // 2, ch - f.height - 1))
    sheet.alpha_composite(cell, (i * cw, 0)); cells.append(cell)
sheet.save(prefix + ".png")
bg = [Image.new("RGBA", (cw * 3, ch * 3), (184, 115, 77, 255)) for _ in cells]
for b, c in zip(bg, cells): b.alpha_composite(c.resize((cw * 3, ch * 3), Image.NEAREST))
bg[0].convert("P", palette=Image.ADAPTIVE).save(prefix + ".gif", save_all=True, append_images=[b.convert("P", palette=Image.ADAPTIVE) for b in bg[1:]], duration=160, loop=0)
print(prefix + ".png", sheet.size, "cell", (cw, ch))
