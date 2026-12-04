#!/usr/bin/env python3
"""R.G — a five-second brush-calligraphy outro on black.

Everything is generated here. Each brush stroke is simulated bristle by
bristle (pressure, ink load, dry-brush streaks, touch-down and tapered
sweeps), the red seal is carved procedurally, and the sound is synthesised
in NumPy. No fonts, footage or samples are used for the calligraphy.

    python3 rg_outro/render.py            # rg_outro/rg_outro.mp4 and rg_outro_silent.mp4
    python3 rg_outro/render.py --still    # last full frame, for layout work
    python3 rg_outro/render.py --sheet    # contact sheet of key moments

Needs NumPy, OpenCV (opencv-python-headless) and FFmpeg on PATH.
"""
from __future__ import annotations

import argparse
import math
import os
import subprocess
import wave
from dataclasses import dataclass, field

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 1920, 1080
SS = 3                      # supersampling of the ink canvas
FPS = 60
DUR = 5.0
NF = int(round(FPS * DUR))
SR = 48000
SEED = 1204

INK = np.array([236, 230, 218], np.float32) / 255     # bone white, dry
WET = np.array([255, 254, 250], np.float32) / 255     # fresh ink catches the light
RED = np.array([196, 34, 28], np.float32) / 255       # vermilion seal paste
BG = np.array([7, 7, 8], np.float32) / 255

DX, DY = -56, 0             # whole-composition nudge (1x pixels)


# ---------------------------------------------------------------- helpers ---

def noise1d(rng, n, wl):
    """Smooth 1-D noise, unit-ish variance, feature size ~wl samples."""
    wl = max(float(wl), 1.0)
    k = int(n / wl) + 5
    knots = rng.standard_normal(k)
    x = np.arange(n) / wl + 1.0
    i = x.astype(int)
    f = x - i
    p0, p1, p2, p3 = knots[i - 1], knots[i], knots[i + 1], knots[i + 2]
    return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f
                  + (3 * p1 - p0 - 3 * p2 + p3) * f ** 3)


def noise2d(rng, h, w, cell):
    gh, gw = int(h / cell) + 3, int(w / cell) + 3
    g = rng.standard_normal((gh, gw)).astype(np.float32)
    big = cv2.resize(g, (int(gw * cell), int(gh * cell)), interpolation=cv2.INTER_CUBIC)
    return big[:h, :w]


def noise_aniso(rng, nv, ns, cv, cs):
    """Noise over (bristle index, arc length): bristles go dry in clumps."""
    gv, gs = int(nv / cv) + 3, int(ns / cs) + 3
    g = rng.standard_normal((gv, gs)).astype(np.float32)
    big = cv2.resize(g, (int(gs * cs) + 1, int(gv * cv) + 1), interpolation=cv2.INTER_CUBIC)
    return big[:nv, :ns]


def gsmooth(a, sigma):
    if sigma < 0.5:
        return a
    r = int(3 * sigma)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = np.pad(a, [(r, r)] + [(0, 0)] * (a.ndim - 1), mode="edge")
    if a.ndim == 1:
        return np.convolve(pad, k, "valid")
    return np.stack([np.convolve(pad[:, j], k, "valid") for j in range(a.shape[1])], 1)


def centripetal(pts, n=64, alpha=0.5):
    """Centripetal Catmull-Rom through pts (no cusps or loops)."""
    P = np.asarray(pts, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(len(P) - 3):
        p0, p1, p2, p3 = P[i:i + 4]
        t0 = 0.0
        t1 = t0 + max(np.linalg.norm(p1 - p0), 1e-6) ** alpha
        t2 = t1 + max(np.linalg.norm(p2 - p1), 1e-6) ** alpha
        t3 = t2 + max(np.linalg.norm(p3 - p2), 1e-6) ** alpha
        t = np.linspace(t1, t2, n, endpoint=False)[:, None]
        a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
        a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
        a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
        b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
        b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
        out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    out.append(P[-2][None])
    return np.vstack(out)


def resample(poly, step):
    d = np.linalg.norm(np.diff(poly, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(d)])
    n = max(2, int(s[-1] / step) + 1)
    si = np.linspace(0, s[-1], n)
    return np.stack([np.interp(si, s, poly[:, 0]), np.interp(si, s, poly[:, 1])], 1), si


def runs(mask):
    m = np.concatenate([[False], mask, [False]]).astype(np.int8)
    d = np.diff(m)
    return zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1) - 1)


