"""Draw the Izu Office floor and rug tile sheet locally (no model calls).

Output: a 4x4 sheet of 128x128 RGBA cells plus a Phaser-style JSON atlas. Each tile is a
flat 2:1 isometric diamond occupying rows 64..127 of its cell, the same footprint as the
incumbent tiles in public/static/tiles/office-tileset.png (bbox 0,63,128,128).
Palette comes from specs/003-visual-rebuild/visual-brief.md (Concept A).
"""
import argparse
import json
import math
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

CELL = 128
SCALE = 4  # supersample, then downsample for clean alpha edges
OUTLINE = (55, 67, 87, 255)  # slate #374357
CREAM = (255, 244, 222, 255)

OAK = [(184, 115, 77), (176, 108, 70), (192, 124, 85), (180, 112, 74)]
RUGS = {
    "lora": {"field": (171, 145, 207), "band": (138, 109, 179)},
    "hoc": {"field": (58, 156, 142), "band": (25, 124, 113)},
    "auto": {"field": (237, 152, 110), "band": (201, 113, 74)},
}


def point(u: float, v: float) -> tuple[float, float]:
    """Map tile space (u, v in 0..1) to cell pixels (before supersampling)."""
    return 64 + 64 * (u - v), 64 + 32 * (u + v)


def poly(draw: ImageDraw.ImageDraw, uv, fill) -> None:
    pts = [tuple(c * SCALE for c in point(u, v)) for u, v in uv]
    draw.polygon(pts, fill=fill + (255,) if len(fill) == 3 else fill)


def line(draw: ImageDraw.ImageDraw, a, b, fill, width: float) -> None:
    draw.line([tuple(c * SCALE for c in point(*a)), tuple(c * SCALE for c in point(*b))],
              fill=fill, width=max(1, round(width * SCALE)))


def finish(canvas: Image.Image) -> Image.Image:
    """Add a slate outline around the opaque area, then downsample."""
    solid = canvas.getchannel("A").point(lambda a: 255 if a > 127 else 0)
    ring = solid.filter(ImageFilter.MaxFilter(SCALE + 1))
    outlined = Image.new("RGBA", canvas.size, OUTLINE)
    outlined.putalpha(ring)
    outlined.alpha_composite(canvas)
    return outlined.resize((CELL, CELL), Image.LANCZOS)


def clip(canvas: Image.Image, region) -> Image.Image:
    """Keep only pixels inside the tile region so strokes never poke outside it."""
    mask = Image.new("L", canvas.size, 0)
    ImageDraw.Draw(mask).polygon([(x * SCALE, y * SCALE) for x, y in (point(u, v) for u, v in region)], fill=255)
    canvas.putalpha(ImageChops.multiply(canvas.getchannel("A"), mask))
    return canvas


def blank() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    canvas = Image.new("RGBA", (CELL * SCALE, CELL * SCALE), (0, 0, 0, 0))
    return canvas, ImageDraw.Draw(canvas)


def oak_tile(variant: int) -> Image.Image:
    rng = random.Random(100 + variant)
    canvas, draw = blank()
    planks = 6 + variant % 2
    base = OAK[variant % len(OAK)]
    for i in range(planks):
        v0, v1 = i / planks, (i + 1) / planks
        shade = rng.randint(-9, 9)
        tone = tuple(max(0, min(255, c + shade)) for c in base)
        poly(draw, [(0, v0), (1, v0), (1, v1), (0, v1)], tone)
        line(draw, (0, v1), (1, v1), (120, 72, 46, 255), 0.7)
        joints = rng.sample([0.25, 0.4, 0.55, 0.7, 0.85], 2)
        for ju in joints:
            line(draw, (ju, v0), (ju, v1), (140, 88, 58, 255), 0.5)
        grain = tuple(min(255, c + 12) for c in tone)
        gv = (v0 + v1) / 2 + rng.uniform(-0.03, 0.03)
        line(draw, (rng.uniform(0.05, 0.3), gv), (rng.uniform(0.5, 0.95), gv), grain + (255,), 0.4)
    return finish(clip(canvas, [(0, 0), (1, 0), (1, 1), (0, 1)]))


# Compass names for the four tile sides (u runs along columns, v along rows):
# u0 = north-west edge, u1 = south-east, v0 = north-east, v1 = south-west.
SIDES = {"nw": "u0", "se": "u1", "ne": "v0", "sw": "v1"}
# Corners sit where two sides meet: name -> (sides, rounded vertex in (u, v)).
CORNERS = {"n": (("nw", "ne"), (0, 0)), "e": (("se", "ne"), (1, 0)),
           "s": (("se", "sw"), (1, 1)), "w": (("nw", "sw"), (0, 1))}


def band_region(side: str, width: float):
    return {"nw": [(0, 0), (width, 0), (width, 1), (0, 1)],
            "se": [(1 - width, 0), (1, 0), (1, 1), (1 - width, 1)],
            "ne": [(0, 0), (1, 0), (1, width), (0, width)],
            "sw": [(0, 1 - width), (1, 1 - width), (1, 1), (0, 1)]}[side]


