#!/usr/bin/env python3
"""Download the site photos and encode them as WebP into src/img/.

Run: python3 ez-cabinet/tools/images.py
Uses curl so the environment's proxy settings apply.
"""
import math
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

DEST = Path(__file__).resolve().parent.parent / "src" / "img"

_TT = "https://production-next-images-cdn.thumbtack.com/i/{id}/width/1600.webp"
_UN = "https://images.unsplash.com/photo-{id}?auto=format&fit=crop&w={w}&q=80"

TT_IDS = [
    "570487231547645957",
    "594572736190496772",
    "575564470452658184",
    "570487230627758091",
    "594572738206908417",
]
UN_IDS = [
    "1622372738946-62e02505feb3",  # hero
    "1586864387967-d02ef85d93e8",
    "1567361808960-dec9cb578182",
    "1565183928294-7063f23ce0f8",
    "1530124566582-a618bc2615dc",
    "1505798577917-a65157d3320a",
    "1504148455328-c376907d081c",
    "1503387762-592deb58ef4e",
    "1540932239986-30128078f3c5",
]
HERO = "1622372738946-62e02505feb3"


def _un_width(uid: str) -> int:
    return 1600 if uid == HERO else 1000


# The two 956x2048 portraits fill at most a 487x698 CSS px work card, so they get a height cap.
# A global cap would also shrink the 1600x1747 hero.
TT_MAX_HEIGHT = 1500
TT_TALL = {"594572736190496772", "594572738206908417"}

PHOTOS: dict[str, tuple[str, int, int | None]] = {}
for _id in TT_IDS:
    PHOTOS[f"tt-{_id}.webp"] = (_TT.format(id=_id), 1200, TT_MAX_HEIGHT if _id in TT_TALL else None)
for _id in UN_IDS:
    PHOTOS[f"un-{_id}.webp"] = (_UN.format(id=_id, w=2 * _un_width(_id)), _un_width(_id), None)


# Boxes (x0, y0, x1, y1 as 0-1 fractions of the original) that cut a brand mark out of the frame, applied before the resize.
# The "KRA" shirt logo sits at y 0.10-0.165 of the sketching photo; the Milwaukee M18 badge on the battery at y 0.835-0.86 of the drill.
CROPS: dict[str, tuple[float, float, float, float]] = {
    "un-1503387762-592deb58ef4e.webp": (0.0, 0.185, 1.0, 1.0),
    "un-1504148455328-c376907d081c.webp": (0.0, 0.0, 1.0, 0.82),
}

WB_STRENGTH = 0.85                # how far each photo's own channel means are pulled toward grey (grey-world, partial)
WARM_GAIN = (1.02, 1.0, 0.96)     # then one fixed offset, so the result is neutral-warm rather than cold
SATURATION = 0.92                 # the step is milder than -12% because the black-point lift costs about 3 more points; the grade as a whole is -12%
BLACK_POINT = 0.06                # output black sits at 6% of full scale, hued toward walnut; white stays white
WALNUT = (0x1C, 0x16, 0x11)


def grade(im: Image.Image) -> Image.Image:
    """The one photo treatment: white balance (partial grey-world, then a warm offset), saturation -12%, black point lifted to walnut."""
    a = np.asarray(im.convert("RGB"), dtype=np.float32)
    means = np.maximum(a.reshape(-1, 3).mean(0), 1.0)
    gain = (means.mean() / means) ** WB_STRENGTH * np.array(WARM_GAIN, dtype=np.float32)
    lum = (a @ np.array([0.299, 0.587, 0.114], dtype=np.float32) / 255.0)[..., None]
    a = np.clip(a * (1 + (gain - 1) * (1 - lum ** 6)), 0, 255)   # fades out toward white, so white stays white
    luma = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    a = np.clip(luma[..., None] + (a - luma[..., None]) * SATURATION, 0, 255)
    black = np.array(WALNUT, dtype=np.float32) * (BLACK_POINT * 255.0 / max(WALNUT))
    a = black + a * (1 - black / 255.0)   # linear per channel: 0 -> black point, 255 stays 255
    return Image.fromarray(np.round(np.clip(a, 0, 255)).astype(np.uint8), "RGB")


def encode(src: Path, out: Path, max_width: int, quality: int = 62, max_height: int | None = None,
           crop: tuple[float, float, float, float] | None = None) -> int:
    """Crop (fractions), resize to fit max_width (and max_height if given), grade and save as WebP; returns bytes written.

    Always run on a freshly downloaded original, never on an earlier output, so the grade is applied once.
    """
    with Image.open(src) as im:
        im = im.convert("RGB")
        if crop:
            x0, y0, x1, y1 = crop
            im = im.crop((round(x0 * im.width), round(y0 * im.height), round(x1 * im.width), round(y1 * im.height)))
        scale = min(1, max_width / im.width, max_height / im.height if max_height else 1)
        if scale < 1:
            im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
        grade(im).save(out, "WEBP", quality=quality, method=6)
    return out.stat().st_size


