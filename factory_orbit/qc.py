"""Foot-slide check: do the shoes move with the floor they stand on?

Tracks a patch on each figure's shoes and a patch of floor just beside them
through the rendered clip (template matching, sub-pixel peak) and reports the
drift of shoe relative to floor. Anything over a pixel or two reads as skating.

    python -m factory_orbit.qc RENDER.mp4 [--every 5]
"""
from __future__ import annotations

import argparse
import subprocess

import cv2
import numpy as np

from . import render as R
from .camera import H_OUT, N_FRAMES, W_OUT


def read_frames(path):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-f", "rawvideo",
                                   "-pix_fmt", "gray", "-"])
    return np.frombuffer(raw, np.uint8).reshape(-1, H_OUT, W_OUT)


def subpix_peak(res):
    _, _, _, (x, y) = cv2.minMaxLoc(res)
    dx = dy = 0.0
    if 0 < x < res.shape[1] - 1:
        l, c, r = res[y, x - 1], res[y, x], res[y, x + 1]
        dx = 0.5 * (l - r) / max(l - 2 * c + r, -1e9) if (l - 2 * c + r) != 0 else 0
    if 0 < y < res.shape[0] - 1:
        u, c, d = res[y - 1, x], res[y, x], res[y + 1, x]
        dy = 0.5 * (u - d) / (u - 2 * c + d) if (u - 2 * c + d) != 0 else 0
    return x + dx, y + dy


def track(frames, box, search=40):
    x0, y0, w, h = box
    ref = frames[0][y0:y0 + h, x0:x0 + w].astype(np.float32)
    path = [(0.0, 0.0)]
    cx, cy = x0, y0
    for f in frames[1:]:
        sx0, sy0 = int(cx - search), int(cy - search)
        win = f[max(sy0, 0):sy0 + h + 2 * search, max(sx0, 0):sx0 + w + 2 * search].astype(np.float32)
        res = cv2.matchTemplate(win, ref, cv2.TM_CCOEFF_NORMED)
        px, py = subpix_peak(res)
        nx, ny = max(sx0, 0) + px, max(sy0, 0) + py
        path.append((nx - x0, ny - y0))
        cx, cy = nx, ny
    return np.array(path)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("render")
    ap.add_argument("--work", required=True)
    ap.add_argument("--photo", default="assets/factory/factory_photo.webp")
    a = ap.parse_args(argv)
    frames = read_frames(a.render)
    from .scene import Scene
    photo = cv2.cvtColor(cv2.imread(a.photo), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
    scene = Scene(photo, np.load(f"{a.work}/disp.npy"), R.PAD_LEFT, R.PAD_BOTTOM)
    feet = {k: scene.floor_point(u + R.PAD_LEFT, v) for k, (u, v) in R.FEET_PHOTO.items()}
    cams = R.make_cameras(N_FRAMES, R.progress_curve(N_FRAMES), feet)
    from .foreground import SourceClip, clean_figure, shoe_contacts, split_figures
    from pathlib import Path
    clip = SourceClip(Path(a.work) / "src", Path(a.work) / "alpha")
    fg, al = clip.at(R.SRC_FROM)
    worst = 0.0
    for k, name in ((0, "front figure"), (1, "back figure")):
        fig = clean_figure(fg, split_figures(fg, al)[k])
        rows = np.nonzero((fig > 0.5).any(1))[0]
        bot, hgt = rows.max(), rows.max() - rows.min()
        pts = shoe_contacts(fig, bot, hgt)
        anc = np.mean(pts, axis=0)
        P = feet[k]
        (fx, fy), _ = cams[0].project(P)
        z = cams[0].depth(P - np.array([0, R.FIG_HEIGHT / 2, 0]))
        s = (R.F1 * R.FIG_HEIGHT / z) / hgt
        for j, p in enumerate(pts):
            cx, cy = fx + s * (p[0] - anc[0]), fy + s * (p[1] - anc[1])
            shoe = (int(cx - 22), int(cy - 30), 44, 24)       # the shoe body above its contact
            floor = (int(cx - 30), int(cy + 40), 60, 22)      # plain floor, clear of the shadow core
            ts, tf = track(frames, shoe), track(frames, floor)
            rel = ts - tf
            drift = np.abs(rel - rel[0]).max(0)
            worst = max(worst, float(np.hypot(*drift)))
            print(f"{name}, shoe {j + 1}: shoe moved {ts[-1].round(1)} px, floor moved {tf[-1].round(1)} px, "
                  f"max drift against the floor x {drift[0]:.2f} px, y {drift[1]:.2f} px")
    print("PASS" if worst < 2.0 else "CHECK", f"(worst drift {worst:.2f} px)")


if __name__ == "__main__":
    main()
