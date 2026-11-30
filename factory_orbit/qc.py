"""Foot-slide check: do the shoes move with the floor they stand on?

In an orbit the floor does not move as one piece: floor behind the pivot
slides one way, floor in front the other. So a shoe can't be compared with a
patch of floor "next to it". Instead:

1. each shoe's sole (its lowest dark edge, found in every rendered frame) is
   compared with where its own contact point on the floor plane goes
   (projected through the camera);
2. the rendered floor is checked against the floor-plane motion at several
   textured patches, which proves the background really carries that motion.

Pass: every sole within 3 px of its floor point (95th percentile). A shoe that
turns pivots a little about its contact, so 1-3 px is natural; skating is
steady drift beyond that.

    python -m factory_orbit.qc RENDER.mp4 [--every 5]
"""
from __future__ import annotations

import argparse
import subprocess

import cv2
import numpy as np

from . import render as R
from .camera import H_OUT, N_FRAMES, W_OUT
from .scene import CAM_H


def read_frames(path):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-f", "rawvideo",
                                   "-pix_fmt", "gray", "-"])
    fr = np.frombuffer(raw, np.uint8).reshape(-1, H_OUT, W_OUT)
    # take the grain out first, or a plain concrete patch matches noise
    return [cv2.GaussianBlur(f, (0, 0), 1.6) for f in fr]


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


def sole_point(frame, ex, ey, r=26):
    """Lowest-edge centroid of the dark shoe near (ex, ey), sub-pixel, or None."""
    x0, y0 = int(ex - r), int(ey - r)
    win = frame[y0:y0 + 2 * r, x0:x0 + 2 * r].astype(np.float32)
    if win.shape != (2 * r, 2 * r):
        return None
    dark = win < 0.5 * (np.percentile(win, 10) + np.percentile(win, 90))
    cols = np.nonzero(dark.any(0))[0]
    if cols.size < 6:
        return None
    last = dark.shape[0] - 1 - np.argmax(dark[::-1, cols], axis=0)
    sel = last >= last.max() - 2
    ys = []
    for c, l in zip(cols[sel], last[sel]):
        col = win[:, c]
        lo, hi = col[max(l - 2, 0)], col[min(l + 3, len(col) - 1)]
        t = np.clip((0.5 * (lo + hi) - col[l]) / max(col[min(l + 1, len(col) - 1)] - col[l], 1e-3), 0, 1)
        ys.append(l + t)
    return np.array([x0 + cols[sel].mean(), y0 + np.mean(ys)])


def track(frames, box, search=24):
    """Template from the previous frame (short-range, robust), positions accumulated."""
    x0, y0, w, h = box
    path = [(0.0, 0.0)]
    cx, cy = float(x0), float(y0)
    prev = frames[0]
    for f in frames[1:]:
        ix, iy = int(round(cx)), int(round(cy))
        ref = prev[iy:iy + h, ix:ix + w].astype(np.float32)
        sx0, sy0 = ix - search, iy - search
        win = f[max(sy0, 0):sy0 + h + 2 * search, max(sx0, 0):sx0 + w + 2 * search].astype(np.float32)
        res = cv2.matchTemplate(win, ref, cv2.TM_CCOEFF_NORMED)
        px, py = subpix_peak(res)
        nx, ny = max(sx0, 0) + px, max(sy0, 0) + py
        cx, cy = cx + (nx - ix), cy + (ny - iy)
        path.append((cx - x0, cy - y0))
        prev = f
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
            # where this contact point goes if it is fixed to the floor
            ray = cams[0].R.T @ np.array([(cx - cams[0].cx) / cams[0].f, (cy - cams[0].cy) / cams[0].f, 1.0])
            wp = cams[0].C + ray * ((CAM_H - cams[0].C[1]) / ray[1])
            errs = []
            for i in range(len(frames)):
                (ex, ey), _ = cams[i].project(wp)
                m = sole_point(frames[i], ex, ey)
                if m is not None:
                    errs.append(m - np.array([ex, ey]))
            errs = np.array(errs)
            rel = errs - np.median(errs, axis=0)        # the measured edge sits a fixed offset from the contact
            drift = np.abs(rel).max(0)
            p95 = np.percentile(np.abs(rel), 95, axis=0)
            worst = max(worst, float(np.hypot(*p95)))
            print(f"{name}, shoe {j + 1}: sole vs its floor point over {len(errs)} frames: "
                  f"95th pct x {p95[0]:.2f} px, y {p95[1]:.2f} px (max {drift[0]:.2f}, {drift[1]:.2f})")
    # the background floor itself follows the floor plane
    cp, sp = np.cos(scene.pitch), np.sin(scene.pitch)
    n_floor = np.array([0.0, cp, -sp])
    win = cv2.createHanningWindow((96, 64), cv2.CV_32F)
    res = []
    for i in range(30, len(frames), 30):
        Hrel = cams[i].plane_homography(scene.K0(), scene.cam_axes(), n_floor, CAM_H) @ np.linalg.inv(
            cams[0].plane_homography(scene.K0(), scene.cam_axes(), n_floor, CAM_H))
        for (x, y) in ((60, 1230), (380, 1230), (60, 1120), (380, 1120), (700, 1330)):
            c = np.array([x + 48, y + 32, 1.0])
            q = Hrel @ c
            e = q[:2] / q[2] - c[:2]
            xi, yi = int(round(x + e[0])), int(round(y + e[1]))
            if not (0 <= xi and xi + 96 <= W_OUT and 0 <= yi and yi + 64 <= H_OUT):
                continue
            (dx, dy), r = cv2.phaseCorrelate(frames[0][y:y + 64, x:x + 96].astype(np.float32),
                                              frames[i][yi:yi + 64, xi:xi + 96].astype(np.float32), win)
            if r > 0.3:
                res.append(np.hypot(dx + xi - x - e[0], dy + yi - y - e[1]))
    if res:
        print(f"floor vs floor plane: median residual {np.median(res):.2f} px over {len(res)} textured patches")
    print("PASS" if worst < 3.0 else "CHECK", f"(worst 95th-percentile sole drift {worst:.2f} px; pass < 3 px)")


if __name__ == "__main__":
    main()