def fetch_all(dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (url, width, height) in PHOTOS.items():
            raw = Path(tmp) / name
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(raw), url], check=True)
            size = encode(raw, dest / name, width, max_height=height, crop=CROPS.get(name))
            print(f"{name}: {size:,} bytes")


# Photos that get a line-art "blueprint" twin that the page wipes away as you scroll. The intro and
# work sections share tt-570487231547645957, so that one file serves two wrappers (7 files, 8 uses).
BLUEPRINTS: list[str] = [
    "un-1622372738946-62e02505feb3",  # hero
    "tt-570487230627758091",          # work 1
    "tt-594572736190496772",          # work 2
    "tt-570487231547645957",          # work 3 / intro figure A
    "tt-594572738206908417",          # work 4
    "tt-575564470452658184",          # work 5
    "un-1586864387967-d02ef85d93e8",  # intro figure B
]
BRASS = (0xC9, 0xA2, 0x4D)
BLUEPRINT_ALPHA = 0.9


def _shifted(a: np.ndarray, dy: int, dx: int) -> np.ndarray:
    """a displaced by (dy, dx) with edge replication."""
    h, w = a.shape
    p = np.pad(a, ((abs(dy), abs(dy)), (abs(dx), abs(dx))), mode="edge")
    return p[abs(dy) - dy: abs(dy) - dy + h, abs(dx) - dx: abs(dx) - dx + w]


def _bilateral(g: np.ndarray, radius: int = 3, sigma_s: float = 2.0, sigma_r: float = 22.0) -> np.ndarray:
    """Edge-preserving smoothing: flattens wood grain and carpet while keeping panel edges."""
    acc = np.zeros_like(g)
    wsum = np.zeros_like(g)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            sh = _shifted(g, dy, dx)
            wgt = np.exp(-(dy * dy + dx * dx) / (2 * sigma_s ** 2) - ((sh - g) ** 2) / (2 * sigma_r ** 2))
            acc += wgt * sh
            wsum += wgt
    return acc / wsum


def _canny(g: np.ndarray, lo_pct: float, hi_pct: float, min_len: int) -> np.ndarray:
    """Sobel magnitude, non-max suppression, hysteresis and small-component removal; returns a bool mask."""
    gx = (_shifted(g, 0, -1) - _shifted(g, 0, 1)) * 2 + (_shifted(g, -1, -1) - _shifted(g, -1, 1)) + (_shifted(g, 1, -1) - _shifted(g, 1, 1))
    gy = (_shifted(g, -1, 0) - _shifted(g, 1, 0)) * 2 + (_shifted(g, -1, -1) - _shifted(g, 1, -1)) + (_shifted(g, -1, 1) - _shifted(g, 1, 1))
    mag = np.hypot(gx, gy)
    ang = (np.degrees(np.arctan2(gy, gx)) + 180.0) % 180.0
    # quantise the gradient direction to 0 / 45 / 90 / 135 degrees and keep only local maxima along it
    q = np.zeros(g.shape, dtype=np.int8)
    q[(ang >= 22.5) & (ang < 67.5)] = 1
    q[(ang >= 67.5) & (ang < 112.5)] = 2
    q[(ang >= 112.5) & (ang < 157.5)] = 3
    offs = {0: (0, 1), 1: (1, 1), 2: (1, 0), 3: (-1, 1)}
    keep = np.zeros(g.shape, dtype=bool)
    for k, (dy, dx) in offs.items():
        a, b = _shifted(mag, dy, dx), _shifted(mag, -dy, -dx)
        keep |= (q == k) & (mag >= a) & (mag >= b)
    nz = mag[keep]
    hi, lo = np.percentile(nz, hi_pct), np.percentile(nz, lo_pct)
    weak = keep & (mag >= lo)
    strong = keep & (mag >= hi)
    # label 8-connected weak pixels; keep a component if it holds a strong pixel and is long enough
    h, w = g.shape
    ys, xs = np.nonzero(weak)
    idx = {(int(y), int(x)) for y, x in zip(ys, xs)}
    out = np.zeros(g.shape, dtype=bool)
    seen: set[tuple[int, int]] = set()
    for start in idx:
        if start in seen:
            continue
        comp, stack, has_strong = [], [start], False
        seen.add(start)
        while stack:
            y, x = stack.pop()
            comp.append((y, x))
            has_strong = has_strong or bool(strong[y, x])
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    n = (y + dy, x + dx)
                    if n in idx and n not in seen:
                        seen.add(n)
                        stack.append(n)
        if has_strong and len(comp) >= min_len:
            for y, x in comp:
                out[y, x] = True
    return out


