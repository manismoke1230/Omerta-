import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import build  # noqa: E402

PAYLOAD = b"RIFFfakewebpdata"


def make_site(tmp: Path, body: str) -> Path:
    (tmp / "img").mkdir()
    (tmp / "img" / "a.webp").write_bytes(PAYLOAD)
    src = tmp / "index.html"
    src.write_text(f"<html><body>{body}<script>1</script></body></html>")
    return src


class BuildTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def run_inline(self, body):
        src = make_site(self.tmp, body)
        return build.inline_images(src.read_text(), src.parent)

    def test_inlines_img_src(self):
        out = self.run_inline('<img src="img/a.webp" alt="">')
        self.assertIn('src="data:image/webp;base64,', out)
        self.assertNotIn("img/a.webp", out)

    def test_dedupes_repeated_file(self):
        import base64
        out = self.run_inline('<img src="img/a.webp"><img src="img/a.webp">')
        b64 = base64.b64encode(PAYLOAD).decode()
        self.assertEqual(out.count(b64), 1)
        self.assertIn('data-dup="a.webp"', out)
        self.assertIn('data-img="a.webp"', out)
        script = out.split("<script>")[1]
        self.assertIn("data-dup", script)
        self.assertNotIn("DOMContentLoaded", script)
        self.assertLess(out.index("img[data-img"), out.index("<script>1</script>"))

    def test_rejects_relative_css_url(self):
        with self.assertRaises(build.BuildError):
            self.run_inline('<div style="background:url(img/a.webp)"></div>')

    def test_rejects_unquoted_src(self):
        with self.assertRaises(build.BuildError):
            self.run_inline('<img src=img/a.webp alt="">')

    def test_primary_use_carries_data(self):
        out = self.run_inline('<img src="img/a.webp"><img data-primary src="img/a.webp">')
        first, second = build.IMG_TAG.findall(out)
        self.assertIn('data-dup="a.webp"', first)
        self.assertIn('data:image/webp;base64,', second)
        self.assertNotIn('data-primary', out)

    def test_copy_script_clears_the_marker(self):
        self.assertIn("removeAttribute('data-dup')", build.COPY_SCRIPT)

    def test_rejects_external_image(self):
        with self.assertRaises(build.BuildError) as cm:
            self.run_inline('<img src="https://x.test/y.jpg">')
        self.assertIn("https://x.test/y.jpg", str(cm.exception))

    def test_rejects_srcset_and_data_src(self):
        for attr in ("srcset", "data-src"):
            with self.subTest(attr=attr):
                sub = self.tmp / attr
                sub.mkdir()
                src = make_site(sub, f'<img src="img/a.webp" {attr}="img/a.webp 1x">')
                with self.assertRaises(build.BuildError):
                    build.inline_images(src.read_text(), sub)

    def test_rejects_img_after_first_body_script(self):
        src = make_site(self.tmp, '<img src="img/a.webp">')
        html = src.read_text().replace("</body>", '<img src="img/a.webp"></body>')
        with self.assertRaises(build.BuildError):
            build.inline_images(html, src.parent)

    def test_rejects_external_css_url(self):
        with self.assertRaises(build.BuildError):
            self.run_inline('<style>a{background:url(https://x.test/z.png)}</style>')

    def test_missing_file(self):
        with self.assertRaises(build.BuildError) as cm:
            self.run_inline('<img src="img/nope.webp">')
        self.assertIn("nope.webp", str(cm.exception))

    def make_script(self, name, code):
        (self.tmp / "js").mkdir(exist_ok=True)
        (self.tmp / "js" / name).write_text(code, encoding="utf-8")

    def test_inlines_local_script(self):
        self.make_script("gl.js", "window.ezGl = 1;\n")
        html = ('<html><body><script src="https://x.test/lib.js" integrity="sha384-x" crossorigin="anonymous"></script>'
                '<script src="js/gl.js"></script><script>2</script></body></html>')
        out = build.inline_scripts(html, self.tmp)
        self.assertIn("<script>\nwindow.ezGl = 1;\n</script>", out)
        self.assertNotIn("js/gl.js", out)
        self.assertIn('<script src="https://x.test/lib.js"', out)
        self.assertLess(out.index("x.test/lib.js"), out.index("window.ezGl"))
        self.assertLess(out.index("window.ezGl"), out.index("<script>2</script>"))

    def test_rejects_other_local_script_src(self):
        self.make_script("gl.js", "1;\n")
        for tag in ('<script src="lib/gl.js"></script>', '<script src="./js/gl.js"></script>',
                    '<script src="js/gl.js" defer></script>', "<script src='js/gl.js'></script>",
                    '<script src=js/gl.js></script>', '<script type="module" src="js/gl.js"></script>'):
            with self.subTest(tag=tag):
                with self.assertRaises(build.BuildError):
                    build.inline_scripts(f"<html><body>{tag}</body></html>", self.tmp)

    def test_rejects_missing_script_file(self):
        with self.assertRaises(build.BuildError) as cm:
            build.inline_scripts('<html><body><script src="js/nope.js"></script></body></html>', self.tmp)
        self.assertIn("nope.js", str(cm.exception))

    def test_rejects_script_end_tag_inside_file(self):
        for code in ('var s = "</script>";\n', "// </SCRIPT\n"):
            with self.subTest(code=code):
                self.make_script("gl.js", code)
                with self.assertRaises(build.BuildError):
                    build.inline_scripts('<html><body><script src="js/gl.js"></script></body></html>', self.tmp)

    def test_build_inlines_scripts_before_the_image_guards(self):
        src = make_site(self.tmp, '<img src="img/a.webp">')
        src.write_text(src.read_text().replace("<script>1</script>", '<script src="js/gl.js"></script><script>1</script>'))
        self.make_script("gl.js", "document.body.style.background = 'url(img/a.webp)';\n")
        with self.assertRaises(build.BuildError) as cm:
            build.build(src, self.tmp / "out.html")
        self.assertIn("relative CSS url", str(cm.exception))

    def test_size_budget(self):
        src = make_site(self.tmp, '<img src="img/a.webp">')
        old = build.MAX_BYTES
        build.MAX_BYTES = 10
        self.addCleanup(setattr, build, "MAX_BYTES", old)
        with self.assertRaises(build.BuildError):
            build.build(src, self.tmp / "out.html")


if __name__ == "__main__":
    unittest.main()
