"""The two mannequins, lifted out of the source clip and restaged.

Per frame: the matte is smoothed in time (it no longer boils), split into the
front (black tee) and back (grey crew) figures, the source's metal plates are
removed, edge colours are unmixed from the old background, and each figure is
placed on the photographed floor by projecting a fixed floor point through
the shared camera. The source is slowed (flow-interpolated) so the figures
turn no faster than the camera arcs.
"""
from __future__ import annotations

import cv2
import numpy as np
from scipy import ndimage

FRONT, BACK = 0, 1


def load_rgb(path) -> np.ndarray:
    return cv2.cvtColor(cv2.imread(str(path), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB).astype(np.float32) / 255


def load_alpha(path) -> np.ndarray:
    a = cv2.imread(str(path), cv2.IMREAD_UNCHANGED).astype(np.float32)
    return a / (65535.0 if a.max() > 255 else 255.0)


def split_figures(rgb: np.ndarray, alpha: np.ndarray) -> list[np.ndarray]:
    """Return per-figure alpha (front, back). The figures can touch at an arm."""
    m = alpha > 0.5
    col = ndimage.uniform_filter1d(m.sum(0).astype(np.float32), 9)
    lo, hi = 470, 800
    split = lo + int(np.argmin(col[lo:hi]))
    h, w = alpha.shape
    xs = np.arange(w)[None, :].repeat(h, 0)
    markers = np.zeros((h, w), np.int32)
    markers[m & (xs < split - 30)] = 1
    markers[m & (xs > split + 30)] = 2
    # keep only the largest marker blob per figure (drops stray specks)
    for k in (1, 2):
        lab, n = ndimage.label(markers == k)
        if n > 1:
            sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
            keep = 1 + int(np.argmax(sizes))
            markers[(lab > 0) & (lab != keep)] = 0
    img8 = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    lab = cv2.watershed(cv2.GaussianBlur(img8, (0, 0), 1.0), markers.copy())
    out = []
    for k in (1, 2):
        sel = (lab == k).astype(np.float32)
        sel = cv2.GaussianBlur(cv2.dilate(sel, np.ones((3, 3), np.uint8)), (0, 0), 0.8)
        out.append(alpha * np.clip(sel, 0, 1))
    # a piece cut off from one figure's body belongs to whichever body it is
    # nearest (e.g. a bite of the back figure's sleeve the split gave to the
    # front figure's arm)
    bodies = []
    for a in out:
        lab2, n = ndimage.label(a > 0.3)
        if n > 1:
            sizes = ndimage.sum(np.ones_like(lab2), lab2, range(1, n + 1))
            bodies.append(lab2 == (1 + int(np.argmax(sizes))))
        else:
            bodies.append(lab2 > 0)
    grow = [cv2.dilate(b.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0 for b in bodies]
    dist = [cv2.distanceTransform((~b).astype(np.uint8), cv2.DIST_L2, 5) for b in bodies]
    to0 = dist[0] <= dist[1]
    stray = (out[0] * ~grow[0]) + (out[1] * ~grow[1])
    out = [out[0] * grow[0] + stray * to0, out[1] * grow[1] + stray * ~to0]
    return [np.clip(a, 0, 1).astype(np.float32) for a in out]


def decontaminate(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Foreground colour with the old background unmixed from the edges (multilevel estimate)."""
    from pymatting import estimate_foreground_ml
    fg = estimate_foreground_ml(rgb.astype(np.float64), np.clip(alpha, 0, 1).astype(np.float64))
    return np.clip(fg, 0, 1).astype(np.float32)


def clean_figure(rgb: np.ndarray, a: np.ndarray, raw: np.ndarray | None = None) -> np.ndarray:
    """Drop the source's metal plate from around the shoes, then choke the edge by ~1 px.

    With `raw` (the untouched source frame) the plate is keyed on its real,
    light-grey colour, and only semi-transparent pixels are touched: the matte
    keeps the plate at ~30 % opacity, and edge unmixing paints those pixels as
    dark as the shoes, so the cleaned colours alone can't tell them apart.
    """
    rows = np.nonzero((a > 0.5).any(1))[0]
    if rows.size == 0:
        return a
    top, bot = rows.min(), rows.max()
    hgt = bot - top
    y0 = int(bot - (0.09 if raw is not None else 0.075) * hgt)
    src = rgb if raw is None else raw
    luma = src[..., 0] * 0.2126 + src[..., 1] * 0.7152 + src[..., 2] * 0.0722
    if raw is None:
        keep = np.clip((0.40 - luma[y0:]) / 0.12, 0, 1)      # shoes and hems are dark, the plate is not
    else:
        keep = np.clip((0.30 - luma[y0:]) / 0.10, 0, 1)
        # solid pixels are kept unless bright: shoes and hems never are, the plate's edge is
        solid = np.clip((a[y0:] - 0.85) / 0.10, 0, 1) * np.clip((0.46 - luma[y0:]) / 0.08, 0, 1)
        keep = np.maximum(keep, solid)
    keep = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 0.8)
    out = a.copy()
    ramp = np.clip((np.arange(out.shape[0] - y0) - 0.0) / max((0.006 if raw is not None else 0.02) * hgt, 1),
                   0, 1)[:, None]
    out[y0:] = out[y0:] * (1 - ramp + ramp * keep)
    if raw is not None:
        # the plate's lit front edge survives as a thin horizontal sliver; shoes are tall
        opened = cv2.morphologyEx(out[y0:], cv2.MORPH_OPEN, np.ones((9, 1), np.uint8))
        out[y0:] = np.minimum(out[y0:], opened * ramp + out[y0:] * (1 - ramp))
    # drop plate crumbs no longer attached to the body
    lab, n = ndimage.label(out > 0.3)
    if n > 1:
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
        body = lab == (1 + int(np.argmax(sizes)))
        out *= cv2.dilate(body.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    # ~1 px choke: halfway to a 3x3 erosion
    out = 0.5 * out + 0.5 * cv2.erode(out, np.ones((3, 3), np.uint8))
    return out


def shoe_contacts(a: np.ndarray, bot: int, hgt: float) -> list[tuple[float, float]]:
    """Floor contact point of each of the two shoes (lowest rows' centroid)."""
    y0 = int(bot - 0.05 * hgt)
    band = a[y0:bot + 1] > 0.5
    cols = np.nonzero(band.any(0))[0]
    colsum = band.sum(0)[cols.min():cols.max() + 1]
    q = len(colsum) // 4
    cut = cols.min() + q + int(np.argmin(colsum[q:len(colsum) - q])) if len(colsum) > 8 else cols.min() + len(colsum) // 2
    pts = []
    for c0, c1 in ((cols.min(), cut), (cut, cols.max() + 1)):
        sub = band[:, c0:c1]
        valid = sub.any(0)
        if not valid.any():
            continue
        last = sub.shape[0] - 1 - np.argmax(sub[::-1], axis=0)
        y = y0 + last[valid]
        xs = np.arange(c0, c1)[valid]
        sel = y >= y.max() - 2
        pts.append((float(xs[sel].mean()), float(y[sel].mean()) + 0.5))
    return pts


def figure_stats(a: np.ndarray) -> tuple[float, float, float, float]:
    """(foot_x, foot_y, top_y, height) of one figure; the foot is midway between the shoes' contacts.

    Anchoring between the shoes (not on the lower one) halves how far either
    shoe can drift against the floor when the source's turn and the camera's
    arc disagree slightly.
    """
    rows = np.nonzero((a > 0.5).any(1))[0]
    top, bot = rows.min(), rows.max()
    hgt = bot - top
    pts = shoe_contacts(a, bot, hgt)
    foot_x = float(np.mean([p[0] for p in pts]))
    foot_y = float(np.mean([p[1] for p in pts]))
    return foot_x, foot_y, float(top), float(hgt)


def beanie_shade(rgb: np.ndarray, a: np.ndarray, top: float, hgt: float) -> np.ndarray:
    """Give the flat, pasted-looking beanie volume and a soft shadow on the brow."""
    h, w = a.shape
    y0 = int(max(top - 4, 0))
    y1 = int(min(top + 0.17 * hgt, h))
    band_a = a[y0:y1]
    band = rgb[y0:y1]
    cols = np.nonzero((band_a > 0.5).any(0))[0]
    if cols.size < 10:
        return rgb
    x0, x1 = cols.min(), cols.max() + 1
    sub = band[:, x0:x1]
    sa = band_a[:, x0:x1]
    mx = sub.max(-1); mn = sub.min(-1)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    skin = (mx > 0.62) & (sat < 0.22) & (sa > 0.5)
    # per column: cuff bottom = first row where >= 14 consecutive skin rows begin, below some beanie
    rows = sub.shape[0]
    cuff = np.full(sub.shape[1], -1, np.int32)
    run_need = 14
    for j in range(sub.shape[1]):
        s = skin[:, j]
        if not (sa[:, j] > 0.5).any():
            continue
        seen_beanie = False
        run = 0
        for i in range(rows):
            if sa[i, j] > 0.5 and not s[i]:
                seen_beanie = True
                run = 0
            elif seen_beanie and s[i]:
                run += 1
                if run >= run_need:
                    cuff[j] = i - run_need + 1
                    break
    ok = cuff > 0
    if ok.sum() < 10:
        return rgb
    xs = np.arange(sub.shape[1])
    # the cuff line is smooth: fit a parabola across the face
    p = np.polyfit(xs[ok], cuff[ok], 2)
    line = np.polyval(p, xs)
    face = np.zeros(sub.shape[1], bool)
    face[ok] = True
    face = ndimage.binary_dilation(face, iterations=6)
    yy = np.arange(rows)[:, None].astype(np.float32)
    d = yy - line[None, :]                     # >0 below the cuff
    L = 0.016 * hgt
    shadow = np.where((d > -1) & (d < L), 1 - 0.30 * np.clip(1 - d / L, 0, 1) ** 1.6, 1.0)
    shadow = np.where(face[None, :] & skin, shadow, 1.0)
    # curvature on the knit: darker toward the sides and the cuff edge
    beanie = (sa > 0.5) & (d < 0)
    cx = 0.5 * (x0 + x1) - x0
    half = max(0.5 * (x1 - x0), 1)
    xr = np.abs(xs - cx) / half
    vol = 1 - 0.20 * np.clip(xr, 0, 1) ** 3
    top_y = (yy - (top - y0)) / np.maximum(line[None, :] - (top - y0), 1)
    vol = vol[None, :] * (1.04 - 0.10 * np.clip(top_y, 0, 1) ** 2)
    cuffband = np.clip(1 - np.abs(d + 0.006 * hgt) / (0.006 * hgt), 0, 1)
    vol = vol * (1 - 0.10 * cuffband)
    mult = np.where(beanie, vol, shadow).astype(np.float32)
    mult = cv2.GaussianBlur(mult, (0, 0), 1.2)
    out = rgb.copy()
    out[y0:y1, x0:x1] *= mult[..., None]
    return out


def place(rgb: np.ndarray, a: np.ndarray, foot_src, s: float, roll: float, foot_dst, size):
    """Warp one figure (premultiplied) so foot_src lands on foot_dst at scale s."""
    pre = np.dstack([rgb * a[..., None], a]).astype(np.float32)
    if s < 1:
        sig = 0.45 * np.sqrt(max(1 / s ** 2 - 1, 0))
        pre = cv2.GaussianBlur(pre, (0, 0), sig)
    c, sn = np.cos(roll) * s, np.sin(roll) * s
    A = np.array([[c, -sn, 0], [sn, c, 0]], np.float64)
    A[:, 2] = np.asarray(foot_dst) - A[:, :2] @ np.asarray(foot_src)
    out = cv2.warpAffine(pre, A, size, flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT)
    out[..., 3] = np.clip(out[..., 3], 0, 1)
    out[..., :3] = np.clip(out[..., :3], 0, None)
    return out


def contact_shadow(a_out: np.ndarray, foot, hgt: float, pool_amt: float = 0.13, pool_rx: float = 0.14,
                   taper: bool = False, falloff: float = 16.0) -> np.ndarray:
    """Floor darkening for one placed figure (0..1).

    Darkness falls off with distance from the shoe outline, measured on a
    floor foreshortened 3:1 (the floor recedes, so shadows are flat ellipses):
    ~65 % within 3 px, ~35 % at 10 px, nearly gone by 40 px. A faint, wide
    pool from the ceiling panels sits under the pair of shoes. On a plain
    floor (`taper`), the working box is larger and faded to zero at its edges
    so it can never show as a rectangle.
    """
    h, w = a_out.shape
    fx, fy = foot
    pad = int((0.40 if taper else 0.25) * hgt)
    x0, x1 = int(max(fx - pad, 0)), int(min(fx + pad, w))
    y0 = int(max(fy - (0.16 if taper else 0.12) * hgt, 0))
    y1 = int(min(fy + (0.10 if taper else 0.06) * hgt, h))
    out = np.zeros((h, w), np.float32)
    if x1 <= x0 or y1 <= y0:
        return out
    sub = a_out[y0:y1, x0:x1]
    yy = np.arange(y0, y1, dtype=np.float32)[:, None]
    shoes = (sub > 0.5) & (yy > fy - 0.06 * hgt)
    if not shoes.any():
        return out
    k = 3  # vertical foreshortening
    st = cv2.resize(shoes.astype(np.uint8), (sub.shape[1], sub.shape[0] * k), interpolation=cv2.INTER_NEAREST)
    d = cv2.distanceTransform((1 - st).astype(np.uint8), cv2.DIST_L2, 5)
    d = cv2.resize(d, (sub.shape[1], sub.shape[0]), interpolation=cv2.INTER_AREA) * (32 / 32)
    scale = hgt / 900.0
    dk = d / max(scale, 0.5)
    dark = 0.40 * np.exp(-dk / 4.0) + 0.50 * np.exp(-dk / falloff)
    # light from above: no shadow above the soles' own height except right at the contact
    above = np.clip((fy - 0.012 * hgt - yy) / (0.02 * hgt), 0, 1)
    dark = dark * (1 - 0.85 * above)
    xx = np.arange(x0, x1, dtype=np.float32)[None, :]
    pool = pool_amt * np.exp(-0.5 * (((xx - fx) / (pool_rx * hgt)) ** 2
                                     + ((yy - (fy - 0.006 * hgt)) / (0.022 * hgt)) ** 2))
    val = 1 - (1 - np.clip(dark, 0, 0.8)) * (1 - pool)
    if taper:
        ty = np.sin(np.linspace(0, np.pi, y1 - y0))[:, None] ** 0.5
        tx = np.sin(np.linspace(0, np.pi, x1 - x0))[None, :] ** 0.5
        val = val * ty * tx
    out[y0:y1, x0:x1] = val
    return cv2.GaussianBlur(out, (0, 0), 0.8)


class SourceClip:
    """Clean foreground and matte of the source, readable at fractional frame numbers.

    The figures are slowed down to match the camera arc the photo can support.
    In-between frames are made by warping the two neighbours along their
    optical flow (computed on the figures only, over flat grey) and blending.
    """

    def __init__(self, src_dir, alpha_dir):
        self.src_dir, self.alpha_dir = src_dir, alpha_dir
        self.cache, self.flows = {}, {}
        self.dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)

    def _raw(self, k):
        # at the ends of the clip, the missing neighbour is the frame itself
        while k > 1 and not (self.alpha_dir / f"{k:04d}.png").exists():
            k -= 1
        k = max(k, 1)
        if k not in self.cache:
            rgb = load_rgb(self.src_dir / f"{k:04d}.png")
            a = load_alpha(self.alpha_dir / f"{k:04d}.png")
            self.cache[k] = (rgb, a)
            for j in [j for j in self.cache if isinstance(j, int) and abs(j - k) > 4]:
                del self.cache[j]
        return self.cache[k]

    def frame(self, k):
        """Integer source frame (1-based): clean foreground colour, matte smoothed over 3 frames."""
        if ("f", k) not in self.cache:
            rgb, a = self._raw(k)
            a = 0.25 * self._raw(k - 1)[1] + 0.5 * a + 0.25 * self._raw(k + 1)[1]
            self.cache[("f", k)] = (decontaminate(rgb, a), a)
            for j in [j for j in self.cache if isinstance(j, tuple) and abs(j[1] - k) > 2]:
                del self.cache[j]
        return self.cache[("f", k)]

    def _flow(self, k):
        if k not in self.flows:
            ims = []
            for j in (k, k + 1):
                rgb, a = self.frame(j)
                g = (rgb * a[..., None] + 0.5 * (1 - a[..., None])).mean(-1)
                ims.append((g * 255).astype(np.uint8))
            self.flows = {k: self.dis.calc(ims[0], ims[1], None)}
        return self.flows[k]

    def at(self, tau: float):
        k = int(np.floor(tau))
        f = tau - k
        if f < 1e-3:
            return self.frame(k)
        if f > 1 - 1e-3:
            return self.frame(k + 1)
        F = self._flow(k)
        h, w = F.shape[:2]
        gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
        out = []
        for (rgb, a), d in ((self.frame(k), -f), (self.frame(k + 1), 1 - f)):
            mx = (gx + np.float32(d) * F[..., 0]).astype(np.float32)
            my = (gy + np.float32(d) * F[..., 1]).astype(np.float32)
            st = np.dstack([rgb * a[..., None], a]).astype(np.float32)
            out.append(cv2.remap(st, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE))
        st = (1 - f) * out[0] + f * out[1]
        a = np.clip(st[..., 3], 0, 1)
        fg = st[..., :3] / np.maximum(a, 1e-3)[..., None]
        return np.clip(fg, 0, 1), a
