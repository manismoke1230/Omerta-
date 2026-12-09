#!/usr/bin/env python3
"""Generate the exploded sideboard line drawing for the "Scroll to build it" section.

Run: python3 ez-cabinet/tools/assembly_drawing.py   (then rebuild with build.py; needs numpy)
Rewrites, in ez-cabinet/src/index.html, the SVG between <!-- assembly-svg:start/end --> and the JS data
between // assembly-data:start/end, and the 3D scene data between // assembly-model:start/end. With --print it prints both instead of writing.

The sideboard (60" W x 32" H x 18" D, two arched doors, a shelf, a plinth, no drawer) is modelled as boxes and
small prisms in inches and drawn in an elevation oblique: the front face is true shape, so the arches stay
circular, and depth recedes up and to the left. Each part slides home along one axis (x, y or z).

Parts fly home one flight at a time (FLIGHTS). Hidden lines are computed for every state of the build: each
flight is sampled at SUB positions, so a moving part hides what is behind it while it travels, not only once it
lands. Each piece of line carries data-v, one character per state ("1" visible, "0" hidden); pieces never visible
are dropped. Without JS the page shows the last character (assembled); the page script picks the state from the
parts' live positions. Each part also carries a draw-in set (class "w"): the lines visible in the fully exploded
state, unsplit and ordered as a pen tour, shown only while the strokes draw in, so lines draw continuously.
"""
import json
import math
import re
import sys
from pathlib import Path

import numpy as np

SRC = Path(__file__).resolve().parent.parent / "src" / "index.html"

# ------------------------------------------------------------------ projection
THETA = math.radians(36)
K = 0.62
A, B = K * math.cos(THETA), K * math.sin(THETA)   # screen offset per inch of depth: left A, up B
S = 9.6                                            # SVG units per inch
OX, OY = 0.0, 0.0                                  # SVG position of the floor-front-left corner; set by centre()
CENTRE = (600.0, 452.0)                            # where the fully exploded drawing is centred
VIEW = np.array([A, -B, 1.0])                      # direction of sight, into the drawing
VIEWBOX = (1200, 900)


def proj(p):
    p = np.asarray(p, dtype=float)
    return np.stack([OX + S * (p[..., 0] - A * p[..., 2]), OY - S * (p[..., 1] + B * p[..., 2])], axis=-1)


def svg_vec(v):
    """Screen offset (SVG units) of a 3D displacement in inches."""
    return (S * (v[0] - A * v[2]), -S * (v[1] + B * v[2]))


# ------------------------------------------------------------------ model
class Solid:
    def __init__(self, part, faces, edges):
        self.part, self.faces, self.edges = part, faces, edges


PRIMS = []   # box and cylinder parameters (inches), built once as the model is defined, for the 3D scene
LINE_SPECS = []   # one entry per LINES entry: its parametric spec (arch or circle), or None for a plain polyline


def box(part, x0, x1, y0, y1, z0, z1):
    PRIMS.append({"part": part, "kind": "box", "min": [x0, y0, z0], "max": [x1, y1, z1]})
    v = lambda i, j, k: np.array([(x0, x1)[i], (y0, y1)[j], (z0, z1)[k]], dtype=float)
    faces = [  # (outward normal, polygon)
        ((-1, 0, 0), [v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1)]),
        ((1, 0, 0), [v(1, 0, 0), v(1, 0, 1), v(1, 1, 1), v(1, 1, 0)]),
        ((0, -1, 0), [v(0, 0, 0), v(0, 0, 1), v(1, 0, 1), v(1, 0, 0)]),
        ((0, 1, 0), [v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1)]),
        ((0, 0, -1), [v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)]),
        ((0, 0, 1), [v(0, 0, 1), v(0, 1, 1), v(1, 1, 1), v(1, 0, 1)]),
    ]
    edges = []
    for i in (0, 1):
        for j in (0, 1):
            edges += [(v(0, i, j), v(1, i, j)), (v(i, 0, j), v(i, 1, j)), (v(i, j, 0), v(i, j, 1))]
    return Solid(part, [(np.array(n, float), np.array(p)) for n, p in faces], edges)