def stitch(side: str, width: float):
    inset = width + 0.04
    return {"nw": ((inset, 0.06), (inset, 0.94)), "se": ((1 - inset, 0.06), (1 - inset, 0.94)),
            "ne": ((0.06, inset), (0.94, inset)), "sw": ((0.06, 1 - inset), (0.94, 1 - inset))}[side]


def rug_tile(room: str, sides: tuple[str, ...] = (), rounded: tuple[int, int] | None = None) -> Image.Image:
    palette = RUGS[room]
    field, band = palette["field"], palette["band"]
    canvas, draw = blank()
    poly(draw, [(0, 0), (1, 0), (1, 1), (0, 1)], field)
    pattern = tuple(min(255, c + 14) for c in field)
    for i in range(1, 8):
        t = i / 8
        line(draw, (t, 0.08), (t, 0.92), pattern + (255,), 0.35)
    width = 0.22
    for side in sides:
        poly(draw, band_region(side, width), band)
    for side in sides:
        a, b = stitch(side, width)
        line(draw, a, b, CREAM, 0.5)
    region = [(0, 0), (1, 0), (1, 1), (0, 1)]
    if rounded is not None:  # round one outer vertex with a quarter circle
        radius = 0.3
        cu, cv = rounded
        corners = [(0, 0), (1, 0), (1, 1), (0, 1)]
        pts = []
        for index, vertex in enumerate(corners):
            if vertex != (cu, cv):
                pts.append(vertex)
                continue
            su, sv = (1 if cu == 0 else -1), (1 if cv == 0 else -1)
            ccu, ccv = cu + su * radius, cv + sv * radius
            arc = []
            for i in range(13):
                t = i / 12 * math.pi / 2
                arc.append((ccu - su * radius * math.cos(t), ccv - sv * radius * math.sin(t)))
            before = corners[index - 1]  # keep polygon order: the arc starts next to the previous vertex
            if math.dist(arc[0], before) > math.dist(arc[-1], before):
                arc.reverse()
            pts.extend(arc)
        region = pts
    return finish(clip(canvas, region))


def build() -> tuple[Image.Image, dict]:
    names: list[str] = [f"floor_oak_{c}" for c in "abcd"]
    tiles_by_name: dict[str, Image.Image] = {f"floor_oak_{'abcd'[i]}": oak_tile(i) for i in range(4)}
    for room in RUGS:
        tiles_by_name[f"rug_{room}_center"] = rug_tile(room)
        names.append(f"rug_{room}_center")
        for side in SIDES:
            tiles_by_name[f"rug_{room}_edge_{side}"] = rug_tile(room, (side,))
            names.append(f"rug_{room}_edge_{side}")
        for key, (pair, vertex) in CORNERS.items():
            tiles_by_name[f"rug_{room}_corner_{key}"] = rug_tile(room, pair)
            names.append(f"rug_{room}_corner_{key}")
        for key, (pair, vertex) in CORNERS.items():
            tiles_by_name[f"rug_{room}_round_{key}"] = rug_tile(room, pair, vertex)
            names.append(f"rug_{room}_round_{key}")
    columns = 8
    rows = (len(names) + columns - 1) // columns
    sheet = Image.new("RGBA", (CELL * columns, CELL * rows), (0, 0, 0, 0))
    frames = {}
    for index, name in enumerate(names):
        col, row = index % columns, index // columns
        sheet.alpha_composite(tiles_by_name[name], (col * CELL, row * CELL))
        frames[name] = {"frame": {"x": col * CELL, "y": row * CELL, "w": CELL, "h": CELL},
                        "rotated": False, "trimmed": False,
                        "spriteSourceSize": {"x": 0, "y": 0, "w": CELL, "h": CELL},
                        "sourceSize": {"w": CELL, "h": CELL}}
    meta = {"app": "izu-floor-tiles", "version": "2.0.0", "image": "floor_tiles.png",
            "format": "RGBA8888", "size": {"w": sheet.width, "h": sheet.height}, "scale": "1"}
    return sheet, {"frames": frames, "meta": meta}


def preview(sheet: Image.Image) -> Image.Image:
    scale = 2
    big = sheet.resize((sheet.width * scale, sheet.height * scale), Image.NEAREST)
    back = Image.new("RGBA", big.size, (236, 232, 222, 255))
    d = ImageDraw.Draw(back)
    step = CELL * scale
    for x in range(0, big.width, step):
        d.line([(x, 0), (x, big.height)], fill=(200, 196, 186, 255))
    for y in range(0, big.height, step):
        d.line([(0, y), (big.width, y)], fill=(200, 196, 186, 255))
    back.alpha_composite(big)
    return back


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="runs/art-005/env", help="output directory")
    out = Path(parser.parse_args().out)
    out.mkdir(parents=True, exist_ok=True)
    sheet, atlas = build()
    sheet.save(out / "floor_tiles.png")
    (out / "floor_tiles.json").write_text(json.dumps(atlas, indent=2), encoding="utf-8")
    preview(sheet).save(out / "floor_tiles.preview.png")
    print("wrote", out / "floor_tiles.png", sheet.size)


if __name__ == "__main__":
    main()
