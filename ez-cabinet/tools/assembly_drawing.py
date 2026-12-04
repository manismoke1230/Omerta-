#!/usr/bin/env python3
"""Generate the exploded sideboard line drawing for the "Scroll to build it" section.

Run: python3 ez-cabinet/tools/assembly_drawing.py
Rewrites, in ez-cabinet/src/index.html, the SVG between <!-- assembly-svg:start/end --> and the JS data
between // assembly-data:start/end. Then rebuild with build.py.

The sideboard (60" W x 32" H x 18" D, two arched doors, a shelf, a plinth) is modelled as boxes and
small prisms in inches and drawn in an elevation oblique: the front face is true shape, so the arches stay
circular, and depth recedes up and to the left. Parts fly home one at a time (ORDER). Hidden lines are
computed for every build stage (all exploded, then one more part home at each stage), and each piece of
line carries data-v, one character per stage: "1" visible, "0" hidden. Pieces never visible are dropped.
The page shows the last character (assembled) without JS; the script steps through the rest.
"""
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
S = 9.0                                            # SVG units per inch
OX, OY = 330.0, 640.0                              # SVG position of the floor-front-left corner (0, 0, 0)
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


def box(part, x0, x1, y0, y1, z0, z1):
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


def circle_on(plane, value, c, r, n=28):
    return on_plane([(c[0] + r * math.cos(t), c[1] + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)], plane, value)


SOLIDS, LINES = [], []   # LINES: (part, cls, polyline (m,3))


def add(*solids):
    SOLIDS.extend(solids)


def line(part, cls, pts):
    LINES.append((part, cls, np.asarray(pts, float)))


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
    line(part, "d", on_plane(arch(x0 + m, x1 - m, DOOR_Y0 + m, DOOR_Y1 - 2.6), "z", 0))
    i = 0.9
    line(part, "d", on_plane(arch(x0 + m + i, x1 - m - i, DOOR_Y0 + m + i, DOOR_Y1 - 2.6 - i), "z", 0))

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

# cam locks and dowels at the right-hand bottom joint
YB = 4 + T / 2
for zc in (4.0, 13.5):
    add(cylinder("cams", "x", (YB, zc), 0.2, W - T - 1.0, W - T + 0.6, 12))          # dowel
for zc in (7.0, 10.5):
    add(cylinder("cams", "x", (YB, zc), 0.13, W - T - 1.6, W - T + 0.5, 10))         # cam bolt
    add(cylinder("cams", "y", (W - T - 1.6, zc), 0.5, 4.2, 4 + T + 0.08, 16))        # cam disc

# drilled holes, shown on faces that face us
for zc in (4.0, 13.5):
    line("side-r", "h", circle_on("x", W - T, (zc, YB), 0.22, 16))
for zc in (7.0, 10.5):
    line("side-r", "h", circle_on("x", W - T, (zc, YB), 0.16, 12))
    line("bottom", "h", circle_on("y", 4 + T, (W - T - 1.6, zc), 0.52, 20))
    line("bottom", "h", circle_on("y", 4 + T, (T + 1.6, zc), 0.52, 20))
for zc in (3.2, 15.6):
    for yc in np.arange(11.0, 27.1, 2.0):
        line("side-r", "h", circle_on("x", W - T, (zc, yc), 0.18, 10))

# ------------------------------------------------------------------ explode + build order
INCH_EXPLODE = {
    "side-l": (-19, 0, 0), "side-r": (19, 0, 0), "cams": (9.5, 0, 0),
    "bottom": (0, -7, 0), "back": (0, 0, 21), "top": (0, 15, 0), "plinth": (0, -15.5, 0),
    "shelf": (0, 8.5, 0), "hinges": (0, 0, -11), "door-l": (0, 0, -24), "door-r": (0, 0, -24), "pulls": (0, 0, -34),
}
ORDER = ["side-l", "bottom", "cams", "side-r", "back", "top", "plinth", "shelf", "hinges", "door-l", "door-r", "pulls"]
PARTS = ["side-l", "side-r", "top", "bottom", "back", "shelf", "plinth", "door-l", "door-r", "hinges", "cams", "pulls"]
LETTER = {p: "ABCDEFGHIJKL"[i] for i, p in enumerate(PARTS)}
NAMES = {"side-l": "left side", "side-r": "right side", "top": "top", "bottom": "bottom", "back": "back panel", "shelf": "shelf",
         "plinth": "plinth", "door-l": "left door", "door-r": "right door", "hinges": "hinges", "cams": "cam locks and dowels", "pulls": "pulls"}

# callouts: anchor on the part (inches, assembled) and the tag's offset from it (SVG units)
CALLOUT = {
    "side-l": ((0, 24, 12), (-46, -30)),
    "side-r": ((W - T, 24, 16), (40, -40)),
    "top": ((10, H, 9), (-40, -40)),
    "bottom": ((8, 4 + T, 9), (-62, 20)),
    "back": ((8, 29, D), (-40, -36)),
    "shelf": ((50, 17.5 + T, 12), (44, -30)),
    "plinth": ((10, 0, 2.5), (-44, 26)),
    "door-l": ((4, 9, 0), (-44, 26)),
    "door-r": ((56, 9, 0), (40, 34)),
    "hinges": ((W - 2.7, 8.0, 0.3), (44, 24)),
    "cams": ((W - T + 0.5, YB, 10.5), (40, 30)),
    "pulls": ((32.0, 21.0, -1.05), (40, -34)),
}


