"""The photo as a stack of depth planes with real lens blur.

Each pixel of the (super-resolved) photo is split between the two nearest of
a set of planes facing the camera, or between floor bands that all lie on the
true floor plane. Every plane is blurred once with the circle of confusion of
its depth, then warped per frame by the homography the moving camera induces.
A plane stack has no holes inside a surface and no shimmer, and the floor is
exact, which is what keeps the mannequins' feet from sliding.
"""
from __future__ import annotations

import cv2
import numpy as np

from .camera import Cam
from .scene import CAM_H, F0, Scene


def disk_kernel(diam: float) -> np.ndarray | None:
    if diam < 0.8:
        return None
    r = diam / 2
    n = int(np.ceil(r)) + 1
    y, x = np.mgrid[-n:n + 1, -n:n + 1]
    k = np.clip(r + 0.5 - np.sqrt(x * x + y * y), 0, 1).astype(np.float32)
    return k / k.sum()


def tent_weights(inv: np.ndarray, centers: np.ndarray) -> list[np.ndarray]:
    """Linear interpolation weights of inv between neighbouring centers (descending order ok)."""
    order = np.argsort(centers)
    c = centers[order]
    x = np.clip(inv, c[0], c[-1])
    idx = np.clip(np.searchsorted(c, x) - 1, 0, len(c) - 2)
    t = (x - c[idx]) / (c[idx + 1] - c[idx])
    out = [np.zeros_like(inv, dtype=np.float32) for _ in c]
    for i in range(len(c) - 1):
        m = idx == i
        out[i][m] += (1 - t[m]).astype(np.float32)
        out[i + 1][m] += t[m].astype(np.float32)
    res = [None] * len(c)
    for j, o in enumerate(order):
        res[o] = out[j]
    return res


class Layer:
    def __init__(self, rgba, off, n_s, d_s, depth, name):
        self.rgba, self.off, self.n_s, self.d_s, self.depth, self.name = rgba, off, n_s, d_s, depth, name