def ease_inout(x):
    x = min(max(x, 0.0), 1.0)
    return 0.5 - 0.5 * math.cos(math.pi * x)


def smoothstep(a, b, x):
    x = min(max((x - a) / (b - a), 0.0), 1.0)
    return x * x * (3 - 2 * x)


def to_fixed(P):
    return np.round(P * 16).astype(np.int32)


# ----------------------------------------------------------------- brush ---

@dataclass
class Stroke:
    name: str
    pts: list                    # centre line, 1x pixels
    pressure: list               # (u, p) along arc length, p=1 -> full width
    width: float                 # 1x pixels at p=1
    t0: float
    t1: float
    ease: str = "inout"          # inout | in (accelerating sweep)
    dry: float = 0.35            # how far the brush runs dry by the end
    cap0: float = 1.0            # rounded touch-down
    cap1: float = 1.0            # rounded stop (tome); 0 for a sweep (harai)
    slant0: float = 0.9          # touch-down cut on the diagonal, corner to the upper left
    slant1: float = 0.7          # stop presses out toward the lower right
    splash: float = 0.0          # droplets flung off the end
    nb: int = 96                 # bristles
    seed: int = 0
    drops: list = field(default_factory=list)

    def build(self):
        rng = np.random.default_rng(SEED * 1000 + self.seed)
        P = (np.asarray(self.pts, float) + (DX, DY)) * SS
        pts, s = resample(centripetal(P), 1.0)
        M = len(pts)
        u = s / s[-1]
        tan = gsmooth(np.gradient(pts, axis=0), 4)
        tan /= np.linalg.norm(tan, axis=1, keepdims=True)
        nrm = np.stack([-tan[:, 1], tan[:, 0]], 1)
        uu, pp = map(np.array, zip(*self.pressure))
        p = gsmooth(np.interp(u, uu, pp), 0.012 * M)
        # a held brush is wider across some directions than others
        d = np.arctan2(-tan[:, 1], tan[:, 0])
        nib = 0.55 + 0.45 * np.abs(np.sin(d - math.radians(35)))
        w = self.width * SS * p * nib * (1 + 0.04 * noise1d(rng, M, 45 * SS))
        w = np.maximum(w, 0.0)

        nb = self.nb
        v = np.linspace(-1, 1, nb) + rng.uniform(-0.45, 0.45, nb) * (2 / (nb - 1))
        V = np.clip(v, -1, 1)
        B = nb
        hair = np.zeros(B, bool)

        light = np.clip(0.7 - p, 0, None)             # a light touch leaves less ink
        clump = noise_aniso(rng, B, M, rng.uniform(10, 16), rng.uniform(45, 90) * SS)
        pos = np.empty((B, M, 2), np.float32)
        alive = np.empty((B, M), bool)
        for i in range(B):
            a = abs(V[i])
            load = 1.0 - 0.5 * a ** 4 - rng.uniform(0, 0.18)
            rate = rng.uniform(0.6, 1.4) * (0.7 + 0.6 * a)
            nz = (0.6 * noise1d(rng, M, rng.uniform(25, 80) * SS)
                  + 0.4 * noise1d(rng, M, rng.uniform(4, 10) * SS))
            ink = load - self.dry * rate * u ** 1.3 - 1.4 * light
            alive[i] = ink + 0.22 * nz + 0.30 * clump[i] > 0.24
            jit = noise1d(rng, M, rng.uniform(20, 45) * SS) * (0.2 + 2.0 * a ** 8) * SS * 0.55
            pos[i] = pts + nrm * (V[i] * w / 2 + jit)[:, None]

        # a lone dry bristle reads as a scratch, not a brush: needs a neighbour
        nb_ok = np.zeros_like(alive)
        nb_ok[1:] |= alive[:-1]
        nb_ok[:-1] |= alive[1:]
        alive &= nb_ok

        # the pressed heads: an oblique blob where the brush lands and where it stops
        self.heads = []
        ang = math.radians(45)
        for k, scale, push, sign in ((0, self.cap0, 0.10, -1), (M - 1, self.cap1, 0.12, +1)):
            if scale <= 0:
                continue
            r0 = w[k] * scale
            c = pts[k] + sign * tan[k] * r0 * push + (np.array([1.0, 1.0]) / math.sqrt(2)) * r0 * 0.04 * sign
            th = np.linspace(0, 2 * np.pi, 96, endpoint=False)
            rr = 1 + 0.05 * noise1d(rng, 96 + 8, 9)[:96]
            ex, ey = 0.62 * r0 * np.cos(th) * rr, 0.35 * r0 * np.sin(th) * rr
            poly = np.stack([c[0] + ex * math.cos(ang) - ey * math.sin(ang),
                             c[1] + ex * math.sin(ang) + ey * math.cos(ang)], 1)
            self.heads.append(poly)

        self.M, self.B, self.u = M, B, u
        self.pts, self.tan, self.w, self.p = pts, tan, w, p
        self.pos, self.alive, self.hair = pos, alive, hair
        self.th = np.clip(w / nb * 2.7, 1, None)
        rnd = np.sqrt(np.clip(1 - V ** 2, 0, 1))
        ul = np.array([-1.0, -1.0]) / math.sqrt(2)
        self.ext_tip = 0.85 * rnd
        self.ext0 = self.cap0 * (0.42 * rnd + self.slant0 * 0.5 * (1 + V * (nrm[0] @ ul)))
        self.ext1 = self.cap1 * (0.42 * rnd + self.slant1 * 0.5 * (1 + V * (nrm[-1] @ -ul)))

        # droplets thrown off a fast sweep
        if self.splash > 0:
            n = int(5 + 7 * self.splash)
            end = pts[-1]
            d0 = tan[-12:].mean(0)
            d0 /= np.linalg.norm(d0)
            for k in range(n):
                ang = rng.normal(0, 0.22)
                c, sn = math.cos(ang), math.sin(ang)
                d = np.array([d0[0] * c - d0[1] * sn, d0[0] * sn + d0[1] * c])
                dist = rng.uniform(0.15, 1.6) ** 1.3 * self.width * SS * 1.6
                r = SS * max(0.8, rng.uniform(1.0, 4.2) * (1 - 0.45 * dist / (self.width * SS * 2.6)))
                q = end + d * dist + np.array([-d[1], d[0]]) * rng.normal(0, 3 * SS)
                self.drops.append((self.t1 + 0.004 * dist / SS / 10, q, r))
                for _ in range(rng.integers(0, 3)):    # satellites
                    qq = q + d * rng.uniform(4, 14) * SS + rng.normal(0, 2 * SS, 2)
                    self.drops.append((self.t1 + 0.004 * dist / SS / 10 + 0.01, qq,
                                       SS * rng.uniform(0.5, 1.3)))
        return self

    # time -> arc-length fraction; -1 before the brush lands
    def u_at(self, t):
        if t < self.t0:
            return -1.0
        tau = min(1.0, (t - self.t0) / (self.t1 - self.t0))
        dwell = 0.12                                    # the brush settles before moving
        if tau <= dwell:
            return 0.0
        x = (tau - dwell) / (1 - dwell)
        if self.ease == "in":
            return 0.62 * ease_inout(x) + 0.38 * (1 - math.cos(x * math.pi / 2))
        return ease_inout(x)

    def _cap(self, img, k, sign, ext):
        for i in range(self.B):
            if not self.alive[i, k]:
                continue
            ln = ext[i] * self.w[k] / 2
            if ln < 0.5:
                continue
            a = self.pos[i, k]
            b = a + sign * self.tan[k] * ln
            cv2.line(img, tuple(to_fixed(a)), tuple(to_fixed(b)), 255,
                     max(1, int(round(self.th[k]))), cv2.LINE_AA, 4)

    def draw(self, img, u0, u1):
        """Commit ink laid between arc fractions u0 -> u1."""
        if u1 < 0:
            return
        k1 = int(round(u1 * (self.M - 1)))
        if u0 < 0:
            if self.cap0 > 0:
                cv2.fillPoly(img, [to_fixed(self.heads[0])], 255, cv2.LINE_AA, 4)
            self._cap(img, 0, -1, self.ext0)
            k0 = 0
        else:
            k0 = int(round(u0 * (self.M - 1)))
        if k1 > k0:
            for i in range(self.B):
                for a, b in runs(self.alive[i, k0:k1 + 1]):
                    if b - a < 1:
                        continue
                    seg = self.pos[i, k0 + a:k0 + b + 1]
                    t = max(1, int(round(self.th[k0 + a:k0 + b + 1].mean())))
                    cv2.polylines(img, [to_fixed(seg)], False, 255, t, cv2.LINE_AA, 4)
        if u1 >= 1.0 and u0 < 1.0:
            if self.cap1 > 0:
                cv2.fillPoly(img, [to_fixed(self.heads[-1])], 255, cv2.LINE_AA, 4)
            self._cap(img, self.M - 1, +1, self.ext1)

    def tip(self, img, u):
        """The brush body itself, ahead of the committed ink (not kept)."""
        if 0 <= u < 1:
            self._cap(img, int(round(u * (self.M - 1))), +1, self.ext_tip)

    def draw_drops(self, img, t0, t1):
        for (td, q, r) in self.drops:
            if t0 < td <= t1:
                cv2.circle(img, tuple(to_fixed(q)), int(round(r * 16)), 255, -1, cv2.LINE_AA, 4)


