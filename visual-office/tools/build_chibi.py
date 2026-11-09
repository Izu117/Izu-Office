from pathlib import Path
import json

from PIL import Image, ImageDraw

CELL = 96
COLUMNS = 8
OUTLINE = "#20304c"
SKIN = "#ffdfb5"
SHADE = "#eeb082"
BOOT = "#34466d"

# Palettes are ordered cap, trim, jacket, hair.
PALETTES = {
    "expert": ("#f0ad42", "#fff096", "#564b98", "#352645"),
    "middle": ("#4283ef", "#9edbff", "#4073cd", "#25365d"),
    "junior": ("#20ac95", "#b8f9dd", "#228c8c", "#1c4e55"),
    "senior": ("#d65caa", "#ffc7e6", "#b74899", "#4d2c69"),
}
ACTIONS = ("idle_stand", "walk_down", "walk_up", "walk_side", "typing", "thinking",
           "celebrating", "frustrated")


def draw_sprite(role, action, frame):
    cap, trim, jacket, hair = PALETTES[role]
    image = Image.new("RGBA", (48, 48))
    ink = ImageDraw.Draw(image)
    walking = action.startswith("walk_")
    back = action == "walk_up"
    side = action == "walk_side"
    step = (0, 2, 0, -2)[frame] if walking else 0
    lift = int(frame % 2 == 1 and (walking or action in ("idle_stand", "celebrating")))

    ink.ellipse((7, 42, 40, 47), fill=(40, 60, 99, 46))
    for x, offset in ((16, step), (25, -step)):
        y = 38 + offset
        ink.rounded_rectangle((x, y, x + 7, y + 7), 2, fill=BOOT, outline=OUTLINE)
        ink.line((x + 1, y + 5, x + 5, y + 5), fill="#7c92bf")
    ink.rounded_rectangle((13, 27 - lift, 34, 42 - lift), 5, fill=jacket, outline=OUTLINE, width=2)
    ink.polygon([(18, 30-lift), (24, 33-lift), (30, 30-lift), (26, 37-lift), (22, 37-lift)], fill=trim)
    ink.rectangle((22, 37-lift, 25, 39-lift), fill=trim)

    # Ears, rounded head and side fringe.
    ink.rounded_rectangle((6, 7-lift, 41, 33-lift), 8, fill=hair, outline=OUTLINE, width=2)
    if not back:
        ink.rounded_rectangle((7, 17-lift, 40, 31-lift), 5, fill=SHADE, outline=OUTLINE)
        face_x = 13 if side else 10
        ink.rounded_rectangle((face_x, 12-lift, 38, 32-lift), 7, fill=SKIN, outline=OUTLINE, width=2)
        ink.polygon([(face_x, 15-lift), (face_x+7, 11-lift), (27, 12-lift),
                     (21, 18-lift), (16, 16-lift), (12, 21-lift)], fill=hair)
        eyes = (28, 34) if side else (17, 29)
        for x in eyes:
            if frame == 3 and action == "idle_stand":
                ink.line((x, 23-lift, x+3, 23-lift), fill=OUTLINE, width=2)
            else:
                ink.rounded_rectangle((x, 21-lift, x+3, 26-lift), 1, fill=OUTLINE)
                ink.point((x+1, 22-lift), fill="white")
        ink.rectangle((face_x+3, 27-lift, face_x+6, 28-lift), fill="#f78e8b")
        if not side:
            ink.rectangle((31, 27-lift, 34, 28-lift), fill="#f78e8b")
        ink.line((24, 29-lift, 26, 29-lift), fill="#ac5c69")
    else:
        ink.arc((9, 10-lift, 37, 30-lift), 30, 150, fill=jacket, width=2)

    # Each role has a different silhouette and a bright headwear accent.
    if role == "expert":
        points = [(10, 12-lift), (8, 4-lift), (16, 8-lift), (23, 2-lift),
                  (30, 8-lift), (38, 4-lift), (36, 12-lift)]
        ink.polygon(points, fill=cap, outline=OUTLINE, width=2)
        ink.rectangle((12, 9-lift, 34, 10-lift), fill=trim)
        ink.rectangle((22, 6-lift, 24, 8-lift), fill="#e56570")
    elif role == "senior":
        ink.ellipse((8, 4-lift, 37, 16-lift), fill=cap, outline=OUTLINE, width=2)
        ink.rectangle((24, 2-lift, 28, 6-lift), fill=trim, outline=OUTLINE)
        ink.line((12, 12-lift, 33, 12-lift), fill=trim, width=2)
    else:
        ink.rounded_rectangle((7, 4-lift, 38, 17-lift), 6, fill=cap, outline=OUTLINE, width=2)
        ink.rounded_rectangle((19 if side else 10, 13-lift, 42 if side else 37, 17-lift),
                              2, fill=trim, outline=OUTLINE)
        ink.rectangle((21, 7-lift, 26, 11-lift), fill=trim)
        if role == "junior":
            ink.rounded_rectangle((8, 16-lift, 39, 19-lift), 1, fill=cap, outline=OUTLINE)

    for x, swing in ((10, -step), (33, step)):
        y = 33 - lift + swing
        if action == "typing":
            y = 35 - ((frame + x) % 2) * 2
        ink.rounded_rectangle((x, y, x+5, y+6), 2, fill=SKIN, outline=OUTLINE)
    if action == "thinking":
        x = 33 + (frame % 2)
        ink.line((x+3, 35, x+8, 40), fill=OUTLINE, width=2)
        ink.ellipse((x-3, 28, x+5, 36), fill="#d6f5ff", outline=OUTLINE, width=2)
        ink.point((x, 30), fill="white")
    if action == "frustrated":
        ink.rectangle((37, 24-frame%2, 39, 27-frame%2), fill="#80cced")
    return image.resize((CELL, CELL), Image.Resampling.NEAREST)


def build(output):
    output.mkdir(parents=True, exist_ok=True)
    rows = (len(ACTIONS) * 4 + COLUMNS - 1) // COLUMNS
    for role in PALETTES:
        sheet = Image.new("RGBA", (CELL * COLUMNS, CELL * rows))
        frames, animations = {}, {}
        for index, action in enumerate(ACTIONS):
            animations[action] = []
            for frame in range(4):
                offset = index * 4 + frame
                x, y = offset % COLUMNS * CELL, offset // COLUMNS * CELL
                key = f"{action}_{frame}"
                sheet.paste(draw_sprite(role, action, frame), (x, y))
                frames[key] = {"frame": {"x": x, "y": y, "w": CELL, "h": CELL},
                               "rotated": False, "trimmed": False}
                animations[action].append(key)
        sheet.save(output / f"{role}.png", optimize=True)
        manifest = {"frames": frames, "animations": animations,
                    "meta": {"image": f"{role}.png", "scale": "1",
                             "size": {"w": sheet.width, "h": sheet.height}}}
        (output / f"{role}.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    build(Path(__file__).resolve().parents[1] / "public" / "static" / "chibi")