def cylinder(part, axis, centre, r, a0, a1, n=20):
    """Prism standing in for a cylinder: draws its two rims and its two silhouette lines."""
    ax = "xyz".index(axis)
    u, w = [i for i in range(3) if i != ax]
    c3 = [0.0, 0.0, 0.0]   # the axis component stays 0: a0 and a1 are absolute along the axis
    c3[u], c3[w] = centre
    PRIMS.append({"part": part, "kind": "cyl", "axis": axis, "centre": c3, "r": r, "a0": a0, "a1": a1})
    ring = []
    for i in range(n):
        t = 2 * math.pi * (i + 0.5) / n
        p = [0.0, 0.0, 0.0]
        p[u], p[w] = centre[0] + r * math.cos(t), centre[1] + r * math.sin(t)
        ring.append(p)
    ring = np.array(ring)
    lo, hi = ring.copy(), ring.copy()
    lo[:, ax], hi[:, ax] = a0, a1
    faces, sides = [], []
    nlo = np.zeros(3); nlo[ax] = -1
    faces += [(nlo, lo[::-1]), (-nlo, hi)]
    for i in range(n):
        j = (i + 1) % n
        mid = (ring[i] + ring[j]) / 2
        nrm = np.zeros(3); nrm[u], nrm[w] = mid[u] - centre[0], mid[w] - centre[1]
        nrm /= np.linalg.norm(nrm)
        faces.append((nrm, np.array([lo[i], lo[j], hi[j], hi[i]])))
        sides.append(nrm @ VIEW < 0)
    edges = [(lo[i], lo[(i + 1) % n]) for i in range(n)] + [(hi[i], hi[(i + 1) % n]) for i in range(n)]
    for i in range(n):  # silhouette: between a side facing us and one facing away
        if sides[i] != sides[i - 1]:
            edges.append((lo[i], hi[i]))
    return Solid(part, faces, edges)


def arc_pts(cx, cy, r, a0, a1, step=3.0):
    n = max(2, int(abs(a1 - a0) / step) + 1)
    return [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in np.linspace(a0, a1, n)]


def on_plane(pts2, plane, value):
    """Lift 2D points onto an axis plane: plane 'z' takes (x, y), 'x' takes (z, y), 'y' takes (x, z)."""
    out = []
    for a, b in pts2:
        out.append({"z": (a, b, value), "x": (value, b, a), "y": (a, value, b)}[plane])
    return np.array(out, float)


def hole(part, plane, value, c, r, n):
    """A drilled-hole circle: the polyline for the drawing plus its parameters for the 3D scene."""
    line(part, "h", circle_on(plane, value, c, r, n), {"kind": "circle", "plane": plane, "value": value, "c": c, "r": r, "n": n})


def circle_on(plane, value, c, r, n=28):
    return on_plane([(c[0] + r * math.cos(t), c[1] + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)], plane, value)


SOLIDS, LINES = [], []   # LINES: (part, cls, polyline (m,3))


def add(*solids):
    SOLIDS.extend(solids)


def line(part, cls, pts, spec=None):
    LINES.append((part, cls, np.asarray(pts, float)))
    LINE_SPECS.append(spec)


W, H, D, T = 60.0, 32.0, 18.0, 0.75
add(box("top", 0, W, 31.25, H, 0, D))
add(box("side-l", 0, T, 4, 31.25, T, D))
add(box("side-r", W - T, W, 4, 31.25, T, D))
add(box("bottom", T, W - T, 4, 4 + T, T, 17.5))
add(box("back", T, W - T, 4 + T, 31.25, 17.5, D))
add(box("shelf", T, W - T, 17.5, 17.5 + T, 1.75, 17.5))
add(box("plinth", 2, 58, 0, 4, 2.5, 3.25), box("plinth", 2, 58, 0, 4, 15.25, 16),
    box("plinth", 2, 2.75, 0, 4, 3.25, 15.25), box("plinth", 57.25, 58, 0, 4, 3.25, 15.25))
DOOR_Y0, DOOR_Y1 = 4.0, 31.125
add(box("door-l", 0, 29.875, DOOR_Y0, DOOR_Y1, 0, T), box("door-r", 30.125, W, DOOR_Y0, DOOR_Y1, 0, T))


def arch(x0, x1, y0, y1):
    r = (x1 - x0) / 2
    ys = y1 - r
    return [(x0, ys), (x0, y0), (x1, y0), (x1, ys)] + arc_pts(x0 + r, ys, r, 0, 180)