def _canny_prune(mask: np.ndarray, min_len: int, min_extent: int = 0) -> np.ndarray:
    """Drop 8-connected components that are short (< min_len px) or compact (bbox side < min_extent)."""
    ys, xs = np.nonzero(mask)
    idx = {(int(y), int(x)) for y, x in zip(ys, xs)}
    out = np.zeros(mask.shape, dtype=bool)
    seen: set[tuple[int, int]] = set()
    for start in idx:
        if start in seen:
            continue
        comp, stack = [], [start]
        seen.add(start)
        while stack:
            y, x = stack.pop()
            comp.append((y, x))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    n = (y + dy, x + dx)
                    if n in idx and n not in seen:
                        seen.add(n)
                        stack.append(n)
        cy, cx = [c[0] for c in comp], [c[1] for c in comp]
        extent = max(max(cy) - min(cy), max(cx) - min(cx))
        if len(comp) >= min_len and extent >= min_extent:
            for y, x in comp:
                out[y, x] = True
    return out


# Defaults suit clean interiors; textured photos override per name (see BLUEPRINT_PARAMS).
BP_DEFAULTS = dict(width=700, passes=2, sigma_r=32.0, lo_pct=60.0, hi_pct=92.0, min_len=45, min_extent=0,
                   max_density=0.17, gamma=0.6, erase=(), silhouette=None, sil_blur=0, sil_dark=255, sil_light=0,
                   trace=None, stroke=None, mask_fn=None, mask_area=0, regions=0, reg_passes=2, reg_mode=7, reg_median=5, reg_seed=3, canny_too=False)
