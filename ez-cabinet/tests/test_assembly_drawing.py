import json
import math
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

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


SRC_HTML = (Path(__file__).resolve().parent.parent / "src" / "index.html").read_text(encoding="utf-8")


def src_const(name):
    m = re.search(r"const " + name + r" = (\{.*?\});\n", SRC_HTML, re.S)
    return json.loads(m.group(1))


def project(matrix, p):
    """Generator inches -> SVG units: z flips to -z, then the column-major matrix applies."""
    v = (p[0], p[1], -p[2], 1.0)
    return tuple(sum(matrix[c * 4 + r] * v[c] for c in range(4)) for r in range(2))


def prim_points(pr):
    if pr["kind"] == "box":
        lo, hi = pr["min"], pr["max"]
        return [(x, y, z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
    ax = "xyz".index(pr["axis"])
    u, w = [i for i in range(3) if i != ax]
    pts = []
    for a in (pr["a0"], pr["a1"]):
        for i in range(720):
            t = 2 * math.pi * i / 720
            p = [0.0] * 3
            p[u], p[w] = pr["centre"][u] + pr["r"] * math.cos(t), pr["centre"][w] + pr["r"] * math.sin(t)
            p[ax] = a
            pts.append(p)
    return pts


class ModelTests(unittest.TestCase):
    def test_model_bboxes_match_svg(self):
        """Per part, the bbox of its prims through ASSEMBLY_PROJ.matrix equals the bbox of the part's drawn strokes.

        The drawn strokes are the class-e paths (box edges, cylinder rims and silhouettes) inside the part's
        <g class="part">, taken before hidden-line removal: each part's full set of edges projected by proj(), which
        is what those paths are cut from. The SVG itself drops every piece that is hidden in all 67 build states
        (the right half of the bottom, for one), so its paths alone cannot span the prim. Not counted: the arch (d)
        and hole (h) lines, which the prims do not produce, and the callout leader and ring, which are not part
        paths. The SVG paths are then held to the same box from inside: no stroke may lie outside the prims' bbox."""
        model, pj = assembly_drawing.model_data(), assembly_drawing.proj_data()
        svg = assembly_drawing.render()
        self.assertEqual(len({p["part"] for p in model["prims"]}), 12)
        for part in assembly_drawing.PARTS:
            g = re.search(r'<g class="part" data-part="' + part + r'">(.*?)<g class="callout"', svg, re.S).group(1)
            xs, ys = [], []
            for tag in re.findall(r'<path class="e[ "][^>]*>', g):
                nums = [float(n) for n in re.findall(r"-?\d+\.?\d*", re.search(r' d="([^"]*)"', tag).group(1))]
                xs += nums[0::2]
                ys += nums[1::2]
            pts = [project(pj["matrix"], q) for pr in model["prims"] if pr["part"] == part for q in prim_points(pr)]
            got = (min(a for a, _ in pts), max(a for a, _ in pts), min(b for _, b in pts), max(b for _, b in pts))
            edges = np.array([q for so in assembly_drawing.SOLIDS if so.part == part for e in so.edges for q in e])
            proj = assembly_drawing.proj(edges)
            want = (proj[:, 0].min(), proj[:, 0].max(), proj[:, 1].min(), proj[:, 1].max())
            for a, b in zip(got, want):
                self.assertAlmostEqual(a, b, delta=0.15, msg=f"{part}: {got} vs {want}")
            self.assertGreaterEqual(min(xs), got[0] - 0.15, part)
            self.assertLessEqual(max(xs), got[1] + 0.15, part)
            self.assertGreaterEqual(min(ys), got[2] - 0.15, part)
            self.assertLessEqual(max(ys), got[3] + 0.15, part)

    def test_every_drawn_part_has_poly_edges(self):
        model = assembly_drawing.model_data()
        svg = assembly_drawing.render()
        for part in assembly_drawing.PARTS:
            g = re.search(r'<g class="part" data-part="' + part + r'">(.*?)<g class="callout"', svg, re.S).group(1)
            if re.search(r'<path class="e[ "]', g):
                self.assertTrue([ln for ln in model["lines"] if ln["part"] == part and ln["kind"] == "poly" and ln["cls"] == "e"], part)

    def test_poly_edges_match_the_svg_draw_in_paths(self):
        """Each part's poly points, through the matrix, lie within 0.15 of the part's class-e draw-in path (the
        pen-tour set, visible in the exploded state, which is what the drawing strokes in), and the path's vertices
        lie within 0.15 of the polys: both directions. The draw-in path is unsplit, so it carries every stroke."""
        model, pj = assembly_drawing.model_data(), assembly_drawing.proj_data()
        svg = assembly_drawing.render()

        def dist(p, segs):
            best = 1e9
            for a, b in segs:
                ab = (b[0] - a[0], b[1] - a[1])
                L = ab[0] ** 2 + ab[1] ** 2
                t = 0 if L == 0 else max(0, min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / L))
                best = min(best, math.hypot(p[0] - a[0] - t * ab[0], p[1] - a[1] - t * ab[1]))
            return best

        for part in assembly_drawing.PARTS:
            g = re.search(r'<g class="part" data-part="' + part + r'">(.*?)<g class="callout"', svg, re.S).group(1)
            w = re.search(r'<path class="e w"[^>]* d="([^"]*)"', g)
            if not w:
                continue
            path_pts, path_segs = [], []
            for sub in w.group(1).split("M")[1:]:
                pts = [tuple(float(n) for n in q.split()) for q in sub.split("L")]
                path_pts += pts
                path_segs += list(zip(pts[:-1], pts[1:]))
            poly_pts, poly_segs = [], []
            for ln in model["lines"]:
                if ln["part"] == part and ln["kind"] == "poly":
                    pts = [project(pj["matrix"], q) for q in ln["pts"]]
                    poly_pts += pts
                    poly_segs += list(zip(pts[:-1], pts[1:]))
            self.assertTrue(poly_pts, part)
            for p in poly_pts:
                self.assertLess(dist(p, path_segs), 0.15, f"{part}: poly point {p} off the path")
            for p in path_pts:
                self.assertLess(dist(p, poly_segs), 0.15, f"{part}: path point {p} off the polys")

    def test_poly_order_is_pen_tour_order(self):
        model = assembly_drawing.model_data()
        tours = assembly_drawing.pen_tours()
        order = [p for p in assembly_drawing.PARTS if p in tours]
        seen = []
        for ln in model["lines"]:
            if ln["kind"] == "poly" and ln["part"] not in seen:
                seen.append(ln["part"])
        self.assertEqual(seen, order)   # entries are grouped per part, in PARTS order
        for part, runs in tours.items():
            polys = [ln["pts"] for ln in model["lines"] if ln["part"] == part and ln["kind"] == "poly"]
            chained = assembly_drawing.chain(runs)   # runs that end where the next starts are one stroke
            self.assertEqual(len(polys), len(chained), part)
            for pts, run in zip(polys, chained):
                self.assertEqual(pts[0], assembly_drawing.nums(run[0]))
                self.assertEqual(pts[-1], assembly_drawing.nums(run[-1]))

    def test_model_block_is_current(self):
        self.assertEqual(src_const("ASSEMBLY_MODEL"), json.loads(json.dumps(assembly_drawing.model_data())))
        self.assertEqual(src_const("ASSEMBLY_PROJ"), json.loads(json.dumps(assembly_drawing.proj_data())))
        m = re.search(r"// assembly-model:start\n(.*?)[ \t]*// assembly-model:end", SRC_HTML, re.S)
        self.assertEqual(m.group(1), assembly_drawing.js_model())

    def test_model_data_is_repeatable(self):
        first = assembly_drawing.js_model()
        assembly_drawing.render()
        self.assertEqual(assembly_drawing.js_model(), first)
        self.assertEqual(len(assembly_drawing.PRIMS), 36)


if __name__ == "__main__":
    unittest.main()