for part, x0, x1 in (("door-l", 0, 29.875), ("door-r", 30.125, W)):
    m = 3.4
    line(part, "d", on_plane(arch(x0 + m, x1 - m, DOOR_Y0 + m, DOOR_Y1 - 2.6), "z", 0),
         {"kind": "arch", "plane": "z", "value": 0, "x0": x0 + m, "x1": x1 - m, "y0": DOOR_Y0 + m, "y1": DOOR_Y1 - 2.6})
    i = 0.9
    line(part, "d", on_plane(arch(x0 + m + i, x1 - m - i, DOOR_Y0 + m + i, DOOR_Y1 - 2.6 - i), "z", 0),
         {"kind": "arch", "plane": "z", "value": 0, "x0": x0 + m + i, "x1": x1 - m - i, "y0": DOOR_Y0 + m + i, "y1": DOOR_Y1 - 2.6 - i})

# pulls: a bar on two stand-offs beside the meeting stiles
for xp in (27.7, 31.6):
    add(box("pulls", xp, xp + 0.7, 15.0, 21.0, -1.05, -0.45),
        box("pulls", xp + 0.15, xp + 0.55, 15.6, 16.2, -0.45, 0), box("pulls", xp + 0.15, xp + 0.55, 19.8, 20.4, -0.45, 0))

# concealed hinges: plate on the side, arm, cup in the door back
for yc in (8.0, 27.0):
    add(box("hinges", T, T + 0.45, yc - 1.1, yc + 1.1, 1.6, 4.4), box("hinges", T + 0.45, 2.7, yc - 0.35, yc + 0.35, 0.9, 2.3),
        cylinder("hinges", "z", (2.7, yc), 0.7, 0.3, T, 18))
    add(box("hinges", W - T - 0.45, W - T, yc - 1.1, yc + 1.1, 1.6, 4.4), box("hinges", W - 2.7, W - T - 0.45, yc - 0.35, yc + 0.35, 0.9, 2.3),
        cylinder("hinges", "z", (W - 2.7, yc), 0.7, 0.3, T, 18))

# cam locks and dowels at the left-hand bottom joint: dowels and cam bolts along x, cam discs in the bottom
YB = 4 + T / 2
for zc in (4.0, 13.5):
    add(cylinder("cams", "x", (YB, zc), 0.2, T - 0.6, T + 1.0, 12))          # dowel
for zc in (7.0, 10.5):
    add(cylinder("cams", "x", (YB, zc), 0.13, T - 0.5, T + 1.6, 10))         # cam bolt
    add(cylinder("cams", "y", (T + 1.6, zc), 0.5, 4.2, 4 + T + 0.08, 16))    # cam disc

# drilled holes, shown on faces that face us
for zc in (4.0, 13.5):
    hole("side-r", "x", W - T, (zc, YB), 0.22, 16)
for zc in (7.0, 10.5):
    hole("side-r", "x", W - T, (zc, YB), 0.16, 12)
    hole("bottom", "y", 4 + T, (W - T - 1.6, zc), 0.52, 20)
    hole("bottom", "y", 4 + T, (T + 1.6, zc), 0.52, 20)
for zc in (3.2, 15.6):
    for yc in np.arange(11.0, 27.1, 2.0):
        hole("side-r", "x", W - T, (zc, yc), 0.18, 10)

# ------------------------------------------------------------------ explode + build order
INCH_EXPLODE = {
    "side-l": (-19, 0, 0), "side-r": (19, 0, 0), "cams": (-9.5, 0, 0),
    "bottom": (0, -8, 0), "back": (0, 0, 21), "top": (0, 17, 0), "plinth": (0, -17, 0),
    "shelf": (0, 9, 0), "hinges": (0, 0, -12), "door-l": (0, 0, -26), "door-r": (0, 0, -26), "pulls": (0, 0, -37),
}
# build order, one flight at a time: carcass (bottom, its cam locks and dowels, sides, back, top), plinth, shelf,
# then hinges, doors, pulls
FLIGHTS = [["bottom"], ["cams"], ["side-l"], ["side-r"], ["back"], ["top"], ["plinth"], ["shelf"],
           ["hinges"], ["door-l", "door-r"], ["pulls"]]
ORDER = [p for f in FLIGHTS for p in f]
SUB = 6         # sampled positions per flight for the hidden-line states
NSTATES = len(FLIGHTS) * SUB + 1
PARTS = ["side-l", "side-r", "top", "bottom", "back", "shelf", "plinth", "door-l", "door-r", "hinges", "cams", "pulls"]
LETTER = {p: "ABCDEFGHIJKL"[i] for i, p in enumerate(PARTS)}
NAMES = {"side-l": "left side", "side-r": "right side", "top": "top", "bottom": "bottom", "back": "back panel", "shelf": "shelf",
         "plinth": "plinth", "door-l": "left door", "door-r": "right door", "hinges": "hinges", "cams": "cam locks and dowels", "pulls": "pulls"}