def letters():
    """R . G — stroke order, shapes and timing."""
    S = [
        # R: stem — diagonal touch-down, slight bow, pressed stop
        Stroke("R stem", [(524, 300), (531, 340), (532, 420), (528, 530), (523, 650), (518, 766)],
               [(0, 1.0), (0.05, 1.12), (0.14, 0.9), (0.45, 0.8), (0.85, 0.9), (1, 1.0)],
               72, 0.16, 0.68, dry=0.45, slant0=0.75, cap1=0.85, seed=1),
        # R: bowl — hairline entry off the stem, heavy on the turn, runs dry coming home
        Stroke("R bowl", [(530, 312), (580, 296), (660, 290), (730, 308), (770, 352), (774, 410),
                          (746, 462), (690, 498), (620, 514), (552, 516)],
               [(0, 0.42), (0.12, 0.68), (0.3, 0.95), (0.45, 1.18), (0.6, 1.05), (0.75, 0.8),
                (0.9, 0.6), (1, 0.52)],
               64, 0.72, 1.26, dry=0.8, cap1=0.5, slant0=0.2, seed=2),
        # R: leg — thin start, swelling, then a long sweep (harai) with spatter
        Stroke("R leg", [(604, 518), (642, 578), (686, 646), (730, 708), (772, 752), (822, 780),
                         (872, 792), (912, 794)],
               [(0, 0.48), (0.3, 0.75), (0.62, 1.1), (0.76, 1.3), (0.83, 1.22), (1.0, 0.02)],
               68, 1.28, 1.72, ease="in", dry=0.75, cap1=0.0, slant0=0.3, splash=1.0, seed=3),
        # the dot — a single pressed teardrop
        Stroke("dot", [(948, 718), (962, 738), (976, 760)],
               [(0, 0.12), (0.45, 0.85), (0.8, 1.1), (1, 1.12)],
               54, 1.84, 2.02, dry=0.05, cap0=0.0, slant0=0.0, slant1=0.3, nb=72, seed=4),
        # G: one long counter-clockwise sweep from the top right
        Stroke("G arc", [(1394, 404), (1384, 358), (1348, 318), (1286, 294), (1208, 292), (1134, 318),
                         (1078, 372), (1046, 450), (1040, 540), (1060, 630), (1108, 708), (1180, 758),
                         (1262, 772), (1336, 750), (1382, 704), (1400, 646), (1402, 616)],
               [(0, 0.95), (0.03, 1.22), (0.09, 0.85), (0.22, 0.72), (0.38, 1.0), (0.52, 1.14),
                (0.66, 0.96), (0.8, 0.8), (0.9, 0.74), (0.96, 0.68), (1, 0.42)],
               72, 2.08, 2.96, dry=0.72, cap1=0.0, seed=5),
        # G: the bar
        Stroke("G bar", [(1272, 614), (1320, 605), (1372, 601), (1418, 605)],
               [(0, 0.72), (0.12, 0.92), (0.5, 0.7), (0.88, 0.96), (1, 1.02)],
               54, 3.00, 3.30, dry=0.45, seed=6),
    ]
    return [s.build() for s in S]


