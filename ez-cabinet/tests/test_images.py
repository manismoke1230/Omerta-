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
        a = rng.integers(40, 220, (64, 64, 3)).astype(np.uint8)  # colourful, with balanced channel means (nothing for the white balance to fix)
        im = Image.fromarray(a, "RGB")
        drop = 1 - self._mean_sat(images.grade(im)) / self._mean_sat(im)
        self.assertAlmostEqual(drop, 0.12, delta=0.02)

    def test_grade_lifts_blacks(self):
        black = np.asarray(images.grade(Image.new("RGB", (8, 8), (0, 0, 0))))
        for got, want in zip(black[0, 0], (15, 12, 9)):  # black-point at 6% of full scale, hued toward walnut
            self.assertAlmostEqual(int(got), want, delta=1)
        self.assertTrue(black[0, 0, 0] > black[0, 0, 1] > black[0, 0, 2])
        white = np.asarray(images.grade(Image.new("RGB", (8, 8), (255, 255, 255))))
        for got in white[0, 0]:
            self.assertAlmostEqual(int(got), 255, delta=1)

    def test_grade_takes_down_a_yellow_cast_but_stays_warm(self):
        rng = np.random.default_rng(3)
        grey = rng.integers(60, 230, (64, 64, 1)).astype(np.float32)
        a = np.clip(grey * np.array([1.0, 0.9, 0.62], dtype=np.float32), 0, 255).astype(np.uint8)  # lamp-lit
        im = Image.fromarray(a, "RGB")
        warmth = lambda i: float((lambda m: (m[0] + m[1]) / 2 - m[2])(np.asarray(i, dtype=np.float32).reshape(-1, 3).mean(0)))
        before, after = warmth(im), warmth(images.grade(im))
        self.assertLessEqual(after, 0.6 * before)
        self.assertGreater(after, 0)

    def test_every_crop_is_applied(self):
        self.assertTrue(images.CROPS)
        for name, (x0, y0, x1, y1) in images.CROPS.items():
            with tempfile.TemporaryDirectory() as t:
                src, out = Path(t) / "a.png", Path(t) / "a.webp"
                Image.new("RGB", (2000, 1200), (120, 90, 60)).save(src)
                images.encode(src, out, 1000, crop=(x0, y0, x1, y1))
                with Image.open(out) as im:
                    want = (x1 - x0) * 2000 / ((y1 - y0) * 1200)
                    self.assertAlmostEqual(im.width / im.height, want, delta=0.01, msg=name)
                    self.assertNotAlmostEqual(im.width / im.height, 2000 / 1200, delta=0.01, msg=name)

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