# Callouts. Exploded layout (shown with the script, while the part is still out): an anchor on the part (inches,
# assembled position; it travels with the part) and the tag's offset from it (SVG units).
RING_EM = 0.82   # callout ring radius in em of the tag font; the page scales the font so the tag reads at 11.5 px
CALLOUT_X = {
    "side-l": ((0, 24, 12), (-46, -30)),
    "side-r": ((W, 13, T), (40, 24)),
    "top": ((10, H, 9), (-40, -60)),
    "bottom": ((8, 4 + T, 9), (-70, 28)),
    "back": ((8, 29, D), (-40, -36)),
    "shelf": ((50, 17.5 + T, 12), (44, -84)),
    "plinth": ((10, 0, 2.5), (-44, 26)),
    "door-l": ((4.3, 13, 0), (50, 12)),
    "door-r": ((55.7, 13, 0), (-50, 12)),
    "hinges": ((T, 27.0, 3.0), (-95, -6)),
    "cams": ((T - 0.5, YB, 7.0), (-40, 30)),
    "pulls": ((32.0, 21.0, -1.05), (10, -34)),
}
# Static layout (no JS, reduced motion, short screens: the assembled drawing, hidden lines ghosted): an anchor
# and either the tag's absolute position in the viewBox (tags ring the cabinet, clear of the dimensions) or,
# with a third item True, an offset from the anchor.
CALLOUT_S = {
    "back": ((T, 27, D), (240, 300)),
    "hinges": ((2.7, 27.0, 0.3), (240, 365)),
    "side-l": ((0, 20, 9), (240, 430)),
    "bottom": ((10, 4 + T, 6), (240, 560)),
    "cams": ((T - 0.5, YB, 7.0), (240, 625)),
    "top": ((14, H, 9), (430, 160)),
    "side-r": ((W, 22, 0), (1090, 392)),          # B and F cross the 32" line clear of its label
    "shelf": ((52, 17.5 + T, 4), (1090, 590)),
    "plinth": ((14, 0, 2.5), (430, 715)),
    "door-l": ((4.3, 12, 0), (50, 10), True),
    "door-r": ((55.7, 12, 0), (-50, 10), True),
    "pulls": ((32.3, 21.0, -1.05), (50, -26), True),
}


def centre():
    """Place the drawing so the fully exploded state is centred on CENTRE."""
    global OX, OY
    off = state_offsets(0)
    pts = np.array([q + off[so.part] for so in SOLIDS for e in so.edges for q in e])
    sx, sy = S * (pts[:, 0] - A * pts[:, 2]), -S * (pts[:, 1] + B * pts[:, 2])
    OX = CENTRE[0] - (sx.min() + sx.max()) / 2
    OY = CENTRE[1] - (sy.min() + sy.max()) / 2


def state_offsets(i):
    """Offsets (inches) at state i: flights before i // SUB are home, flight i // SUB is (i % SUB) / SUB of the way."""
    f, j = divmod(i, SUB)
    out = {}
    for k, fl in enumerate(FLIGHTS):
        left = 0.0 if k < f else (1 - j / SUB if k == f else 1.0)
        for part in fl:
            out[part] = np.array(INCH_EXPLODE[part], float) * left
    return out


# ------------------------------------------------------------------ hidden lines
STEP = 0.05     # sampling step along lines, inches
EPS_T = 0.02    # an occluding face must be this much nearer
EPS_IN = 0.015  # and the point this far inside its outline (screen inches)


def samples():
    """Split every edge/line into short pieces; return piece midpoints plus bookkeeping to rebuild runs."""
    items = []   # (part, cls, points list of piece boundaries)
    for s in SOLIDS:
        for p0, p1 in s.edges:
            items.append((s.part, "e", np.array([p0, p1])))
    for part, cls, pts in LINES:
        items.append((part, cls, pts))
    mids, owners, bounds = [], [], []
    for idx, (part, cls, pts) in enumerate(items):
        b = [pts[0]]
        for a, c in zip(pts[:-1], pts[1:]):
            n = max(1, int(math.ceil(np.linalg.norm(c - a) / STEP)))
            for k in range(1, n + 1):
                b.append(a + (c - a) * k / n)
        b = np.array(b)
        bounds.append(b)
        mids.append((b[:-1] + b[1:]) / 2)
        owners.append(np.full(len(b) - 1, idx))
    return items, np.concatenate(mids), np.concatenate(owners), bounds


