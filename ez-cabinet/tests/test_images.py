import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import images  # noqa: E402

TALL = {"tt-594572736190496772.webp", "tt-594572738206908417.webp"}


class ImageToolTests(unittest.TestCase):
    def test_encode_fits_both_limits(self):
        with tempfile.TemporaryDirectory() as t:
            src, out = Path(t) / "a.png", Path(t) / "a.webp"
            Image.new("RGB", (956, 2048), (120, 90, 60)).save(src)
            images.encode(src, out, 1200, max_height=1500)
            with Image.open(out) as im:
                self.assertEqual(im.size, (700, 1500))

    def test_encode_without_max_height_only_caps_width(self):
        with tempfile.TemporaryDirectory() as t:
            src, out = Path(t) / "a.png", Path(t) / "a.webp"
            Image.new("RGB", (2000, 1000), (120, 90, 60)).save(src)
            images.encode(src, out, 1000)
            with Image.open(out) as im:
                self.assertEqual(im.size, (1000, 500))

    def _mean_sat(self, im):
        return float(np.asarray(im.convert("HSV"))[..., 1].mean())

    def test_grade_desaturates(self):
        rng = np.random.default_rng(7)
        a = rng.integers(40, 220, (64, 64, 3)).astype(np.uint8)
        a[..., 0] = np.clip(a[..., 1] + rng.integers(30, 90, (64, 64)), 0, 255)  # a warm, saturated mix
        im = Image.fromarray(a, "RGB")
        drop = 1 - self._mean_sat(images.grade(im)) / self._mean_sat(im)
        self.assertAlmostEqual(drop, 0.12, delta=0.02)

    def test_grade_lifts_blacks(self):
        out = images.grade(Image.new("RGB", (8, 8), (0, 0, 0)))
        want = [round(0.06 * c) for c in (0x1C, 0x16, 0x11)]
        self.assertTrue((np.asarray(out) == want).all())

    def test_only_the_tall_photos_are_capped(self):
        capped = {n for n, (_, _, mh) in images.PHOTOS.items() if mh}
        self.assertEqual(capped, TALL)
        self.assertEqual({mh for _, _, mh in images.PHOTOS.values() if mh}, {1500})

    def test_four_blueprints_are_traced(self):
        for name in ("un-1622372738946-62e02505feb3", "tt-570487231547645957",
                     "tt-570487230627758091", "un-1586864387967-d02ef85d93e8"):
            self.assertTrue(images.BLUEPRINT_PARAMS[name].get("trace"), name)

    def test_every_traced_blueprint_uses_the_one_stroke(self):
        traced = {n: o for n, o in images.BLUEPRINT_PARAMS.items() if o.get("trace")}
        self.assertEqual(len(traced), 7)
        for name, o in traced.items():
            self.assertEqual(o.get("stroke"), 1.25, name)

    def test_blueprint_sizes(self):
        files = sorted((Path(__file__).resolve().parent.parent / "src" / "img").glob("*.bp.webp"))
        self.assertTrue(files)
        for f in files:
            self.assertLessEqual(f.stat().st_size, 46080, f.name)


if __name__ == "__main__":
    unittest.main()