class BackgroundStack:
    def __init__(self, scene: Scene, tex: np.ndarray, sc: int, cam_mid: Cam, focus: float,
                 aperture: float, roi: tuple[int, int, int, int], n_obj: int = 14, n_floor: int = 6,
                 z_far: float = 16.0, log=print):
        self.scene, self.sc = scene, sc
        x0, y0, x1, y1 = roi
        self.roi = roi
        M = scene.cam_axes()
        self.M = M
        fwd = cam_mid.R[2]                      # mid camera forward, world
        # per-pixel depth along the mid camera axis
        zmid = (scene.X - cam_mid.C[0]) * fwd[0] + (scene.Y - cam_mid.C[1]) * fwd[1] + (scene.Z - cam_mid.C[2]) * fwd[2]
        zmid = zmid[y0:y1, x0:x1]
        floor = scene.floor_mask[y0:y1, x0:x1].astype(np.float32)
        size = ((x1 - x0) * sc, (y1 - y0) * sc)
        up = lambda a: cv2.resize(a.astype(np.float32), size, interpolation=cv2.INTER_LINEAR)
        inv = up(1.0 / np.maximum(zmid, 0.5))
        floor_s = cv2.GaussianBlur(up(floor), (0, 0), 0.7 * sc)
        tex = tex[y0 * sc:y1 * sc, x0 * sc:x1 * sc].astype(np.float32)

        z_near = max(2.5, float(np.percentile(1 / inv, 0.2)))
        obj_c = np.linspace(1 / z_near, 1 / z_far, n_obj)
        fl = inv[floor_s > 0.5]
        fl_c = np.linspace(fl.max(), max(fl.min(), 1 / z_far), n_floor) if fl.size else np.array([])

        specs = []   # (depth, kind, weight map)
        for c, w in zip(obj_c, tent_weights(inv, obj_c)):
            specs.append((1 / c, "obj", w * (1 - floor_s)))
        if fl.size:
            for c, w in zip(fl_c, tent_weights(inv, fl_c)):
                specs.append((1 / c - 1e-3, "floor", w * floor_s))
        specs.sort(key=lambda s: -s[0])          # far -> near

        # backdrop: far plane, opaque, near content inpainted away
        far = (1 / inv) > 9.0
        small = cv2.resize(tex, (size[0] // 4, size[1] // 4), interpolation=cv2.INTER_AREA)
        msk = cv2.resize((~far).astype(np.uint8), (size[0] // 4, size[1] // 4), interpolation=cv2.INTER_NEAREST)
        inp = cv2.inpaint((np.clip(small, 0, 1) * 255).astype(np.uint8), msk, 12, cv2.INPAINT_TELEA)
        inp = cv2.resize(inp.astype(np.float32) / 255, size, interpolation=cv2.INTER_CUBIC)
        bd = np.where(far[..., None], tex, inp)
        self.coc = lambda z: sc * F0 * aperture * abs(1 / focus - 1 / z)
        k = disk_kernel(self.coc(z_far))
        if k is not None:
            bd = cv2.filter2D(bd, -1, k, borderType=cv2.BORDER_REFLECT)
        bd_rgba = np.dstack([bd, np.ones(bd.shape[:2], np.float32)])
        n_far, d_far = self._plane_far(cam_mid, z_far)
        self.layers = [Layer(bd_rgba, (0, 0), n_far, d_far, z_far, "backdrop")]

        cum = np.zeros(inv.shape, np.float32)
        cp, sp = np.cos(scene.pitch), np.sin(scene.pitch)
        for depth, kind, w in specs:
            cum += w
            a = np.where(cum > 1e-4, w / np.maximum(cum, 1e-4), 0).astype(np.float32)
            if a.max() < 1e-3:
                continue
            rgba = np.dstack([tex * a[..., None], a])
            k = disk_kernel(self.coc(depth))
            if k is not None:
                rgba = cv2.filter2D(rgba, -1, k, borderType=cv2.BORDER_CONSTANT)
            ys, xs = np.nonzero(rgba[..., 3] > 1 / 1024)
            if ys.size == 0:
                continue
            by0, by1, bx0, bx1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
            rgba = np.ascontiguousarray(rgba[by0:by1, bx0:bx1])
            if kind == "floor":
                n_s, d_s = np.array([0.0, cp, -sp]), CAM_H
            else:
                n_s, d_s = self._plane_far(cam_mid, depth)
            self.layers.append(Layer(rgba, (bx0, by0), n_s, d_s, depth, f"{kind}@{depth:.1f}m"))
        log(f"background: {len(self.layers)} planes, focus {focus:.2f} m, "
            f"CoC far {self.coc(z_far) / sc:.1f} px (photo scale)")

    def _plane_far(self, cam_mid: Cam, depth: float):
        fwd = cam_mid.R[2]
        n_s = self.M.T @ fwd
        d_s = depth + fwd @ cam_mid.C
        return n_s, d_s

    def render(self, cam: Cam, size: tuple[int, int]) -> np.ndarray:
        K0 = self.scene.K0()
        x0, y0 = self.roi[0], self.roi[1]
        out = None
        for L in self.layers:
            H = cam.plane_homography(K0, self.M, L.n_s, L.d_s)
            ox, oy = L.off
            S = np.array([[1 / self.sc, 0, x0 + ox / self.sc], [0, 1 / self.sc, y0 + oy / self.sc], [0, 0, 1]])
            Ht = H @ S
            w = cv2.warpPerspective(L.rgba, Ht, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
            if out is None:
                out = w[..., :3].copy()
                if L.name == "backdrop":
                    # outside the padded photo: extend the backdrop's edge
                    w2 = cv2.warpPerspective(L.rgba, Ht, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
                    out = w2[..., :3].copy()
                continue
            a = w[..., 3:4]
            out = w[..., :3] + out * (1 - a)
        return out
