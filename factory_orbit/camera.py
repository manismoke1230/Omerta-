"""The virtual camera: a slow gimbal arc around the two mannequins.

One camera serves both layers. The background planes are warped with the
homographies it induces and the mannequins are placed by projecting their
floor positions through it, so feet stay planted on the photographed floor.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

W_OUT, H_OUT = 1080, 1440
FPS = 30
N_FRAMES = 210


def rot_c2w(yaw: float, pitch: float, roll: float) -> np.ndarray:
    """Camera-to-world rotation. Yaw > 0 turns right, pitch > 0 looks up (Y is down)."""
    cy, sy = np.cos(yaw), np.sin(yaw)
    cp, sp = np.cos(pitch), np.sin(pitch)
    cr, sr = np.cos(roll), np.sin(roll)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    Rz = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    return Ry @ Rx @ Rz


@dataclass
class Cam:
    C: np.ndarray        # position, world
    R: np.ndarray        # world -> camera
    f: float
    cx: float
    cy: float

    @property
    def K(self) -> np.ndarray:
        return np.array([[self.f, 0, self.cx], [0, self.f, self.cy], [0, 0, 1.0]])

    def project(self, p):
        x = self.R @ (np.asarray(p, dtype=np.float64) - self.C)
        return np.array([self.cx + self.f * x[0] / x[2], self.cy + self.f * x[1] / x[2]]), x[2]

    def depth(self, p) -> float:
        return float((self.R @ (np.asarray(p, dtype=np.float64) - self.C))[2])

    def plane_homography(self, K0, M, n_s, d_s) -> np.ndarray:
        """Photo pixels -> this camera's pixels for the plane n_s . Xs = d_s (photo-camera coords)."""
        A = self.R @ M - np.outer(self.R @ self.C, n_s) / d_s
        H = self.K @ A @ np.linalg.inv(K0)
        return H / H[2, 2]


def smooth_noise(n: int, seed: int, cutoff_frames: float) -> np.ndarray:
    """Band-limited noise in [-1, 1]-ish, deterministic."""
    rng = np.random.default_rng(seed)
    x = rng.standard_normal(n + 200)
    k = np.exp(-0.5 * (np.arange(-60, 61) / cutoff_frames) ** 2)
    y = np.convolve(x, k / k.sum(), mode="same")[100:100 + n]
    return y / (np.abs(y).max() + 1e-9)