# Busy photos (foliage, gravel, slats, floor planks) defeat edge detection, so these three carry a hand-traced
# line drawing of the subject (fractions of the frame, read off the photo) instead of detected edges.
def _lerp(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def _rect(x0, y0, x1, y1):
    return ("poly", [(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def _dresser_trace():
    tl, tr, br, bl = (0.35, 0.29), (0.90, 0.32), (0.80, 0.75), (0.34, 0.63)
    t = [("poly", [tl, tr, br, bl]), ("poly", [tr, (0.99, 0.38), (0.97, 0.66), br])]
    for k in (0.2, 0.4, 0.6, 0.8):
        a, b = _lerp(tl, bl, k), _lerp(tr, br, k)
        t.append(("line", [a, b]))
    for k in (0.1, 0.3, 0.5, 0.7, 0.9):
        a, b = _lerp(tl, bl, k), _lerp(tr, br, k)
        t.append(("line", [_lerp(a, b, 0.46), _lerp(a, b, 0.62)]))
    t += [_rect(0.02, 0.0, 0.2, 0.58), _rect(0.05, 0.05, 0.17, 0.25), _rect(0.05, 0.3, 0.17, 0.52),
          ("ellipse", [(0.11, 0.36), (0.14, 0.40)]),
          ("poly", [(0.46, 0.0), (0.99, 0.0), (0.99, 0.25), (0.46, 0.26)]),          # wall TV
          ("line", [(0.0, 0.57), (0.34, 0.63)]), ("line", [(0.0, 0.60), (0.34, 0.66)]),  # baseboard
          ("line", [(0.80, 0.75), (0.97, 0.66)]),                                    # base shadow edge
          ("line", [(0.0, 0.78), (0.45, 0.95)]), ("line", [(0.0, 0.9), (0.2, 0.98)])]  # plank lines
    return t


def _backyard_trace():
    t = [("poly", [(0.01, 0.37), (0.04, 0.34), (0.22, 0.31), (0.45, 0.295), (0.70, 0.295), (0.93, 0.31), (0.99, 0.335),
                   (0.99, 0.355), (0.8, 0.345), (0.62, 0.352), (0.42, 0.348), (0.22, 0.355), (0.01, 0.37)]),
         ("line", [(0.51, 0.35), (0.51, 0.60)]),
         ("line", [(0.2, 0.315), (0.5, 0.35), (0.8, 0.315)]), ("line", [(0.5, 0.30), (0.5, 0.35)]),
         ("line", [(0.0, 0.37), (0.99, 0.37)]), ("line", [(0.0, 0.63), (0.57, 0.46)]),        # fence top and base
         ("line", [(0.58, 0.44), (0.99, 0.44)]),
         ("line", [(0.51, 0.295), (0.1, 0.345)]), ("line", [(0.51, 0.295), (0.3, 0.352)]), ("line", [(0.51, 0.295), (0.72, 0.352)]),
         ("line", [(0.51, 0.295), (0.92, 0.345)]),                                          # umbrella ribs
         ("line", [(0.31, 0.58), (0.47, 0.58)]), ("line", [(0.30, 0.61), (0.48, 0.61)]),   # chair slats
         ("line", [(0.70, 0.52), (0.84, 0.52)]), ("line", [(0.62, 0.63), (0.80, 0.62)]),
         ("line", [(0.0, 0.1), (0.5, 0.2), (0.99, 0.24)]),
         ("ellipse", [(0.36, 0.50), (0.65, 0.545)]), ("line", [(0.5, 0.545), (0.5, 0.60)]),  # table
         ("line", [(0.38, 0.53), (0.36, 0.62)]), ("line", [(0.62, 0.53), (0.64, 0.62)]),
         ("poly", [(0.43, 0.46), (0.54, 0.46), (0.54, 0.50), (0.43, 0.50)]),                # back chair
         ("poly", [(0.28, 0.55), (0.50, 0.55), (0.52, 0.64), (0.26, 0.64)]),                # front chair back
         ("poly", [(0.26, 0.64), (0.52, 0.64), (0.54, 0.67), (0.25, 0.67)]),
         ("line", [(0.29, 0.67), (0.28, 0.71)]), ("line", [(0.50, 0.67), (0.50, 0.71)]),
         ("poly", [(0.66, 0.48), (0.82, 0.47), (0.93, 0.56), (0.82, 0.60), (0.66, 0.54)]),  # right chair
         ("poly", [(0.58, 0.60), (0.80, 0.58), (0.93, 0.66), (0.78, 0.68), (0.58, 0.66)]),
         ("line", [(0.62, 0.68), (0.63, 0.72)]), ("line", [(0.88, 0.66), (0.88, 0.70)]),
         ("poly", [(0.01, 0.53), (0.15, 0.53), (0.27, 0.58), (0.27, 0.67), (0.01, 0.66)]),   # dark chair
         ("line", [(0.05, 0.66), (0.05, 0.72)]), ("line", [(0.24, 0.67), (0.24, 0.72)]),
         ("line", [(0.0, 0.74), (0.2, 0.8), (0.5, 0.82), (0.8, 0.79), (0.99, 0.73)])]      # gravel border
    for i in range(1, 14):  # fence boards
        x = i * 0.07
        t.append(("line", [(x, 0.37), (x, 0.37 + (0.6 - x) * 0.4 if x < 0.57 else 0.44)]))
    return t


def _deck_trace():
    t = [("line", [(0.0, 0.125), (1.0, 0.125)]), ("line", [(0.0, 0.2), (0.76, 0.2)]), ("line", [(0.0, 0.27), (0.7, 0.27)]),
         ("poly", [(0.78, 0.12), (1.0, 0.12), (1.0, 0.40), (0.78, 0.40)]), ("line", [(0.78, 0.2), (1.0, 0.2)]),
         ("line", [(0.78, 0.28), (1.0, 0.28)]),
         ("poly", [(0.34, 0.15), (0.70, 0.15), (0.70, 0.27), (0.34, 0.27)]), ("line", [(0.47, 0.15), (0.47, 0.27)]),
         ("line", [(0.58, 0.15), (0.58, 0.27)]),
         ("poly", [(0.33, 0.27), (0.62, 0.27), (0.69, 0.42), (0.31, 0.42)]), _rect(0.37, 0.20, 0.58, 0.27),
         _rect(0.38, 0.42, 0.64, 0.50), ("line", [(0.40, 0.50), (0.40, 0.56)]), ("line", [(0.62, 0.50), (0.62, 0.56)]),
         ("poly", [(0.03, 0.26), (0.17, 0.24), (0.20, 0.33), (0.05, 0.40)]),                  # left armchair
         ("poly", [(0.02, 0.40), (0.24, 0.36), (0.26, 0.44), (0.02, 0.48)]),
         ("line", [(0.04, 0.48), (0.04, 0.58)]), ("line", [(0.23, 0.44), (0.23, 0.54)]),
         ("poly", [(0.88, 0.28), (0.97, 0.31), (0.94, 0.38), (0.84, 0.33)]),                  # right armchair
         ("poly", [(0.72, 0.46), (0.97, 0.40), (0.99, 0.47), (0.73, 0.53)]),
         ("line", [(0.74, 0.54), (0.74, 0.62)]), ("line", [(0.96, 0.48), (0.96, 0.58)]),
         ("poly", [(0.18, 0.45), (0.47, 0.44), (0.48, 0.62), (0.17, 0.63)]),                  # front sofa
         ("poly", [(0.48, 0.44), (0.78, 0.45), (0.80, 0.63), (0.48, 0.62)]),
         ("poly", [(0.20, 0.67), (0.48, 0.67), (0.48, 0.79), (0.20, 0.79)]),
         ("poly", [(0.50, 0.67), (0.76, 0.67), (0.77, 0.79), (0.50, 0.79)]),
         ("poly", [(0.17, 0.63), (0.80, 0.63), (0.80, 0.82), (0.17, 0.82)]),
         ("line", [(0.18, 0.82), (0.18, 0.94)]), ("line", [(0.79, 0.82), (0.79, 0.93)]),
         ("poly", [(0.80, 0.55), (0.89, 0.55), (0.98, 0.82), (0.86, 0.82)]),                  # rug
         ("line", [(0.0, 0.9), (0.16, 0.92)]), ("line", [(0.84, 0.9), (1.0, 0.93)]), ("line", [(0.0, 0.97), (1.0, 0.99)])]
    return t

def _px(w, h, shapes):
    """Re-express a trace read off the photo in pixels (w x h) as 0-1 fractions."""
    return [(k, [(x / w, y / h) for x, y in pts]) for k, pts in shapes]


def _arch(cx, base, rx, ry, n=16):
    """Half-ellipse of points from the left springing to the right, apex at (cx, base - ry)."""
    return [(cx - rx * math.cos(math.pi * i / n), base - ry * math.sin(math.pi * i / n)) for i in range(n + 1)]


def _dim(a, b, tick=14):
    """Dimension line a-b with a tick across each end: ticks only, no figures."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy) or 1.0
    ox, oy = -dy / n * tick / 2, dx / n * tick / 2
    return [("line", [a, b]), ("line", [(a[0] - ox, a[1] - oy), (a[0] + ox, a[1] + oy)]),
            ("line", [(b[0] - ox, b[1] - oy), (b[0] + ox, b[1] + oy)])]


def _kitchen_trace():
    """Hero: walnut tall run, glazed cabinet, fluted upper, island with its slab and the stool (1600 x 1747 px)."""
    t = [("poly", [(278, 0), (335, 0), (335, 295), (278, 295)]),                       # wall-side filler
         ("poly", [(335, 0), (752, 0), (752, 295), (335, 295)]),                       # tall doors, upper
         ("poly", [(752, 0), (1027, 0), (1027, 295), (752, 295)]),
         ("poly", [(278, 295), (340, 295), (340, 1290), (285, 1290)]),
         ("poly", [(340, 295), (748, 295), (748, 1318), (340, 1318)]),                 # glazed cabinet
         ("poly", [(352, 312), (735, 312), (735, 1300), (352, 1300)]),
         ("line", [(545, 312), (545, 1300)]),
         ("poly", [(752, 295), (1027, 295), (1027, 900), (752, 900)]),                 # tall doors, lower
         ("poly", [(752, 1060), (822, 1060), (822, 1290), (752, 1290)]),
         ("poly", [(1030, 0), (1600, 0), (1600, 612), (1030, 612)]),      # fluted upper run
         ("poly", [(1072, 612), (1600, 612), (1600, 900), (1072, 900)]),               # backsplash
         ("line", [(1280, 882), (1510, 890)]),                                         # sink
         ("poly", [(752, 905), (1600, 905), (1600, 925), (752, 925)]),                 # counter edge
         ("poly", [(1295, 925), (1565, 925), (1565, 968), (1295, 968)]),               # drawer fronts
         ("poly", [(636, 948), (1600, 948), (1600, 1048), (665, 1048), (648, 1030)]),  # island slab
         ("poly", [(875, 1048), (1600, 1048), (1600, 1550), (905, 1550), (875, 1520)]),  # island base
         ("poly", [(822, 1048), (875, 1048), (875, 1520), (822, 1290)]),
         ("ellipse", [(826, 888), (1020, 968)]),                                        # bowl
         ("poly", [(1262, 296), (1600, 296), (1600, 326), (1262, 326)]),               # pendant bar
         ("line", [(1295, 0), (1295, 296)]),
         ("poly", [(1205, 1105), (1232, 1066), (1300, 1050), (1400, 1045), (1448, 1066), (1445, 1135), (1405, 1148), (1205, 1142)]),
         ("ellipse", [(1095, 1150), (1430, 1205)]),
         ("line", [(1085, 1195), (1078, 1390)]), ("line", [(1260, 1200), (1258, 1370)]),
         ("line", [(1440, 1140), (1432, 1500)]), ("line", [(1085, 1480), (1432, 1500)]),
         ("line", [(0, 1322), (822, 1322)])]                                         # floor line
    t += _dim((278, 1372), (748, 1372)) + _dim((220, 0), (220, 1318))
    return _px(1600, 1747, t)


def _hutches_trace():
    """Two arched glazed hutches (1200 x 900 px)."""
    t = []
    for cx, rx, ry, base in ((407, 212, 205, 212), (790, 178, 205, 208)):
        t.append(("poly", _arch(cx, base, rx, ry)))
        t.append(("poly", _arch(cx, base - 4, rx - 38, ry - 38)))
    t += [("poly", [(200, 212), (622, 208), (612, 575), (222, 578)]),
          ("poly", [(250, 250), (412, 250), (412, 548), (262, 552)]), ("poly", [(450, 250), (590, 250), (590, 535), (450, 538)]),
          ("line", [(430, 232), (430, 560)]),
          ("line", [(418, 380), (418, 432)]), ("line", [(446, 380), (446, 432)]),
          ("poly", [(262, 578), (618, 565), (618, 770), (285, 805)]), ("line", [(447, 575), (447, 785)]),
          ("line", [(436, 660), (436, 705)]), ("line", [(465, 660), (465, 705)]),
          ("line", [(290, 805), (298, 852)]), ("line", [(604, 775), (610, 805)]),
          ("poly", [(630, 215), (975, 212), (940, 535), (642, 540)]),
          ("poly", [(665, 245), (790, 245), (790, 515), (668, 515)]), ("poly", [(822, 245), (940, 245), (925, 500), (822, 502)]),
          ("line", [(808, 220), (806, 530)]),
          ("line", [(793, 360), (793, 408)]), ("line", [(818, 360), (818, 408)]),
          ("poly", [(632, 548), (940, 532), (925, 722), (632, 752)]), ("line", [(790, 545), (790, 738)]),
          ("line", [(778, 622), (778, 665)]), ("line", [(803, 622), (803, 665)]),
          ("line", [(640, 752), (640, 798)]), ("line", [(905, 722), (910, 758)]),
          ("line", [(0, 772), (262, 708)]), ("line", [(1062, 615), (1200, 690)])]  # baseboards
    t += _dim((200, 868), (980, 868)) + _dim((150, 0), (150, 855))
    return _px(1200, 900, t)


def _sideboard_trace():
    """Three arched-door sideboards in a row (1200 x 900 px)."""
    t = [("poly", [(140, 357), (527, 345), (583, 388), (125, 412)]),                  # tops
         ("poly", [(530, 348), (870, 330), (912, 397), (583, 390)]),
         ("poly", [(820, 330), (1072, 324), (1163, 348), (890, 365)]),
         ("poly", [(125, 412), (583, 390), (583, 728), (172, 752)]),                  # fronts
         ("poly", [(588, 390), (912, 397), (880, 630), (860, 668), (590, 665)]),
         ("poly", [(890, 365), (1163, 348), (1145, 550), (1100, 580), (900, 598)]),
         ("line", [(377, 402), (385, 705)]), ("line", [(755, 378), (755, 645)]), ("line", [(1040, 360), (1000, 585)]),
         ("poly", [(185, 730), (185, 520)] + _arch(278, 520, 93, 95)[1:-1] + [(372, 520), (372, 705)]),
         ("poly", [(392, 705), (392, 520)] + _arch(473, 520, 81, 95)[1:-1] + [(555, 520), (555, 700)]),
         ("poly", [(602, 660), (602, 475)] + _arch(672, 475, 70, 75)[1:-1] + [(742, 475), (742, 645)]),
         ("poly", [(768, 640), (768, 455)] + _arch(823, 455, 55, 65)[1:-1] + [(878, 455), (870, 625)]),
         ("poly", [(905, 595), (905, 440)] + _arch(950, 440, 47, 55)[1:-1] + [(997, 440), (990, 580)]),
         ("poly", [(1015, 570), (1020, 440)] + _arch(1070, 440, 55, 65)[1:-1] + [(1125, 440), (1115, 540)]),
         ("line", [(365, 540), (365, 588)]), ("line", [(392, 540), (392, 588)]),    # pulls
         ("line", [(738, 500), (738, 538)]), ("line", [(757, 500), (757, 538)]),
         ("line", [(1018, 465), (1018, 498)]), ("line", [(1033, 465), (1033, 498)]),
         ("line", [(178, 752), (182, 810)]), ("line", [(204, 748), (196, 806)]),   # feet
         ("line", [(545, 730), (560, 728)]), ("line", [(855, 668), (870, 640)]),
         ("line", [(1040, 590), (1085, 618)]),
         ("line", [(0, 648), (162, 670)]), ("line", [(0, 725), (162, 702)])]       # baseboard
    t += _dim((125, 860), (1165, 860)) + _dim((72, 345), (72, 745))
    return _px(1200, 900, t)


def _hammer_trace():
    """Claw hammer: head, steel neck, collar and grip (1000 x 666 px), with a length dimension."""
    t = [("poly", [(518, 142), (560, 133), (600, 140), (640, 160), (675, 185), (684, 208), (690, 238), (722, 262),
                   (716, 288), (690, 298), (672, 284), (664, 262), (650, 240), (614, 222), (598, 214), (560, 160)]),
         ("poly", [(605, 215), (612, 243), (490, 322), (476, 297)]),
         ("poly", [(458, 300), (478, 296), (494, 322), (472, 338)]),
         ("poly", [(458, 300), (472, 338), (235, 533), (212, 535), (186, 512), (182, 488), (196, 476)]),
         ("line", [(210, 478), (238, 522)])]
    t += _dim((215, 590), (752, 358), 16)
    return _px(1000, 666, t)


BLUEPRINT_PARAMS: dict[str, dict] = {
    # every traced drawing: one 1.25 px stroke. Width = the image's displayed width in its frame at 1440x900, so the apparent weight matches
    "un-1622372738946-62e02505feb3": dict(width=1440, trace=_kitchen_trace(), stroke=1.25),
    "tt-570487231547645957": dict(width=790, trace=_hutches_trace(), stroke=1.25),
    "tt-570487230627758091": dict(width=600, trace=_sideboard_trace(), stroke=1.25),
    "un-1586864387967-d02ef85d93e8": dict(width=733, trace=_hammer_trace(), stroke=1.25),
    "tt-594572736190496772": dict(width=389, trace=_dresser_trace(), stroke=1.25),
    "tt-594572738206908417": dict(width=389, trace=_backyard_trace(), stroke=1.25),
    "tt-575564470452658184": dict(width=600, trace=_deck_trace(), stroke=1.25),
}

def _kmeans(x: np.ndarray, k: int, seed: int, iters: int = 12) -> np.ndarray:
    """Tiny k-means over (n, 3) float features; returns labels ordered by cluster brightness."""
    rng = np.random.default_rng(seed)
    cen = x[rng.choice(len(x), k, replace=False)].copy()
    for _ in range(iters):
        lab = np.argmin(((x[:, None, :] - cen[None]) ** 2).sum(2), axis=1)
        for j in range(k):
            if (lab == j).any():
                cen[j] = x[lab == j].mean(0)
    order = np.argsort(cen.sum(1))
    rank = np.empty(k, dtype=np.int64)
    rank[order] = np.arange(k)
    return rank[lab]


def _region_edges(rgb: np.ndarray, k: int, mode: int, median: int, seed: int, passes: int = 2) -> np.ndarray:
    """Boundaries between k colour masses: median-flatten, k-means quantise, mode-filter away small regions."""
    im = Image.fromarray(rgb.astype(np.uint8))
    for _ in range(2):
        im = im.filter(ImageFilter.MedianFilter(median))
    a = np.asarray(im, dtype=np.float32)
    h, w, _ = a.shape
    lab = _kmeans(a.reshape(-1, 3)[:: max(1, (h * w) // 6000)], k, seed)  # fit on a sample
    cen = np.stack([a.reshape(-1, 3)[:: max(1, (h * w) // 6000)][lab == j].mean(0) for j in range(k)])
    labels = np.argmin(((a.reshape(-1, 1, 3) - cen[None]) ** 2).sum(2), axis=1).reshape(h, w).astype(np.uint8)
    lim = Image.fromarray(labels, "L")
    for _ in range(passes):
        lim = lim.filter(ImageFilter.ModeFilter(mode))
    labels = np.asarray(lim)
    edge = np.zeros((h, w), dtype=bool)
    edge[:, :-1] |= labels[:, :-1] != labels[:, 1:]
    edge[:-1, :] |= labels[:-1, :] != labels[1:, :]
    return edge


def make_blueprint(photo: Path, out: Path, max_width: int = 900, **opts) -> int:
    """Write a brass line-drawing of `photo` (RGBA WebP, transparent ground, same aspect); returns bytes.

    opts override BP_DEFAULTS: width (working/output px), passes + sigma_r (bilateral smoothing), lo_pct/hi_pct
    (hysteresis percentiles), min_len/min_extent (component filters), max_density (texture rejection),
    erase ((x0,y0,x1,y1) fractions blanked out), silhouette (saturation threshold 0-1; trace the outline of low-saturation pixels,
    optionally only darker than sil_dark or brighter than sil_light, instead of using gradients).
    """
    o = {**BP_DEFAULTS, **opts}
    with Image.open(photo) as im:
        w = min(o["width"], im.width)
        im = im.convert("RGB").resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        rgb = np.asarray(im, dtype=np.float32)
        g = np.asarray(im.convert("L"), dtype=np.float32)
    if o["trace"] is not None:
        # hand-traced architectural line drawing: ("line"|"poly"|"ellipse"|"arc", [(x, y), ...]) in 0-1 fractions,
        # drawn antialiased at 4x so the line is `stroke` px wide at output scale
        h, wd = g.shape
        S, sw = 4, round((o["stroke"] or 1.25) * 4)
        big = Image.new("L", (wd * S, h * S), 0)
        d = ImageDraw.Draw(big)
        for kind, pts in o["trace"]:
            xy = [(x * (wd - 1) * S, y * (h - 1) * S) for x, y in pts]
            if kind == "line":
                d.line(xy, fill=255, width=sw, joint="curve")
            elif kind == "poly":
                d.line(xy + [xy[0]], fill=255, width=sw, joint="curve")
            elif kind == "ellipse":
                d.ellipse([xy[0], xy[1]], outline=255, width=sw)
            elif kind == "arc":  # bbox + start/end degrees packed as the 3rd/4th point's x
                d.arc([xy[0], xy[1]], start=pts[2][0], end=pts[3][0], fill=255, width=sw)
            else:
                raise ValueError(f"unknown trace kind: {kind}")
        a = np.asarray(big.resize((wd, h), Image.BOX), dtype=np.float32) / 255.0
        rgba = np.zeros((h, wd, 4), dtype=np.uint8)
        rgba[..., :3] = BRASS
        rgba[..., 3] = np.round(a * 255 * BLUEPRINT_ALPHA).astype(np.uint8)
        Image.fromarray(rgba, "RGBA").save(out, "WEBP", lossless=True, method=6)
        return out.stat().st_size
    elif o["mask_fn"] is not None:
        # subject mass picked by a colour rule (e.g. red chairs, grey sofa, white dresser): outline the mass
        sat = (rgb.max(2) - rgb.min(2)) / np.maximum(rgb.max(2), 1.0)
        m = o["mask_fn"](rgb, g, sat)
        for _ in range(o["sil_blur"]):
            n = sum(_shifted(m.astype(np.float32), dy, dx) for dy in (-2, -1, 0, 1, 2) for dx in (-2, -1, 0, 1, 2))
            m = n >= 13
        m = _canny_prune(m, o["mask_area"]) if o["mask_area"] else m
        edges = m & ~(_shifted(m, 0, 1) & _shifted(m, 0, -1) & _shifted(m, 1, 0) & _shifted(m, -1, 0))
        if o["canny_too"]:
            gg = 255.0 * (g / 255.0) ** o["gamma"]
            for _ in range(o["passes"]):
                gg = _bilateral(gg, sigma_r=o["sigma_r"])
            edges |= _canny(gg, o["lo_pct"], o["hi_pct"], o["min_len"])
    elif o["regions"]:
        edges = _region_edges(rgb, o["regions"], o["reg_mode"], o["reg_median"], o["reg_seed"], o["reg_passes"])
        if o["canny_too"]:
            gg = _bilateral(_bilateral(255.0 * (g / 255.0) ** o["gamma"], sigma_r=o["sigma_r"]), sigma_r=o["sigma_r"])
            edges |= _canny(gg, o["lo_pct"], o["hi_pct"], max(o["min_len"], 80))
    elif o["silhouette"] is not None:
        # grey/black/silver subject on a saturated (wood) ground: threshold saturation, not brightness
        sat = (rgb.max(2) - rgb.min(2)) / np.maximum(rgb.max(2), 1.0)
        m = _bilateral(sat * 255.0, sigma_r=o["sigma_r"]) < o["silhouette"] * 255.0
        m &= (g < o["sil_dark"]) | (g > o["sil_light"])  # black body or silver, not mid-tone shadow in the ground
        for _ in range(o["sil_blur"]):  # majority filter: smooths the silhouette, removes specks
            n = sum(_shifted(m.astype(np.float32), dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1))
            m = n >= 5
        # outline = mask pixels with at least one background neighbour
        edges = m & ~(_shifted(m, 0, 1) & _shifted(m, 0, -1) & _shifted(m, 1, 0) & _shifted(m, -1, 0))
    else:
        g = 255.0 * (g / 255.0) ** o["gamma"]  # lift shadows so dark cabinets still produce edges
        for _ in range(o["passes"]):
            g = _bilateral(g, sigma_r=o["sigma_r"])
        edges = _canny(g, o["lo_pct"], o["hi_pct"], o["min_len"])
    h, wd = g.shape
    for x0, y0, x1, y1 in o["erase"]:
        edges[int(y0 * h):int(y1 * h), int(x0 * wd):int(x1 * wd)] = False
    # texture (grain, foliage, carpet) is dense with short edges; architectural lines are sparse. Drop busy windows.
    e = edges.astype(np.float32)
    ii = np.pad(e, ((9, 8), (9, 8))).cumsum(0).cumsum(1)
    dens = (ii[17:, 17:] - ii[:-17, 17:] - ii[17:, :-17] + ii[:-17, :-17]) / 289.0
    busy = dens[:h, :wd] > o["max_density"]
    edges = _canny_prune(edges & ~busy, o["min_len"], o["min_extent"])
    # thicken to ~2px so the line survives CSS up-scaling
    thick = edges.copy()
    for dy, dx in ((0, 1), (1, 0), (1, 1)):
        thick |= _shifted(edges, dy, dx)
    rgba = np.zeros(g.shape + (4,), dtype=np.uint8)
    rgba[thick] = (*BRASS, round(255 * BLUEPRINT_ALPHA))
    Image.fromarray(rgba, "RGBA").save(out, "WEBP", lossless=True, method=6)
    return out.stat().st_size


def make_all_blueprints(dest: Path) -> None:
    for name in BLUEPRINTS:
        size = make_blueprint(dest / f"{name}.webp", dest / f"{name}.bp.webp", **BLUEPRINT_PARAMS.get(name, {}))
        print(f"{name}.bp.webp: {size:,} bytes")


if __name__ == "__main__":
    if "--blueprints" in __import__("sys").argv:
        make_all_blueprints(DEST)
    else:
        fetch_all(DEST)