def visibility(items, mids, owners):
    part_of = np.array([PARTS.index(items[i][0]) for i in owners])
    out = []
    faces = []
    for s in SOLIDS:
        for n, poly in s.faces:
            if n @ VIEW < 0:   # only faces turned towards us can hide anything
                faces.append((PARTS.index(s.part), n, poly))
    for stage in range(NSTATES):
        off = state_offsets(stage)
        offs = np.array([off[p] for p in PARTS])
        Q = mids + offs[part_of]
        q = (proj(Q) - (OX, OY)) / S    # screen, inches
        hidden = np.zeros(len(Q), bool)
        for pi, n, poly in faces:
            P = poly + offs[pi]
            c = n @ P[0]
            t = (Q @ n - c) / (n @ VIEW)
            near = t > EPS_T
            if not near.any():
                continue
            pp = (proj(P) - (OX, OY)) / S
            inside = near.copy()
            m = len(pp)
            area = sum(pp[i, 0] * pp[(i + 1) % m, 1] - pp[(i + 1) % m, 0] * pp[i, 1] for i in range(m))
            sgn = 1 if area > 0 else -1
            for i in range(m):
                e0, e1 = pp[i], pp[(i + 1) % m]
                ev = e1 - e0
                L = np.hypot(*ev)
                if L < 1e-9:
                    continue
                cross = (ev[0] * (q[:, 1] - e0[1]) - ev[1] * (q[:, 0] - e0[0])) * sgn / L
                inside &= cross > EPS_IN
            hidden |= inside
        out.append(~hidden)
    return np.array(out)   # (stages, pieces)


# ------------------------------------------------------------------ svg output
def fmt(v):
    s = f"{v:.1f}"
    return "0" if s in ("-0.0", "0.0") else s.rstrip("0").rstrip(".")


def path_d(runs):
    d = []
    for pts in runs:
        p = proj(pts)
        # merge collinear points of straight runs
        keep = [p[0]]
        for i in range(1, len(p) - 1):
            a, b, c = keep[-1], p[i], p[i + 1]
            if abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0.02:
                keep.append(b)
        keep.append(p[-1])
        d.append("M" + fmt(keep[0][0]) + " " + fmt(keep[0][1]) + "".join("L" + fmt(x) + " " + fmt(y) for x, y in keep[1:]))
    return "".join(d)


# Safari draws a dashed path of more than 256 segments as parallel fragments (WebKit bug 258897) and the page dashes
# these paths to draw them in, so no emitted path may have more drawing segments (L commands) than this.
MAX_SEGMENTS = 250


def check_segments(svg):
    for d in re.findall(r'\sd="([^"]*)"', svg):
        n = d.count("L")
        if n > MAX_SEGMENTS:
            raise ValueError(f"a path has {n} drawing segments, over {MAX_SEGMENTS} (WebKit bug 258897); "
                             f"split it: {d[:60]}...")


MINRUN = 6      # runs shorter than this many samples (0.3 inch) take a neighbour's visibility


def runs_of(sigs):
    """Split one line's per-sample signatures into [start, end, sig] runs, folding short runs into a neighbour
    (so occlusion boundaries that move a little between states do not shred the line into specks)."""
    runs = []
    for k, sg in enumerate(sigs):
        if runs and runs[-1][2] == sg:
            runs[-1][1] = k + 1
        else:
            runs.append([k, k + 1, sg])
    while len(runs) > 1:
        lens = [r[1] - r[0] for r in runs]
        i = min(range(len(runs)), key=lambda q: lens[q])
        if lens[i] >= MINRUN:
            break
        nb = [q for q in (i - 1, i + 1) if 0 <= q < len(runs)]
        j = max(nb, key=lambda q: lens[q])
        lo, hi = min(i, j), max(i, j)
        runs[lo:hi + 1] = [[runs[lo][0], runs[hi][1], runs[j][2]]]
        # merge equal neighbours created by the fold
        q = 1
        while q < len(runs):
            if runs[q][2] == runs[q - 1][2]:
                runs[q - 1][1] = runs[q][1]
                del runs[q]
            else:
                q += 1
    return runs


def pen_tour(runs):
    """Order (and flip) runs so a pen drawing them in sequence travels little: greedy nearest neighbour on screen,
    starting top left. The draw-in animates one path per part and class, so this is the order lines appear in."""
    left = [proj(r) for r in runs]
    keep = list(runs)
    out, pos = [], np.array([-1e9, -1e9])
    while keep:
        best, bi, flip = None, 0, False
        for i, q in enumerate(left):
            for f, end in ((False, q[0]), (True, q[-1])):
                d = np.hypot(*(end - pos)) if pos[0] > -1e8 else end[0] + end[1]
                if best is None or d < best:
                    best, bi, flip = d, i, f
        r, q = keep.pop(bi), left.pop(bi)
        out.append(r[::-1] if flip else r)
        pos = q[0] if flip else q[-1]
    return out


