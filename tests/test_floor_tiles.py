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

    def test_sheet_is_4x4_rgba_cells(self):
        self.assertEqual(self.sheet.size, (512, 512))
        self.assertEqual(self.sheet.mode, "RGBA")
        self.assertEqual(len(self.atlas["frames"]), 16)

    def test_frame_names_cover_oak_and_three_rooms(self):
        names = set(self.atlas["frames"])
        self.assertEqual({n for n in names if n.startswith("floor_oak_")}, {f"floor_oak_{c}" for c in "abcd"})
        for room in ("lora", "hoc", "auto"):
            for kind in ("center", "edge", "corner", "round"):
                self.assertIn(f"rug_{room}_{kind}", names)

    def test_every_tile_has_incumbent_footprint(self):
        alpha = np.array(self.sheet)[:, :, 3]
        for name, data in self.atlas["frames"].items():
            f = data["frame"]
            cell = alpha[f["y"]:f["y"] + f["h"], f["x"]:f["x"] + f["w"]]
            ys, xs = np.where(cell >= 32)
            self.assertEqual(int(cell[:60].max()), 0, name + ": opaque pixels above the diamond")
            self.assertLessEqual(int(ys.min()), 70, name)
            self.assertGreaterEqual(int(ys.min()), 62, name)
            self.assertEqual(int(ys.max()), 127, name)
            self.assertLessEqual(int(xs.min()), 1, name)
            self.assertGreaterEqual(int(xs.max()), 126, name)

    def test_build_is_deterministic(self):
        again, _ = tiles.build()
        self.assertEqual(self.sheet.tobytes(), again.tobytes())


if __name__ == "__main__":
    unittest.main()
