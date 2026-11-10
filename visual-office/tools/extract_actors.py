"""Cut character overlays out of the approved concept by differencing it with the empty-room backdrop.
Usage: python extract_actors.py <concept> <empty> <out_dir>. Local only, no model calls.
Writes actor_<n>.png (RGBA, cropped) and actors.json with each crop's x,y,w,h in backdrop pixels."""
import json, sys
from collections import deque
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter
a = Image.open(sys.argv[1]).convert("RGB"); b = Image.open(sys.argv[2]).convert("RGB")
out = Path(sys.argv[3]); out.mkdir(parents=True, exist_ok=True)
W, H = a.size
raw = ImageChops.difference(a, b).convert("L").point(lambda v: 255 if v > 32 else 0).filter(ImageFilter.MedianFilter(5))
closed = raw.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))      # bridge gaps inside a figure
group = raw.filter(ImageFilter.MaxFilter(21)).load()                                 # proximity groups (cups next to a figure)
seen = bytearray(W * H); boxes = []
for y0 in range(H):
    for x0 in range(W):
        if group[x0, y0] and not seen[y0 * W + x0]:
            q = deque([(x0, y0)]); seen[y0 * W + x0] = 1; x1 = x2 = x0; y1 = y2 = y0; n = 0
            while q:
                x, y = q.popleft(); n += 1
                x1, x2, y1, y2 = min(x1, x), max(x2, x), min(y1, y), max(y2, y)
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    u, v = x + dx, y + dy
                    if 0 <= u < W and 0 <= v < H and group[u, v] and not seen[v * W + u]:
                        seen[v * W + u] = 1; q.append((u, v))
            if n > 2500: boxes.append((x1, y1, x2 + 1, y2 + 1))
meta = []
for i, box in enumerate(sorted(boxes, key=lambda r: (r[1], r[0]))):
    m = closed.crop(box); w, h = m.size; px = m.load()
    # fill enclosed holes: anything not reachable from the crop border through empty pixels is inside
    outside = bytearray(w * h); q = deque((x, y) for x in range(w) for y in (0, h - 1)); q.extend((x, y) for y in range(h) for x in (0, w - 1))
    while q:
        x, y = q.popleft()
        if not (0 <= x < w and 0 <= y < h) or outside[y * w + x] or px[x, y]: continue
        outside[y * w + x] = 1; q.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    alpha = Image.new("L", (w, h), 0); ap = alpha.load()
    for y in range(h):
        for x in range(w):
            if not outside[y * w + x]: ap[x, y] = 255
    tight = alpha.getbbox()
    crop = a.crop(box); crop.putalpha(alpha); crop = crop.crop(tight)
    x, y = box[0] + tight[0], box[1] + tight[1]
    crop.save(out / f"actor_{i}.png"); meta.append({"file": f"actor_{i}.png", "x": x, "y": y, "w": crop.width, "h": crop.height})
(out / "actors.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
print(len(meta), "actors"); [print(m) for m in meta]