def callout_geom(tx, ty):
    """Dot at the anchor, leader to the edge of the RING_EM ring, both relative to the tag centre."""
    L = math.hypot(tx, ty)
    return (f'<circle class="callout__dot" pathLength="1" cx="{fmt(-tx)}" cy="{fmt(-ty)}" r="0.16em"/>'
            f'<line pathLength="1" x1="{fmt(-tx)}" y1="{fmt(-ty)}" x2="{-tx * RING_EM / L:.3f}em" y2="{-ty * RING_EM / L:.3f}em"/>')


_RUNS = None


def drawn_runs():
    """(groups, draw), computed once: the visible pieces per (part, cls, signature) and the draw-in runs per
    (part, cls). Runs are 3D point arrays in inches at the assembled position."""
    global _RUNS
    if _RUNS is None:
        _RUNS = _compute_runs()
    return _RUNS


def chain(runs):
    """Join consecutive runs where one ends on the next one's start, keeping the order: a pen does not lift there."""
    out = []
    for r in runs:
        if out and np.linalg.norm(out[-1][-1] - r[0]) < 1e-6:
            out[-1] = np.vstack([out[-1], r[1:]])
        else:
            out.append(np.asarray(r, float))
    return out


def pen_tours():
    """Per part, its class-e draw-in runs in pen-tour order (3D, assembled inches): what the drawing strokes in."""
    centre()   # the tour starts from the screen origin, so it depends on where the drawing sits
    draw = drawn_runs()[1]
    return {part: pen_tour(draw[(part, "e")]) for part in PARTS if (part, "e") in draw}


def _compute_runs():
    items, mids, owners, bounds = samples()
    vis = visibility(items, mids, owners)
    sig = np.array(["".join("1" if v else "0" for v in col) for col in vis.T])
    groups = {}   # (part, cls, sig) -> list of runs (point arrays)
    draw = {}     # (part, cls) -> runs visible in the fully exploded state, unsplit: the draw-in set
    start = 0
    for idx, b in enumerate(bounds):
        n = len(b) - 1
        part, cls, _ = items[idx]
        rs = runs_of(list(sig[start:start + n]))
        for k, j, sg in rs:
            if "1" in sg:
                groups.setdefault((part, cls, sg), []).append(b[k:j + 1])
        k0 = None
        for k, j, sg in rs + [[n, n, "0"]]:
            if sg[0] == "1" and k0 is None:
                k0 = k
            elif sg[0] != "1" and k0 is not None:
                draw.setdefault((part, cls), []).append(b[k0:k + 1])
                k0 = None
        start += n
    return groups, draw


def build_svg():
    groups, draw = drawn_runs()
    out = []
    for part in PARTS:
        out.append(f'<g class="part" data-part="{part}">')
        for cls in ("e", "d", "h"):
            if (part, cls) in draw:
                out.append(f'<path class="{cls} w" pathLength="1" d="{path_d(pen_tour(draw[(part, cls)]))}"/>')
        for cls in ("e", "d", "h"):
            for (p, c, sg), runs in sorted(groups.items()):
                if p == part and c == cls:
                    out.append(f'<path class="{c}" data-v="{sg}" pathLength="1" d="{path_d(runs)}"/>')
        # the markup carries the assembled (static) layout; data-x holds the exploded layout the script switches to
        (ea, (etx, ety)), (sa, (stx, sty), *rel) = CALLOUT_X[part], CALLOUT_S[part]
        ax, ay = proj(sa)
        if rel:
            stx, sty = ax + stx, ay + sty
        sx, sy = stx - ax, sty - ay
        ex, ey = proj(ea)
        out.append(f'<g class="callout" data-for="{part}" transform="translate({fmt(stx)} {fmt(sty)})" '
                   f'data-x="{fmt(ex + etx)} {fmt(ey + ety)} {fmt(etx)} {fmt(ety)}">'
                   f'{callout_geom(sx, sy)}<circle pathLength="1" r="{RING_EM}em"/><text dy="0.36em">{LETTER[part]}</text></g>')
        out.append("</g>")
    return "\n".join(out)


