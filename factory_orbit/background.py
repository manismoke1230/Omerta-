"""The photo as a stack of depth planes with real lens blur.

Each pixel of the (super-resolved) photo is split between the two nearest of
a set of planes facing the camera, or between floor bands that all lie on the
true floor plane. Every plane is blurred once with the circle of confusion of
its depth, then warped per frame by the homography the moving camera induces.
A plane stack has no holes inside a surface and no shimmer, and the floor is
exact, which is what keeps the mannequins' feet from sliding. Each plane is
continued a little way underneath the planes in front of it, so a camera move
uncovers more of the same surface instead of a hole or a ghost.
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


def push_pull(color: np.ndarray, weight: np.ndarray, levels: int = 9) -> np.ndarray:
    """Fill colour where weight is ~0 from the surrounding weighted colour (smooth, fast)."""
    h, w = weight.shape
    small = (w // 2, h // 2)
    c = cv2.resize(color * weight[..., None], small, interpolation=cv2.INTER_AREA)
    wt = cv2.resize(weight, small, interpolation=cv2.INTER_AREA)
    cs, ws = [c], [wt]
    for _ in range(levels):
        if min(cs[-1].shape[:2]) < 4:
            break
        cs.append(cv2.pyrDown(cs[-1]))
        ws.append(cv2.pyrDown(ws[-1]))
    est = cs[-1] / np.maximum(ws[-1], 1e-6)[..., None]
    for c_i, w_i in zip(cs[-2::-1], ws[-2::-1]):
        up = cv2.pyrUp(est, dstsize=(c_i.shape[1], c_i.shape[0]))
        a = np.clip(w_i * 4, 0, 1)[..., None]
        est = a * (c_i / np.maximum(w_i, 1e-6)[..., None]) + (1 - a) * up
    return cv2.resize(est, (w, h), interpolation=cv2.INTER_LINEAR)


class Layer:
    def __init__(self, rgba, off, n_s, d_s, depth, name):
        self.rgba, self.off, self.n_s, self.d_s, self.depth, self.name = rgba, off, n_s, d_s, depth, name


class BackgroundStack:
    def __init__(self, scene: Scene, tex: np.ndarray, sc: int, cam_mid: Cam, focus: float,
                 aperture: float, roi: tuple[int, int, int, int], n_obj: int = 44, n_floor: int = 6,
                 z_far: float = 16.0, fill_reach: int = 90, inpaint=None, detail_tiles=(), log=print):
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
        inv1 = 1.0 / np.maximum(zmid, 0.5)
        # The depth map's edges are soft ramps several pixels wide. Left alone,
        # a ramp is sliced across intermediate planes that then drift apart into a
        # comb of copies. Inside every depth break each pixel is snapped to the near
        # or the far side. Clear cases go by depth; the ambiguous middle of the ramp
        # goes to whichever side it matches in colour (local means of each side).
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
        objs = np.where(floor < 0.5, inv1, 0).astype(np.float32)
        near = cv2.dilate(objs, k)
        far = cv2.erode(np.where(floor < 0.5, inv1, 1.0).astype(np.float32), k)
        rng_ = np.maximum(near - far, 1e-6)
        brk = ((near - far) > 0.010) & (floor < 0.5)
        t = (inv1 - far) / rng_
        img1 = scene.img[y0:y1, x0:x1].astype(np.float32)
        sure_n = (t > 0.75).astype(np.float32)
        sure_f = (t < 0.20).astype(np.float32)
        box = lambda a: cv2.boxFilter(a, -1, (31, 31), normalize=False)
        mn = box(img1 * sure_n[..., None]) / np.maximum(box(sure_n), 1e-3)[..., None]
        mf = box(img1 * sure_f[..., None]) / np.maximum(box(sure_f), 1e-3)[..., None]
        dn = ((img1 - mn) ** 2).sum(-1)
        df = ((img1 - mf) ** 2).sum(-1)
        go_near = np.where(t > 0.75, True, np.where(t < 0.20, False, dn < df))
        # snap to each side's local mean depth, not its extreme: an extreme would
        # leave a ring at a slightly different depth from the surface it belongs to
        inv_n = box(inv1 * sure_n) / np.maximum(box(sure_n), 1e-3)
        inv_f = box(inv1 * sure_f) / np.maximum(box(sure_f), 1e-3)
        inv_n = np.where(box(sure_n) > 0.5, inv_n, near)
        inv_f = np.where(box(sure_f) > 0.5, inv_f, far)
        inv1 = np.where(brk, np.where(go_near, inv_n, inv_f), inv1)
        self.inv1 = inv1
        inv = up(inv1)
        # clean plate of the far background (nearer machines removed), for what
        # the move uncovers behind them; smooth fill is the fallback
        plate = None
        if inpaint is not None:
            near_m = cv2.dilate((((1 / inv1) < 9.0) & (floor < 0.5)).astype(np.uint8), np.ones((5, 5), np.uint8))
            img_r = scene.img[y0:y1, x0:x1].astype(np.float32)
            plate1 = inpaint(img_r, near_m.astype(np.float32))
            # full-resolution passes where the move uncovers most (beside the figures)
            for cx0, cy0 in detail_tiles:
                cx0, cy0 = cx0 - x0, cy0 - y0
                if cx0 < 0 or cy0 < 0 or cx0 + 512 > img_r.shape[1] or cy0 + 512 > img_r.shape[0]:
                    continue
                t = inpaint(img_r[cy0:cy0 + 512, cx0:cx0 + 512], near_m[cy0:cy0 + 512, cx0:cx0 + 512].astype(np.float32))
                ramp = np.minimum(np.linspace(0, 1, 512) * 8, 1)
                wgt = np.minimum.outer(np.minimum(ramp, ramp[::-1]), np.minimum(ramp, ramp[::-1]))[..., None]
                plate1[cy0:cy0 + 512, cx0:cx0 + 512] = wgt * t + (1 - wgt) * plate1[cy0:cy0 + 512, cx0:cx0 + 512]
            plate = up(plate1)
        floor_s = cv2.GaussianBlur(up(floor), (0, 0), 0.7 * sc)
        tex = tex[y0 * sc:y1 * sc, x0 * sc:x1 * sc].astype(np.float32)

        z_near = max(2.5, float(np.percentile(1 / inv, 0.2)))
        obj_c = np.linspace(1 / z_near, 1 / z_far, n_obj)
        fl = inv[floor_s > 0.5]
        fl_c = np.linspace(fl.max(), max(fl.min(), 1 / z_far), n_floor) if fl.size else np.array([])

        # Objects: every pixel belongs to exactly one plane (1 px feather), so a
        # depth break never turns into a see-through double image. Floor bands are
        # coplanar, so they can share pixels smoothly.
        nearest = np.zeros(inv.shape, np.int16)
        best = np.full(inv.shape, np.inf, np.float32)
        for k, c in enumerate(obj_c):
            d = np.abs(inv - c)
            m = d < best
            nearest[m], best[m] = k, d[m]
        # ...but on a continuous slanted surface hard planes would crack at every
        # boundary, so there neighbouring planes share pixels (tent weights).
        step = abs(obj_c[1] - obj_c[0])
        ker = np.ones((5 * sc + 1, 5 * sc + 1), np.uint8)
        jump = (cv2.dilate(inv, ker) - cv2.erode(inv, ker)) > 1.5 * step
        hard = cv2.GaussianBlur(cv2.dilate(jump.astype(np.uint8), ker).astype(np.float32), (0, 0), 1.5 * sc)
        hard = np.clip(hard * 1.5, 0, 1)
        tents = tent_weights(inv, obj_c)
        specs = []   # (depth, kind, weight map)
        for k, c in enumerate(obj_c):
            w_hard = cv2.GaussianBlur((nearest == k).astype(np.float32), (0, 0), 0.5 * sc)
            w = hard * w_hard + (1 - hard) * tents[k]
            specs.append((1 / c, "obj", w * (1 - floor_s)))
        if fl.size:
            for c, w in zip(fl_c, tent_weights(inv, fl_c)):
                specs.append((1 / c - 1e-3, "floor", w * floor_s))
        specs.sort(key=lambda s: -s[0])          # far -> near

        # backdrop: far plane, opaque, near content inpainted away (last resort)
        far = (1 / inv) > 9.0
        small = cv2.resize(tex, (size[0] // 4, size[1] // 4), interpolation=cv2.INTER_AREA)
        msk = cv2.resize((~far).astype(np.uint8), (size[0] // 4, size[1] // 4), interpolation=cv2.INTER_NEAREST)
        inp = cv2.inpaint((np.clip(small, 0, 1) * 255).astype(np.uint8), msk, 12, cv2.INPAINT_TELEA)
        inp = cv2.resize(inp.astype(np.float32) / 255, size, interpolation=cv2.INTER_CUBIC)
        bd = np.where(far[..., None], tex, inp if plate is None else plate)
        self.coc = lambda z: sc * F0 * aperture * abs(1 / focus - 1 / z)
        k = disk_kernel(self.coc(z_far))
        if k is not None:
            bd = cv2.filter2D(bd, -1, k, borderType=cv2.BORDER_REFLECT)
        bd_rgba = np.dstack([bd, np.ones(bd.shape[:2], np.float32)])
        n_far, d_far = self._plane_far(cam_mid, z_far)
        self.layers = [Layer(bd_rgba, (0, 0), n_far, d_far, z_far, "backdrop")]
        self.has_plate = plate is not None

        reach = fill_reach * sc
        # What a moving camera can uncover behind a pixel is, at most, the farthest
        # surface within reach of it (parallax here is mostly sideways). Each hidden
        # pixel is filled by that one plane only, so a fill can never sit in front
        # of a farther surface that should show.
        far_inv = cv2.erode(inv, cv2.getStructuringElement(cv2.MORPH_RECT, (2 * reach + 1, 2 * (reach // 6) + 1)))
        centers = np.array([1 / d for d, _, _ in specs])
        fill_owner = np.abs(far_inv[..., None] - centers[None, None, :]).argmin(-1)
        cum = np.zeros(inv.shape, np.float32)
        cp, sp = np.cos(scene.pitch), np.sin(scene.pitch)
        for li, (depth, kind, w) in enumerate(specs):
            cum += w
            a = np.where(cum > 1e-4, w / np.maximum(cum, 1e-4), 0).astype(np.float32)
            if a.max() < 1e-3:
                continue
            own = w > 0.5
            # fill behind: continue this plane's content under nearer planes, so
            # what the moving camera uncovers is this surface, not a hole
            dist = cv2.distanceTransform((~own).astype(np.uint8), cv2.DIST_L2, 5)
            behind = (1 - cum) > 0.5
            ext = np.clip((reach - dist) / (0.15 * reach), 0, 1) * behind * (a < 0.02) * (fill_owner == li)
            ext = ext * (floor_s < 0.5)          # the floor needs no under-fill: its bands are coplanar
            col = tex
            if ext.max() > 0 and own.any():
                # continue this surface's colour smoothly into the hidden area (copying
                # texture would copy whatever rim of a nearer object is left on it)
                fill = plate if (plate is not None and depth > 8.5) else push_pull(tex, w * own)
                col = np.where((ext > 0)[..., None], fill, tex)
            alpha = np.maximum(a, ext).astype(np.float32)
            rgba = np.dstack([col * alpha[..., None], alpha])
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
        cover = np.zeros((size[1], size[0]), np.float32)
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
            cover = a[..., 0] + cover * (1 - a[..., 0])
        # hair-thin slivers no plane covers (cracks at depth breaks): fill from
        # around them; wider gaps show the backdrop, which is the clean plate
        hole = (cover < 0.97).astype(np.uint8)
        if self.has_plate:
            k7 = np.ones((7, 7), np.uint8)
            hole = hole & (1 - cv2.dilate(cv2.erode(hole, k7), k7))
        if hole.any():
            half = (size[0] // 2, size[1] // 2)
            sm = cv2.resize(np.clip(out, 0, 1), half, interpolation=cv2.INTER_AREA)
            hm = cv2.dilate(cv2.resize(hole, half, interpolation=cv2.INTER_NEAREST), np.ones((3, 3), np.uint8))
            fill = cv2.inpaint((sm * 255).astype(np.uint8), hm, 5, cv2.INPAINT_TELEA).astype(np.float32) / 255
            fill = cv2.resize(fill, size, interpolation=cv2.INTER_LINEAR)
            k = (np.clip(1 - cover, 0, 1) * hole)[..., None]
            out = out * (1 - k) + fill * k
        return out
