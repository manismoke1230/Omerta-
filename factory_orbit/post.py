"""Camera and film response applied to the finished composite.

The point is that both layers pass through the same "camera": one lens
(softness, vignette, a trace of lateral colour, highlight bloom), one tone
curve and one grain field. A pasted layer gives itself away when it is sharper,
cleaner or differently graded than what sits behind it.
"""
from __future__ import annotations

import cv2
import numpy as np


def srgb_to_lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(x):
    x = np.clip(x, 0, None)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


class Look:
    def __init__(self, size, seed=7, grain=0.55, exposure=0.95, bloom=1.0, vignette=0.12):
        w, h = size
        self.size = size
        self.rng = np.random.default_rng(seed)
        self.grain, self.exposure, self.bloom, self.vig = grain, exposure, bloom, vignette
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        cx, cy = (w - 1) / 2, (h - 1) / 2
        r = np.sqrt(((xx - cx) / cx) ** 2 * (w / h) ** 2 + ((yy - cy) / cy) ** 2)
        r = r / r.max()
        self.vmask = (1 - vignette * r ** 2.2).astype(np.float32)[..., None]
        # lateral chromatic aberration maps (red out, blue in)
        def scale_map(k):
            return (cx + (xx - cx) * k).astype(np.float32), (cy + (yy - cy) * k).astype(np.float32)
        self.ca_r = scale_map(1 / 1.0008)
        self.ca_b = scale_map(1 / 0.9992)

    def __call__(self, img: np.ndarray) -> np.ndarray:
        # lens: slight overall softness and lateral colour
        img = cv2.GaussianBlur(img, (0, 0), 0.38)
        r = cv2.remap(img[..., 0], *self.ca_r, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
        b = cv2.remap(img[..., 2], *self.ca_b, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
        img = np.dstack([r, img[..., 1], b])

        lin = srgb_to_lin(np.clip(img, 0, 1)) * self.exposure
        # bloom + warm halation from the ceiling panels and bright fabric
        bright = np.clip(lin - 0.62, 0, None)
        if self.bloom > 0 and bright.max() > 0:
            small = cv2.resize(bright, (self.size[0] // 4, self.size[1] // 4), interpolation=cv2.INTER_AREA)
            b1 = cv2.resize(cv2.GaussianBlur(small, (0, 0), 4), self.size, interpolation=cv2.INTER_LINEAR)
            b2 = cv2.resize(cv2.GaussianBlur(small, (0, 0), 16), self.size, interpolation=cv2.INTER_LINEAR)
            lin = lin + self.bloom * (0.22 * b1 * np.array([1.0, 0.92, 0.85]) + 0.12 * b2 * np.array([1.0, 0.75, 0.6]))
        lin = lin * self.vmask

        # tone: soft shoulder, film toe, a little contrast
        x = lin
        y = x * (1 + x / 1.15 ** 2) / (1 + x)           # extended Reinhard shoulder, white at 1.15
        s = lin_to_srgb(y)
        s = s + 0.24 * (s * s * (3 - 2 * s) - s)          # gentle S
        s = 0.010 + 0.985 * s                            # lifted black, no pure white

        # colour: desaturate a touch (more in highlights), cool shadows / warm highlights
        luma = (s * np.array([0.2126, 0.7152, 0.0722])).sum(-1, keepdims=True)
        sat = 0.93 - 0.06 * np.clip((luma - 0.75) / 0.25, 0, 1)
        s = luma + (s - luma) * sat
        sh = np.clip(1 - luma / 0.45, 0, 1)
        hi = np.clip((luma - 0.55) / 0.45, 0, 1)
        s = s + sh * np.array([-0.006, 0.002, 0.010]) + hi * np.array([0.010, 0.004, -0.008])

        # grain: luminance-shaped, slightly correlated, mostly mono
        if self.grain > 0:
            h, w = s.shape[:2]
            n = self.rng.standard_normal((h, w, 1)).astype(np.float32)
            c = self.rng.standard_normal((h, w, 3)).astype(np.float32)
            n = cv2.GaussianBlur(n, (0, 0), 0.55)[..., None] * 1.5
            c = cv2.GaussianBlur(c, (0, 0), 1.0) * 1.4
            amp = (0.011 + 0.017 * np.sqrt(np.clip(luma * (1 - luma), 0, None)) * 2) * self.grain
            s = s + amp * (n + 0.30 * c)
        return np.clip(s, 0, 1).astype(np.float32)