YW, XD, XH = H + 4.0, W + 3.6, W + 7.5
# (p0, p1, extension lines, label, label offset in SVG units[, text anchor]), inches
DIM_SPECS = [
    ((0, YW, D), (W, YW, D), ((0, H + 0.8, D), (0, YW + 0.8, D)), ((W, H + 0.8, D), (W, YW + 0.8, D)), '60"', (0, -9)),
    ((XD, H, 0), (XD, H, D), ((W + 0.8, H, 0), (XD + 0.8, H, 0)), ((W + 0.8, H, D), (XD + 0.8, H, D)), '18"', (12, 8), "start"),
    ((XH, 0, 0), (XH, H, 0), ((W + 0.8, 0, 0), (XH + 0.8, 0, 0)), ((XD + 0.8, H, 0), (XH + 0.8, H, 0)), '32"', (10, 5), "start"),
]


def dims():
    """Dimension lines around the assembled envelope: 60" on the back top edge, 32" and 18" on the right."""
    o = []

    def seg(p0, p1):
        a, b = proj(p0), proj(p1)
        return f"M{fmt(a[0])} {fmt(a[1])}L{fmt(b[0])} {fmt(b[1])}"

    def tick(p):
        a = proj(p)
        return f"M{fmt(a[0] - 5)} {fmt(a[1] + 5)}L{fmt(a[0] + 5)} {fmt(a[1] - 5)}"

    def dim(p0, p1, ext0, ext1, label, toff, anchor="middle"):
        d = seg(p0, p1) + seg(*ext0) + seg(*ext1) + tick(p0) + tick(p1)
        m = proj((np.array(p0) + np.array(p1)) / 2)
        o.append(f'<g class="dim"><path pathLength="1" d="{d}"/>'
                 f'<text x="{fmt(m[0] + toff[0])}" y="{fmt(m[1] + toff[1])}" text-anchor="{anchor}">{label}</text></g>')

    for p0, p1, ext0, ext1, label, toff, *anchor in DIM_SPECS:
        dim(p0, p1, ext0, ext1, label, toff, *anchor)
    return "\n".join(o)


def render():
    centre()
    vb = f"0 0 {VIEWBOX[0]} {VIEWBOX[1]}"
    # slice: the pinned frame is exactly 4:3, so nothing is cut there; the static layout gives the svg a shorter
    # box (CSS aspect-ratio) to trim the empty bands above and below the assembled drawing
    desc = ("A line drawing of a low two-door sideboard with arched door panels, its parts drawn apart and lettered: "
            + ", ".join(f"{LETTER[p]} {NAMES[p]}" for p in PARTS)
            + '. On scroll the parts slide together into the finished cabinet, 60 inches wide, 32 high and 18 deep.')
    svg = (f'<svg class="assembly__svg" viewBox="{vb}" preserveAspectRatio="xMidYMid slice" role="img" aria-labelledby="asm-t" aria-describedby="asm-d">\n'
           f'<title id="asm-t">Exploded drawing of a sideboard being assembled</title>\n<desc id="asm-d">{desc}</desc>\n'
           f'<g class="assembly__model">\n{build_svg()}\n</g>\n<g class="assembly__dims">\n{dims()}\n</g>\n</svg>')
    check_segments(svg)
    return svg


def js_data():
    ex = {p: svg_vec(v) for p, v in INCH_EXPLODE.items()}
    body = ", ".join(f"'{p}': [{fmt(ex[p][0])}, {fmt(ex[p][1])}]" for p in ORDER)
    flights = ", ".join("[" + ", ".join(f"'{p}'" for p in f) + "]" for f in FLIGHTS)
    return ("  // generated by tools/assembly_drawing.py: exploded offsets in SVG units, keys in build order;\n"
            "  // parts fly home a flight at a time, and each flight has ASSEMBLY_SUB hidden-line states (data-v)\n"
            f"  const ASSEMBLY_EXPLODE = {{ {body} }};\n"
            f"  const ASSEMBLY_FLIGHTS = [{flights}];\n"
            f"  const ASSEMBLY_SUB = {SUB};\n"
            f"  const ASSEMBLY_RING = {RING_EM};\n")


def num(v):
    """Compact JSON number: rounded to 3 decimals, integral values without the point."""
    v = round(float(v), 3)
    return int(v) if v == int(v) else v


def nums(seq):
    return [num(v) for v in seq]


