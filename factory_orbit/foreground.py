"""The two mannequins, lifted out of the source clip and restaged.

Per frame: the matte is smoothed in time (it no longer boils), split into the
front (black tee) and back (grey crew) figures, edge colours are cleaned of
the old background, and each figure is then placed on the photographed floor
by projecting its foot point through the shared camera.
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
        a = alpha * np.clip(sel, 0, 1)
        # drop specks: keep the main connected body
        lab2, n = ndimage.label(a > 0.3)
        if n > 1:
            sizes = ndimage.sum(np.ones_like(lab2), lab2, range(1, n + 1))
            body = lab2 == (1 + int(np.argmax(sizes)))
            near = cv2.dilate(body.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
            a = a * near
        out.append(a)
    return out


def decontaminate(rgb: np.ndarray, alpha: np.ndarray, sigma: float = 6.0) -> np.ndarray:
    """Remove the old background's colour from semi-transparent edge pixels."""
    inv = 1 - alpha
    num = cv2.GaussianBlur(rgb * inv[..., None], (0, 0), sigma)
    den = cv2.GaussianBlur(inv, (0, 0), sigma)[..., None]
    bg = num / np.maximum(den, 1e-4)
    a = np.maximum(alpha, 1e-3)[..., None]
    fg = (rgb - (1 - a) * bg) / a
    edge = ((alpha > 0.02) & (alpha < 0.98))[..., None]
    return np.where(edge, np.clip(fg, 0, 1), rgb)


def figure_stats(a: np.ndarray) -> tuple[float, float, float, float]:
    """(foot_x, foot_y, top_y, height) of one figure's alpha."""
    rows = np.nonzero((a > 0.5).any(1))[0]
    top, bot = rows.min(), rows.max()
    hgt = bot - top
    band = a[int(bot - 0.03 * hgt):bot + 1] > 0.5
    xs = np.nonzero(band.any(0))[0]
    foot_x = 0.5 * (xs.min() + xs.max())
    return float(foot_x), float(bot + 0.5), float(top), float(hgt)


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


def contact_shadow(a_out: np.ndarray, foot, hgt: float) -> np.ndarray:
    """Soft overhead-light shadow on the floor for one placed figure (0..1 darkness)."""
    h, w = a_out.shape
    fx, fy = foot
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # 1) contact: a dark line along each sole (per column, so each shoe gets its own)
    y0 = int(max(fy - 0.06 * hgt, 0))
    band = a_out[y0:int(min(fy + 4, h))] > 0.5
    contact = np.zeros((h, w), np.float32)
    cols = np.nonzero(band.any(0))[0]
    if cols.size:
        sole = y0 + band.shape[0] - 1 - np.argmax(band[::-1, cols], axis=0)
        for d, wgt in ((-3, 0.6), (-2, 0.8), (-1, 1.0), (0, 1.0), (1, 0.8), (2, 0.5)):
            yy_ = np.clip(sole + d, 0, h - 1)
            contact[yy_, cols] = np.maximum(contact[yy_, cols], wgt)
    ao = cv2.GaussianBlur(contact, (0, 0), sigmaX=max(0.004 * hgt, 1.0), sigmaY=max(0.0025 * hgt, 1.0))
    ao = np.clip(ao * 2.2, 0, 1) * 0.80
    ao2 = cv2.GaussianBlur(contact, (0, 0), sigmaX=0.02 * hgt, sigmaY=0.008 * hgt)
    ao2 = np.clip(ao2 * 6.0, 0, 1) * 0.40
    # 2) a soft pool from the ceiling panels, a little behind the figure
    rx, ry = 0.15 * hgt, 0.024 * hgt
    pool = np.exp(-0.5 * (((xx - fx) / rx) ** 2 + ((yy - (fy - 0.006 * hgt)) / ry) ** 2)) * 0.42
    # 3) the body's silhouette laid back onto the floor, very soft
    M2 = np.array([[1, 0, 0], [0, 0.06, fy * 0.94]], np.float32)
    cast = cv2.warpAffine(a_out, M2, (w, h), flags=cv2.INTER_LINEAR)
    cast = cv2.GaussianBlur(cast, (0, 0), 0.028 * hgt) * 0.25
    s = 1 - (1 - np.clip(ao, 0, 1)) * (1 - np.clip(ao2, 0, 1)) * (1 - pool) * (1 - np.clip(cast, 0, 1))
    return s.astype(np.float32)