# ------------------------------------------------------------------ seal ---

SEAL_T = 3.52               # moment the seal meets the paper
SEAL_C = (1502 + DX, 724 + DY)
SEAL_ROT = -2.5


def build_seal():
    rng = np.random.default_rng(SEED + 77)
    S = 118 * SS
    pad = 14 * SS
    N = S + 2 * pad
    m = np.zeros((N, N), np.uint8)

    def q(x, y):
        return (pad + x / 100 * S, pad + y / 100 * S)

    cv2.fillPoly(m, [to_fixed(np.array([q(0.4, 0.8), q(100, 0), q(99.4, 100), q(0, 99.2)]))],
                 255, cv2.LINE_AA, 4)

    def carve(pts, t=8.5):
        cv2.polylines(m, [to_fixed(np.array([q(*p) for p in pts]))], False, 0,
                      int(t / 100 * S), cv2.LINE_AA, 4)

    # R
    carve([(21, 16), (21, 84)])
    carve([(21, 17), (37, 17), (43, 22), (43, 43), (37, 49), (21, 49)])
    carve([(30, 50), (44, 84)])
    # G
    carve([(81, 28), (77, 17), (63, 17), (57, 23), (57, 78), (63, 84), (77, 84), (81, 78), (81, 58), (69, 58)])

    f = cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 1.5 * SS)
    f += 0.20 * noise2d(rng, N, N, 6 * SS) + 0.09 * noise2d(rng, N, N, 1.6 * SS)
    mask = np.clip((f - 0.5) * 7 + 0.5, 0, 1)
    wear = noise2d(rng, N, N, 2.4 * SS)
    mask *= np.clip(1 - (wear - 1.7) * 3, 0, 1)             # specks where paste didn't take
    dens = 0.80 + 0.20 * np.clip(noise2d(rng, N, N, 20 * SS) * 0.5 + 0.5, 0, 1)
    a = cv2.resize(mask * dens, (N // SS, N // SS), interpolation=cv2.INTER_AREA)
    return a.astype(np.float32)


# ------------------------------------------------------------- compositor ---

class Film:
    def __init__(self):
        self.strokes = letters()
        self.seal = build_seal()
        self.ink = np.zeros((H * SS, W * SS), np.uint8)
        self.prev1x = np.zeros((H, W), np.float32)
        self.wet = np.zeros((H, W), np.float32)
        self.t_prev = -1.0
        self.u_prev = [-1.0] * len(self.strokes)
        rng = np.random.default_rng(SEED + 5)
        # the "paper": near-black with a faint fibre texture and vignette
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        r = np.sqrt(((xx - W / 2) / (W * 0.62)) ** 2 + ((yy - H / 2) / (H * 0.62)) ** 2)
        vig = 1.0 + 0.55 * np.clip(1 - r, 0, 1) ** 1.5
        fib = (0.6 * noise2d(rng, H, W, 3) + 0.4 * cv2.resize(noise2d(rng, H // 2, W * 2, 2), (W, H)))
        self.bg = (BG[None, None, :] * (vig * (1 + 0.10 * fib))[..., None]).astype(np.float32)
        self.absorb = (0.93 + 0.07 * np.clip(noise2d(rng, H, W, 2.5) * 0.5 + 0.5, 0, 1)).astype(np.float32)
        self.grain_rng = np.random.default_rng(SEED + 9)

    def advance(self, t):
        """Lay ink up to time t (strokes are cumulative, so frames go in order)."""
        tips = []
        for j, s in enumerate(self.strokes):
            u = s.u_at(t)
            s.draw(self.ink, self.u_prev[j], u)
            s.draw_drops(self.ink, self.t_prev, t)
            self.u_prev[j] = u
            if 0 <= u < 1:
                tips.append((s, u))
        self.t_prev = t
        return tips

    def frame(self, t):
        tips = self.advance(t)
        ink1x = cv2.resize(self.ink, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        if tips:
            canvas = self.ink.copy()
            for s, u in tips:
                s.tip(canvas, u)
            shown = cv2.resize(canvas, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        else:
            shown = ink1x
        fresh = np.clip(shown - self.prev1x, 0, 1)
        self.prev1x = ink1x
        self.wet = np.maximum(self.wet * 0.94, fresh)

        # ink bleeding a hair into the fibres
        a = np.maximum(shown, cv2.GaussianBlur(shown, (0, 0), 1.3) * 0.55) * self.absorb
        wetm = np.clip(self.wet * 1.6, 0, 1)[..., None]

        # outro: letters soften and fade, the seal lingers a beat longer
        fl = 1 - smoothstep(4.22, 4.84, t)
        fs = 1 - smoothstep(4.40, 4.94, t)
        blur_l = 7 * smoothstep(4.22, 4.9, t)

        col = INK * (1 - wetm) + WET * wetm
        fg = col * a[..., None]
        small = cv2.resize(a, (W // 4, H // 4), interpolation=cv2.INTER_AREA)
        glow = cv2.resize(cv2.GaussianBlur(small, (0, 0), 6), (W, H)) * 0.05
        glow += cv2.GaussianBlur(self.wet, (0, 0), 7) * 0.14
        fg = fg + INK * glow[..., None]
        alpha = a
        if blur_l > 0.3:
            fg = cv2.GaussianBlur(fg, (0, 0), blur_l)
            alpha = cv2.GaussianBlur(alpha, (0, 0), blur_l)
        fg *= fl
        alpha = alpha * fl

        # seal: drops onto the paper and bites
        if t >= SEAL_T - 0.10:
            k = smoothstep(SEAL_T - 0.10, SEAL_T, t)
            sc = 1.0 + 0.30 * (1 - k) ** 2 - 0.015 * math.exp(-max(t - SEAL_T, 0) * 30) * (t >= SEAL_T)
            sa = self.seal_layer(sc) * min(1.0, 0.25 + 0.75 * k) * fs
            fg = fg * (1 - sa[..., None]) + RED * sa[..., None]
            alpha = alpha * (1 - sa) + sa

        # camera: slow push, a small knock when the seal lands
        z = 1.0 + 0.04 * ease_inout(t / DUR)
        sx = sy = 0.0
        if t >= SEAL_T:
            d = t - SEAL_T
            amp = 3.2 * math.exp(-d * 16)
            sx = amp * math.sin(d * 95) * 0.6
            sy = amp * math.cos(d * 80)
        Mx = np.array([[z, 0, (1 - z) * W / 2 + sx], [0, z, (1 - z) * H / 2 + sy]], np.float32)
        fg = cv2.warpAffine(fg, Mx, (W, H), flags=cv2.INTER_LINEAR)
        alpha = cv2.warpAffine(alpha, Mx, (W, H), flags=cv2.INTER_LINEAR)

        out = self.bg * (1 - alpha[..., None]) + fg
        g = self.grain_rng.standard_normal((H, W), dtype=np.float32) * 0.006
        out = out + g[..., None]
        fade_in = smoothstep(0.0, 0.12, t)
        fade_out = 1 - smoothstep(4.93, 5.0, t)
        out *= fade_in * fade_out
        out = np.clip(out * 255 + self.grain_rng.uniform(-0.5, 0.5, (H, W, 1)).astype(np.float32), 0, 255)
        return out.astype(np.uint8)

    def seal_layer(self, scale):
        h, w = self.seal.shape
        M = cv2.getRotationMatrix2D((w / 2, h / 2), SEAL_ROT, scale)
        M[0, 2] += SEAL_C[0] - w / 2
        M[1, 2] += SEAL_C[1] - h / 2
        return cv2.warpAffine(self.seal, M, (W, H), flags=cv2.INTER_LINEAR)


# ------------------------------------------------------------------ sound ---

def bandpass(x, lo, hi, sr=SR):
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / sr)
    g = 1 / (1 + (lo / np.maximum(f, 1)) ** 4) / (1 + (f / hi) ** 4)
    return np.fft.irfft(X * g, len(x))


def soundtrack(strokes):
    rng = np.random.default_rng(SEED + 31)
    n = int(SR * DUR)
    t = np.arange(n) / SR
    L = np.zeros(n)
    R = np.zeros(n)

    def add(sig, start, pan=0.0, gain=1.0):
        i = int(start * SR)
        sig = sig[: max(0, n - i)]
        gl, gr = math.cos((pan + 1) * math.pi / 4), math.sin((pan + 1) * math.pi / 4)
        L[i:i + len(sig)] += sig * gain * gl
        R[i:i + len(sig)] += sig * gain * gr

    # a soft bowl as the first stroke lands
    tb = t[: int(SR * 4.9)]
    bowl = np.zeros_like(tb)
    f0 = 233.0
    for ratio, amp, tau in [(1, 1.0, 2.6), (2.71, 0.45, 1.6), (5.15, 0.22, 0.9), (8.4, 0.08, 0.5)]:
        for det in (-0.6, 0.6):
            bowl += amp * np.sin(2 * np.pi * (f0 * ratio + det * ratio) * tb + rng.uniform(0, 6.28)) * np.exp(-tb / tau)
    bowl *= np.minimum(1, tb / 0.012)
    add(bowl / np.abs(bowl).max(), 0.16, 0.0, 0.16)

    # brush on paper: hiss shaped by brush speed and pressure, grain from dry bristles
    for s in strokes:
        i0, i1 = int(s.t0 * SR), min(n, int((s.t1 + 0.03) * SR))
        tt = t[i0:i1]
        u = np.array([max(s.u_at(x), 0.0) for x in tt])
        Lpx = s.M / SS
        speed = np.gradient(u) * SR * Lpx
        speed = gsmooth(speed, SR * 0.004)
        pr = np.interp(u, s.u, s.p)
        env = np.clip(speed / 2600, 0, 1) ** 0.6 * (0.4 + 0.6 * pr)
        touch = (1 - np.exp(-(tt - s.t0) / 0.004)) * np.exp(-(tt - s.t0) / 0.035) * 0.6   # the press
        env = env + touch
        hiss = bandpass(rng.standard_normal(len(tt)), 900, 7000)
        body = bandpass(rng.standard_normal(len(tt)), 180, 900) * 0.5
        grain = (rng.random(len(tt)) < 0.004 * (0.3 + s.dry)) * rng.standard_normal(len(tt)) * 3
        grain = bandpass(grain, 1500, 9000)
        sig = (hiss + body + grain * env) * env
        x = s.pts[[int(v * (s.M - 1)) for v in u]][:, 0] / SS
        pan = np.clip((x - W / 2) / (W / 2), -1, 1) * 0.6
        gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        sig *= 0.09 / max(np.abs(hiss).std(), 1e-6) / 3
        edge = np.minimum(1, np.minimum((tt - s.t0) / 0.006, (tt[-1] - tt) / 0.025))
        sig *= np.clip(edge, 0, 1)                             # no clicks at the seams
        L[i0:i1] += sig * gl
        R[i0:i1] += sig * gr

    # the seal: a deep drum under a dry wooden knock
    td = t[: int(SR * 1.4)]
    freq = 52 + 70 * np.exp(-td / 0.045)
    drum = np.sin(2 * np.pi * np.cumsum(freq) / SR) * np.exp(-td / 0.42)
    drum += 0.5 * bandpass(rng.standard_normal(len(td)), 40, 350) * np.exp(-td / 0.06)
    knock = bandpass(rng.standard_normal(len(td)), 900, 3500) * np.exp(-td / 0.012)
    knock += 0.6 * np.sin(2 * np.pi * 740 * td) * np.exp(-td / 0.02)
    pan = (SEAL_C[0] - W / 2) / (W / 2) * 0.5
    add(drum / np.abs(drum).max(), SEAL_T - 0.004, pan * 0.3, 0.62)
    add(knock / np.abs(knock).max(), SEAL_T - 0.002, pan, 0.30)

    # room: a short dark reverb
    ir_n = int(SR * 1.6)
    ti = np.arange(ir_n) / SR
    out = []
    for ch in (L, R):
        ir = bandpass(rng.standard_normal(ir_n), 120, 4500) * np.exp(-ti / 0.38)
        ir[0] = 0
        ir /= np.sqrt((ir ** 2).sum())
        wet = np.fft.irfft(np.fft.rfft(ch, n + ir_n) * np.fft.rfft(ir, n + ir_n))[:n]
        out.append(ch + 0.35 * wet)
    st = np.stack(out, 1)
    st *= np.minimum(1, (DUR - t) / 0.35)[:, None]           # tail out with the picture
    st *= 10 ** (-1.0 / 20) / np.abs(st).max()               # peak at -1 dBFS
    return st.astype(np.float32)


def write_wav(path, st):
    pcm = (np.clip(st, -1, 1) * 32767).astype("<i2")
    with wave.open(path, "wb") as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())


# ------------------------------------------------------------------- main ---

def encode(out_path, wav=None):
    film = Film()
    cmd = ["ffmpeg", "-y", "-loglevel", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-"]
    if wav:
        cmd += ["-i", wav]
    cmd += ["-vf", "scale=out_color_matrix=bt709:out_range=tv",
            "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-movflags", "+faststart"]
    if wav:
        cmd += ["-c:a", "aac", "-b:a", "256k", "-shortest"]
    cmd += [out_path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for f in range(NF):
        p.stdin.write(film.frame(f / FPS).tobytes())
        if f % 30 == 0:
            print(f"  frame {f}/{NF}", flush=True)
    p.stdin.close()
    if p.wait():
        raise SystemExit("ffmpeg failed")
    return film


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--still", action="store_true")
    ap.add_argument("--sheet", action="store_true")
    ap.add_argument("--out", default=HERE)
    a = ap.parse_args()

    if a.still or a.sheet:
        film = Film()
        times = [0.45, 1.0, 1.5, 1.95, 2.5, 2.9, 3.25, 3.54, 4.1, 4.6] if a.sheet else [4.1]
        shots = []
        for f in range(NF):
            t = f / FPS
            if t > max(times) + 1e-9:
                break
            if any(abs(t - x) < 0.5 / FPS for x in times):
                shots.append(film.frame(t))
            else:
                film.advance(t)
        if a.still:
            cv2.imwrite(os.path.join(a.out, "still.png"), cv2.cvtColor(shots[-1], cv2.COLOR_RGB2BGR))
        else:
            th = [cv2.resize(s, (W // 3, H // 3), interpolation=cv2.INTER_AREA) for s in shots]
            rows = [np.hstack(th[i:i + 2]) for i in range(0, len(th), 2)]
            cv2.imwrite(os.path.join(a.out, "sheet.jpg"), cv2.cvtColor(np.vstack(rows), cv2.COLOR_RGB2BGR))
        return

    wav = os.path.join(a.out, "rg_outro.wav")
    write_wav(wav, soundtrack(letters()))
    print("video + sound")
    encode(os.path.join(a.out, "rg_outro.mp4"), wav)
    print("silent copy")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(a.out, "rg_outro.mp4"),
                    "-c:v", "copy", "-an", os.path.join(a.out, "rg_outro_silent.mp4")], check=True)
    os.remove(wav)


if __name__ == "__main__":
    main()