def stage_offsets(stage):
    home = set(ORDER[:stage])
    return {p: (np.zeros(3) if p in home else np.array(INCH_EXPLODE[p], float)) for p in INCH_EXPLODE}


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
    for stage in range(len(ORDER) + 1):
        off = stage_offsets(stage)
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


def build_svg():
    items, mids, owners, bounds = samples()
    vis = visibility(items, mids, owners)
    sig = np.array(["".join("1" if v else "0" for v in col) for col in vis.T])
    groups = {}   # (part, cls, sig) -> list of runs (point arrays)
    start = 0
    for idx, b in enumerate(bounds):
        n = len(b) - 1
        s = sig[start:start + n]
        k = 0
        while k < n:
            j = k
            while j + 1 < n and s[j + 1] == s[k]:
                j += 1
            if "1" in s[k]:
                part, cls, _ = items[idx]
                groups.setdefault((part, cls, s[k]), []).append(b[k:j + 2])
            k = j + 1
        start += n

    out = []
    ox, oy = OX, OY
    for part in PARTS:
        out.append(f'<g class="part" data-part="{part}">')
        for cls in ("e", "d", "h"):
            for (p, c, s), runs in sorted(groups.items()):
                if p == part and c == cls:
                    # drop specks: runs shorter than 0.1 inch
                    runs = [r for r in runs if np.linalg.norm(r[-1] - r[0]) > 0.1 or len(r) > 3]
                    if runs:
                        out.append(f'<path class="{c}" data-v="{s}" pathLength="1" d="{path_d(runs)}"/>')
        anchor, (tx, ty) = CALLOUT[part]
        ax, ay = proj(anchor)
        cx, cy = ax + tx, ay + ty
        L = math.hypot(tx, ty)
        ux, uy = tx / L, ty / L
        out.append(f'<g class="callout" data-for="{part}" transform="translate({fmt(cx)} {fmt(cy)})">'
                   f'<circle class="callout__dot" pathLength="1" cx="{fmt(-tx)}" cy="{fmt(-ty)}" r="0.16em"/>'
                   f'<line pathLength="1" x1="{fmt(-tx)}" y1="{fmt(-ty)}" x2="{-ux:.3f}em" y2="{-uy:.3f}em"/>'
                   f'<circle pathLength="1" r="1em"/><text dy="0.36em">{LETTER[part]}</text></g>')
        out.append("</g>")
    return "\n".join(out)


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

    yw = H + 4.0
    dim((0, yw, D), (W, yw, D), ((0, H + 0.8, D), (0, yw + 0.8, D)), ((W, H + 0.8, D), (W, yw + 0.8, D)), '60"', (0, -9))
    xd = W + 3.6
    dim((xd, H, 0), (xd, H, D), ((W + 0.8, H, 0), (xd + 0.8, H, 0)), ((W + 0.8, H, D), (xd + 0.8, H, D)), '18"', (12, 8), "start")
    xh = W + 7.5
    dim((xh, 0, 0), (xh, H, 0), ((W + 0.8, 0, 0), (xh + 0.8, 0, 0)), ((xd + 0.8, H, 0), (xh + 0.8, H, 0)), '32"', (10, 5), "start")
    return "\n".join(o)


def render():
    vb = f"0 0 {VIEWBOX[0]} {VIEWBOX[1]}"
    desc = ("A line drawing of a low two-door sideboard with arched door panels, its parts drawn apart and lettered: "
            + ", ".join(f"{LETTER[p]} {NAMES[p]}" for p in PARTS)
            + '. On scroll the parts slide together into the finished cabinet, 60 inches wide, 32 high and 18 deep.')
    return (f'<svg class="assembly__svg" viewBox="{vb}" role="img" aria-labelledby="asm-t asm-d">\n'
            f'<title id="asm-t">Exploded drawing of a sideboard being assembled</title>\n<desc id="asm-d">{desc}</desc>\n'
            f'<g class="assembly__model">\n{build_svg()}\n</g>\n<g class="assembly__dims">\n{dims()}\n</g>\n</svg>')


def js_data():
    ex = {p: svg_vec(v) for p, v in INCH_EXPLODE.items()}
    body = ", ".join(f"'{p}': [{fmt(ex[p][0])}, {fmt(ex[p][1])}]" for p in ORDER)
    return (f"  // generated by tools/assembly_drawing.py: offsets in SVG units, keys in build order\n"
            f"  const ASSEMBLY_EXPLODE = {{ {body} }};\n")


def main():
    svg = render()
    html = SRC.read_text(encoding="utf-8")
    a = re.compile(r"(<!-- assembly-svg:start -->\n).*?(\n\s*<!-- assembly-svg:end -->)", re.S)
    j = re.compile(r"(// assembly-data:start\n).*?(\s*// assembly-data:end)", re.S)
    if not a.search(html) or not j.search(html):
        sys.exit("markers not found in src/index.html")
    html = a.sub(lambda m: m.group(1) + svg + m.group(2), html)
    html = j.sub(lambda m: m.group(1) + js_data().rstrip("\n") + m.group(2), html)
    SRC.write_text(html, encoding="utf-8")
    print(f"assembly drawing: {len(svg):,} bytes of SVG")


if __name__ == "__main__":
    if "--print" in sys.argv:
        print(render())
        print(js_data())
    else:
        main()
