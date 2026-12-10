import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build  # noqa: E402


class DistTests(unittest.TestCase):
    def test_dist_matches_a_fresh_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "index.html"
            build.build(build.SRC, out)
            self.assertEqual(out.read_bytes(), (ROOT / "index.html").read_bytes(),
                             "ez-cabinet/index.html is stale: run python3 ez-cabinet/build.py")

    def test_copy_script_is_the_first_body_script(self):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        body = re.search(r"<body\b", html, re.I)
        first = re.compile(r"<script\b[^>]*>.*?</script>", re.I | re.S).search(html, body.end())
        self.assertIn("data-dup", first.group(0))
        self.assertEqual(first.group(0) + "\n", build.COPY_SCRIPT)
