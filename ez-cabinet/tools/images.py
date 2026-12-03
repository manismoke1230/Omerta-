#!/usr/bin/env python3
"""Download the site photos and encode them as WebP into src/img/.

Run: python3 ez-cabinet/tools/images.py
Uses curl so the environment's proxy settings apply.
"""
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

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


PHOTOS: dict[str, tuple[str, int]] = {}
for _id in TT_IDS:
    PHOTOS[f"tt-{_id}.webp"] = (_TT.format(id=_id), 1200)
for _id in UN_IDS:
    PHOTOS[f"un-{_id}.webp"] = (_UN.format(id=_id, w=2 * _un_width(_id)), _un_width(_id))


def encode(src: Path, out: Path, max_width: int, quality: int = 62) -> int:
    """Resize to at most max_width and save as WebP; returns bytes written."""
    with Image.open(src) as im:
        im = im.convert("RGB")
        if im.width > max_width:
            im = im.resize((max_width, round(im.height * max_width / im.width)), Image.LANCZOS)
        im.save(out, "WEBP", quality=quality, method=6)
    return out.stat().st_size


def fetch_all(dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (url, width) in PHOTOS.items():
            raw = Path(tmp) / name
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(raw), url], check=True)
            size = encode(raw, dest / name, width)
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
                   max_density=0.17, gamma=0.6, erase=(), silhouette=None, sil_blur=0, sil_dark=255, sil_light=0)
BLUEPRINT_PARAMS: dict[str, dict] = {
    "un-1622372738946-62e02505feb3": dict(width=1000),
    # hammer: trace the grey/black/silver tool against the saturated wood, ignore grain
    "un-1586864387967-d02ef85d93e8": dict(silhouette=0.4, sil_dark=60, sil_light=150, sigma_r=25, sil_blur=3,
                                          min_len=60, min_extent=40,
                                          erase=[(0, 0, 1, 0.14), (0, 0.86, 1, 1), (0, 0, 0.14, 1), (0.78, 0, 1, 1)]),
    # dresser: drop the floor-plank / rug fan, keep the furniture and wall lines
    "tt-594572736190496772": dict(width=500, sigma_r=36, min_len=55, min_extent=35, max_density=0.13, hi_pct=93,
                                  erase=[(0, 0.7, 1, 1), (0, 0.55, 0.35, 1)]),
    # backyard and deck: foliage, gravel, slats and boards are texture; keep fence, table and furniture masses
    "tt-594572738206908417": dict(width=500, sigma_r=36, min_len=50, min_extent=30, max_density=0.13, hi_pct=91,
                                  erase=[(0, 0, 1, 0.3)]),
    "tt-575564470452658184": dict(width=560, sigma_r=36, min_len=55, min_extent=40, max_density=0.12, hi_pct=94),
}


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
    if o["silhouette"] is not None:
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
