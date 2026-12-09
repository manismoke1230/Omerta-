import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import assembly_drawing  # noqa: E402


def path(segments):
    return '<path class="e w" pathLength="1" d="M0 0' + "L1 1" * segments + '"/>'


class SegmentGuardTests(unittest.TestCase):
    """Safari draws a dashed path of more than 256 segments as parallel fragments (WebKit bug 258897)."""

    def test_allows_250_segments(self):
        assembly_drawing.check_segments("<svg>" + path(250) + "</svg>")

    def test_rejects_a_path_over_250_segments(self):
        with self.assertRaises(ValueError) as cm:
            assembly_drawing.check_segments("<svg>" + path(10) + path(251) + "</svg>")
        self.assertIn("251", str(cm.exception))

    def test_moves_are_not_drawing_segments(self):
        assembly_drawing.check_segments('<svg><path pathLength="1" d="' + "M0 0L1 1" * 250 + '"/></svg>')

    def test_render_runs_the_guard(self):
        with mock.patch.object(assembly_drawing, "centre"), \
                mock.patch.object(assembly_drawing, "build_svg", return_value=path(251)), \
                mock.patch.object(assembly_drawing, "dims", return_value=""):
            with self.assertRaises(ValueError):
                assembly_drawing.render()


class LabelSizeTests(unittest.TestCase):
    def test_ring_is_082em(self):
        svg = assembly_drawing.render()
        self.assertEqual(svg.count('r="0.82em"'), 12)
        self.assertNotIn('r="1em"', svg)
        self.assertIn("ASSEMBLY_RING = 0.82", assembly_drawing.js_data())

    def test_top_callout_offset(self):
        self.assertEqual(assembly_drawing.CALLOUT_X["top"][1], (-40, -60))


if __name__ == "__main__":
    unittest.main()
