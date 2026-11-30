"""The factory photo as a small 3D set.

The phone photo is lifted to 3D with a monocular depth map whose scale is
fixed by geometry, not guessed: the floor and the ceiling are both planes, so
their disparity rows meet at the horizon. From that, the camera pitch and a
metric depth for every pixel follow once a camera height is assumed.

World axes: X right, Y down (photo camera at Y = 0, floor at Y = CAM_H),
Z forward and level.
"""
from __future__ import annotations

import cv2
import numpy as np

F0 = 1150.0          # focal length of the photo, px (phone main camera)
CAM_H = 1.5          # photo camera height above the floor, m

# Regions of the client photo (1537 x 864) that are plainly floor / ceiling tiles.
FLOOR_BOXES = [(0, 720, 260, 864), (470, 810, 650, 864), (0, 760, 40, 864)]   # x0, y0, x1, y1
CEILING_BOXES = [(20, 10, 560, 230)]

# Hand roto for the depth map. The cream ink bottles on top of each printer are
# the same colour as the wall behind them, and the depth model merges their tops
# into the wall; left alone they smear across the wall as the camera moves.
# Each box (photo px) takes the depth of the cabinet top just below it.
DEPTH_FIXES = [
    (283, 426, 404, 476),   # middle printer: ink tank cluster
    (421, 438, 440, 478),   # middle printer: spray can
    (115, 459, 209, 499),   # printer 3: ink tanks
    (18, 460, 105, 496),    # printer 1: ink tanks
]


def calibrate(disp: np.ndarray) -> tuple[float, float, float]:
    """(horizon row, floor slope, disparity at horizon) from two planes.

    For a level-rolled camera, disparity on a horizontal plane is linear in
    the image row and reaches the depth model's offset exactly at the horizon,
    so the floor line and the ceiling line cross there.
    """
    def fit(boxes):
        ys, ds = [], []
        for x0, y0, x1, y1 in boxes:
            v = np.arange(y0, y1)[:, None].repeat(x1 - x0, 1)
            ys.append(v.ravel())
            ds.append(disp[y0:y1, x0:x1].ravel())
        y, d = np.concatenate(ys).astype(np.float64), np.concatenate(ds).astype(np.float64)
        return np.polyfit(y, d, 1)
    fs, fb = fit(FLOOR_BOXES)
    cs, cb = fit(CEILING_BOXES)
    y_h = (cb - fb) / (fs - cs)
    return float(y_h), float(fs), float(fs * y_h + fb)


class Scene:
    """Depth, world coordinates and floor mask for the (padded) photo."""

    def __init__(self, img: np.ndarray, disp: np.ndarray, pad_left: int, pad_bottom: int):
        Y_H, FLOOR_SLOPE, DISP_B = calibrate(disp)
        self.horizon = Y_H
        h0, w0 = disp.shape
        self.pad_left, self.pad_bottom = pad_left, pad_bottom
        self.cx0, self.cy0 = (w0 - 1) / 2, (h0 - 1) / 2
        self.pitch = float(np.arctan((Y_H - self.cy0) / F0))
        cp, sp = np.cos(self.pitch), np.sin(self.pitch)

        # mirror-pad colour and disparity (left: far wall, bottom: floor)
        img_p = np.pad(img, ((0, pad_bottom), (pad_left, 0), (0, 0)), mode="symmetric")
        disp_p = np.pad(disp, ((0, pad_bottom), (pad_left, 0)), mode="symmetric")
        self.img = img_p
        self.H, self.W = disp_p.shape

        v, u = np.mgrid[0:self.H, 0:self.W].astype(np.float64)
        u -= pad_left
        dx = (u - self.cx0) / F0
        dy = (v - self.cy0) / F0
        s = FLOOR_SLOPE * F0 * CAM_H / cp
        inv = (disp_p - DISP_B) / s
        inv_floor = (dy * cp - sp) / CAM_H
        floor = (v > Y_H + 25) & (np.abs(inv - inv_floor) < 0.06 * np.maximum(inv_floor, 1e-3))
        # the concrete is grey: anything strongly coloured near the floor (the red
        # stool's legs, fabric) stands on it rather than being part of it
        mx, mn = img_p.max(-1), img_p.min(-1)
        sat = (mx - mn) / np.maximum(mx, 1e-3)
        coloured = cv2.dilate((sat > 0.24).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
        floor &= ~coloured
        floor |= v >= h0                      # padded rows are floor by construction
        self.floor_mask = floor
        inv = np.where(floor, inv_floor, inv)
        for bx0, by0, bx1, by1 in DEPTH_FIXES:
            xs = slice(bx0 + pad_left, bx1 + pad_left)
            below = inv[by1 + 3:by1 + 15, xs]
            inv[by0:by1, xs] = np.median(below)
        self.inv = np.clip(inv, 1 / 30.0, 1 / 2.5)   # inverse z-depth in the photo camera
        z = 1 / self.inv
        self.dx, self.dy = dx, dy
        self.X = z * dx
        self.Y = z * (dy * cp - sp)
        self.Z = z * (dy * sp + cp)

    # photo camera axes expressed in world coordinates (columns)
    def cam_axes(self) -> np.ndarray:
        cp, sp = np.cos(self.pitch), np.sin(self.pitch)
        return np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]], dtype=np.float64)

    def K0(self) -> np.ndarray:
        return np.array([[F0, 0, self.cx0 + self.pad_left], [0, F0, self.cy0], [0, 0, 1]])

    def world_to_photo(self, p):
        """World point -> padded photo pixel (u, v)."""
        M = self.cam_axes()
        xc = M.T @ np.asarray(p, dtype=np.float64)
        return (self.cx0 + self.pad_left + F0 * xc[0] / xc[2], self.cy0 + F0 * xc[1] / xc[2])

    def floor_point(self, u, v):
        """Padded photo pixel on the floor -> world point."""
        cp, sp = np.cos(self.pitch), np.sin(self.pitch)
        dx = (u - self.pad_left - self.cx0) / F0
        dy = (v - self.cy0) / F0
        z = CAM_H / (dy * cp - sp)
        return np.array([z * dx, CAM_H, z * (dy * sp + cp)])
