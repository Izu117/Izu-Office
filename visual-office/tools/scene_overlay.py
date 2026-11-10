"""Draw a review overlay for a scene draft (seats, rest spots, waypoint graph) on the backdrop.
Usage: python scene_overlay.py <scene.json> <backdrop> <out.png>. Local only, no model calls.
Also checks: every seat/rest 'via' exists and the graph is connected."""
import json, sys
from PIL import Image, ImageDraw
scene = json.load(open(sys.argv[1], encoding="utf-8"))
S = 2
im = Image.open(sys.argv[2]).convert("RGB")
im = im.resize((im.width * S, im.height * S), Image.NEAREST)
d = ImageDraw.Draw(im)
N = scene["nodes"]
P = lambda p: (p[0] * S, p[1] * S)
for a, b in scene["edges"]:
    d.line([P(N[a]), P(N[b])], fill=(255, 255, 255), width=3)
for k, p in N.items():
    x, y = P(p); d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=(255, 255, 255), outline=(0, 0, 0))
    d.text((x + 8, y - 6), k, fill=(255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
for kind, col in (("seats", (255, 60, 60)), ("rest", (60, 200, 255))):
    for s in scene[kind]:
        x, y = P((s["x"], s["y"])); d.line([(x, y), P(N[s["via"]])], fill=col, width=2)
        d.ellipse([x - 9, y - 9, x + 9, y + 9], fill=col, outline=(0, 0, 0), width=2)
        label = s["id"] + ((" = " + s["agent"]) if s.get("agent") else "")
        d.text((x + 11, y - 18), label, fill=col, stroke_width=2, stroke_fill=(0, 0, 0))
im.save(sys.argv[3])
adj = {k: set() for k in N}
for a, b in scene["edges"]: adj[a].add(b); adj[b].add(a)
seen, todo = set(), [next(iter(N))]
while todo:
    k = todo.pop()
    if k not in seen: seen.add(k); todo.extend(adj[k])
missing = [s["id"] for kind in ("seats", "rest") for s in scene[kind] if s["via"] not in N]
print("nodes", len(N), "connected", len(seen) == len(N), "unreached", sorted(set(N) - seen), "bad via", missing)