def model_data():
    """The 3D scene's data, in generator inches before the z flip and before the explode offset."""
    lines = []
    for (part, cls, _), spec in zip(LINES, LINE_SPECS):
        if spec is None:
            raise ValueError(f"line of {part} has no parametric spec")
        if spec["kind"] == "arch":
            lines.append({"part": part, "cls": cls, "kind": "arch", "plane": spec["plane"], "value": num(spec["value"]),
                          **{k: num(spec[k]) for k in ("x0", "x1", "y0", "y1")}})
            continue
        key = (part, cls, spec["plane"], num(spec["value"]), num(spec["r"]), spec["n"])
        if lines and lines[-1].get("_key") == key:   # holes of one pattern share an entry: a list of centres
            lines[-1]["c"].append(nums(spec["c"]))
        else:
            lines.append({"part": part, "cls": cls, "kind": "circle", "plane": spec["plane"], "value": key[3], "r": key[4],
                          "n": spec["n"], "c": [nums(spec["c"])], "_key": key})
    for ln in lines:
        ln.pop("_key", None)
    for part, runs in pen_tours().items():   # visible edges, in draw-in order, after the arches and holes
        for r in chain(runs):
            keep = [r[0]]
            for i in range(1, len(r) - 1):   # drop points that lie on the line through their neighbours
                if np.linalg.norm(np.cross(r[i] - keep[-1], r[i + 1] - keep[-1])) > 1e-6:
                    keep.append(r[i])
            keep.append(r[-1])
            lines.append({"part": part, "cls": "e", "kind": "poly", "pts": [nums(q) for q in keep]})
    prims = []
    for pr in PRIMS:
        if pr["kind"] == "box":
            prims.append({"part": pr["part"], "kind": "box", "min": nums(pr["min"]), "max": nums(pr["max"])})
        else:
            prims.append({"part": pr["part"], "kind": "cyl", "axis": pr["axis"], "centre": nums(pr["centre"]),
                          "r": num(pr["r"]), "a0": num(pr["a0"]), "a1": num(pr["a1"])})
    return {
        "prims": prims, "lines": lines,
        "explode": {p: nums(v) for p, v in INCH_EXPLODE.items()},
        "flights": FLIGHTS,
        "anchors": {p: nums(CALLOUT_X[p][0]) for p in PARTS},
        "dims": [{"p0": nums(d[0]), "p1": nums(d[1]), "label": d[4]} for d in DIM_SPECS],
        "pen": PARTS,
    }


def proj_data():
    """The parity projection. The matrix is column-major and maps generator inches with z flipped to -z (the
    generator's axes are left-handed) to SVG units: x' = OX + S(x + A z'), y' = OY - S(y - B z') with z' = -z.
    The third row is depth along the line of sight (z), growing away from the viewer."""
    centre()
    m = [[S, 0, S * A, OX], [0, -S, S * B, OY], [0, 0, -1, 0], [0, 0, 0, 1]]
    return {"theta": 36, "k": K, "s": S, "centre": nums(CENTRE),
            "matrix": [round(m[r][c], 4) for c in range(4) for r in range(4)]}


def js_model():
    j = lambda o: json.dumps(o, separators=(",", ":"))
    return ("  // generated by tools/assembly_drawing.py: the sideboard for the 3D scene, in inches before the z flip and\n"
            "  // before the explode offset; ASSEMBLY_PROJ is the SVG's oblique projection as a column-major matrix on (x, y, -z, 1)\n"
            f"  const ASSEMBLY_MODEL = {j(model_data())};\n"
            f"  const ASSEMBLY_PROJ = {j(proj_data())};\n")


def main():
    svg = render()
    html = SRC.read_text(encoding="utf-8")
    a = re.compile(r"(<!-- assembly-svg:start -->).*?([ \t]*<!-- assembly-svg:end -->)", re.S)
    j = re.compile(r"(// assembly-data:start).*?([ \t]*// assembly-data:end)", re.S)
    mo = re.compile(r"(// assembly-model:start).*?([ \t]*// assembly-model:end)", re.S)
    if not a.search(html) or not j.search(html) or not mo.search(html):
        sys.exit("markers not found in src/index.html")
    html = a.sub(lambda m: m.group(1) + "\n" + svg + "\n" + m.group(2), html, count=1)
    html = j.sub(lambda m: m.group(1) + "\n" + js_data() + m.group(2), html, count=1)
    html = mo.sub(lambda m: m.group(1) + "\n" + js_model() + m.group(2), html, count=1)
    SRC.write_text(html, encoding="utf-8")
    print(f"assembly drawing: {len(svg):,} bytes of SVG")


if __name__ == "__main__":
    if "--print" in sys.argv:
        print(render())
        print(js_data())
        print(js_model())
    else:
        main()
