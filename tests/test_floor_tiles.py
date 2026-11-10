import importlib.util
import unittest
from pathlib import Path

import numpy as np

SCRIPT = Path(__file__).resolve().parents[1] / "visual-office" / "tools" / "build_floor_tiles.py"
spec = importlib.util.spec_from_file_location("build_floor_tiles", SCRIPT)
tiles = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tiles)


class FloorTileSheetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sheet, cls.atlas = tiles.build()

    def test_sheet_is_a_grid_of_rgba_cells(self):
        self.assertEqual(self.sheet.size, (1024, 768))
        self.assertEqual(self.sheet.mode, "RGBA")
        self.assertEqual(len(self.atlas["frames"]), 43)

    def test_frame_names_cover_oak_and_every_rug_orientation(self):
        names = set(self.atlas["frames"])
        self.assertEqual({n for n in names if n.startswith("floor_oak_")}, {f"floor_oak_{c}" for c in "abcd"})
        for room in ("lora", "hoc", "auto"):
            expected = {f"rug_{room}_center"}
            expected |= {f"rug_{room}_edge_{s}" for s in ("nw", "ne", "se", "sw")}
            expected |= {f"rug_{room}_{kind}_{c}" for kind in ("corner", "round") for c in "nesw"}
            self.assertEqual({n for n in names if n.startswith(f"rug_{room}_")}, expected)

    def test_every_tile_stays_in_the_diamond_footprint(self):
        alpha = np.array(self.sheet)[:, :, 3]
        for name, data in self.atlas["frames"].items():
            f = data["frame"]
            cell = alpha[f["y"]:f["y"] + f["h"], f["x"]:f["x"] + f["w"]]
            ys, xs = np.where(cell >= 32)
            self.assertEqual(int(cell[:60].max()), 0, name + ": opaque pixels above the diamond")
            self.assertGreaterEqual(int(ys.min()), 62, name)
            self.assertLessEqual(int(ys.max()), 127, name)
            if "_round_" not in name:
                self.assertLessEqual(int(ys.min()), 64, name)
                self.assertEqual(int(ys.max()), 127, name)
                self.assertLessEqual(int(xs.min()), 1, name)
                self.assertGreaterEqual(int(xs.max()), 126, name)

    def test_rounded_corner_removes_only_its_own_vertex(self):
        alpha = np.array(self.sheet)[:, :, 3]
        frames = self.atlas["frames"]
        for key, (col, row) in {"n": (64, 66), "e": (125, 96), "s": (64, 125), "w": (2, 96)}.items():
            plain = frames[f"rug_lora_corner_{key}"]["frame"]
            round_ = frames[f"rug_lora_round_{key}"]["frame"]
            self.assertGreaterEqual(int(alpha[plain["y"] + row, plain["x"] + col]), 32, key + " plain")
            self.assertLess(int(alpha[round_["y"] + row, round_["x"] + col]), 32, key + " rounded")

    def test_build_is_deterministic(self):
        again, _ = tiles.build()
        self.assertEqual(self.sheet.tobytes(), again.tobytes())


if __name__ == "__main__":
    unittest.main()
