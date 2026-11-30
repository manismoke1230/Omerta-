"""Factory Orbit, rebuilt: the mannequins on the real factory floor.

Normally run through `python -m factory_orbit render`; see __main__.py.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage

from .background import BackgroundStack
from .camera import FPS, H_OUT, N_FRAMES, W_OUT, Cam, rot_c2w, smooth_noise
from .foreground import (beanie_shade, contact_shadow, decontaminate, figure_stats, load_alpha,
                         load_rgb, place, split_figures)
from .post import Look
from .scene import Scene

# --- staging -----------------------------------------------------------------
PAD_LEFT, PAD_BOTTOM = 160, 100
# where each figure's feet stand, as pixels of the original photo (on open floor)
FEET_PHOTO = {0: (112, 853), 1: (296, 837)}
FIG_HEIGHT = 1.86            # m, shoe sole to top of beanie
F1 = 2800.0                  # output focal length, px
CY1 = 600.0                  # horizon row of the level output camera
YAW_MID = np.radians(-24.0)  # mid-shot heading (photo camera looks along 0)
ARC = np.radians(4.6)        # total arc around the pair
APERTURE = 0.045             # m, entrance pupil (~85 mm f/1.9 equivalent)
SHAKE = (np.radians(0.045), np.radians(0.035), np.radians(0.06))   # yaw, pitch, roll amplitudes


def progress_curve(n: int, measured: np.ndarray | None) -> np.ndarray:
    """Camera progress 0..1. Follows the source clip's own motion if measured."""
    t = np.linspace(0, 1, n)
    ease = t + 0.06 * np.sin(2 * np.pi * t) / (2 * np.pi) * -1   # nearly linear, soft ends
    if measured is None:
        return ease
    c = np.cumsum(np.maximum(measured, 0))
    c = (c - c[0]) / max(c[-1] - c[0], 1e-6)
    c = ndimage.gaussian_filter1d(c, 6, mode="nearest")
    c = (c - c[0]) / (c[-1] - c[0])
    return 0.5 * c + 0.5 * ease


def make_cameras(scene: Scene, n: int, prog: np.ndarray, feet: dict) -> list[Cam]:
    pivot = 0.5 * (feet[0] + feet[1])
    C0 = np.zeros(3)
    rel = C0 - pivot
    R = np.hypot(rel[0], rel[2])
    phi0 = np.arctan2(rel[0], rel[2])
    nz = [smooth_noise(n, s, 7.0) for s in (11, 12, 13)]
    nz2 = [smooth_noise(n, s, 2.5) for s in (21, 22, 23)]
    cams = []
    for i in range(n):
        # camera moves to its right around the pair: phi decreases
        phi = phi0 + ARC * (0.5 - prog[i])
        C = pivot + np.array([R * np.sin(phi), 0.0, R * np.cos(phi)])
        C[1] = 0.0
        # heading follows the pivot, offset so the pair sits where YAW_MID framed it
        aim0 = np.arctan2(pivot[0] - C0[0], pivot[2] - C0[2])
        aim = np.arctan2(pivot[0] - C[0], pivot[2] - C[2])
        yaw = YAW_MID + (aim - aim0) + SHAKE[0] * (0.8 * nz[0][i] + 0.2 * nz2[0][i])
        pitch = SHAKE[1] * (0.8 * nz[1][i] + 0.2 * nz2[1][i])
        roll = SHAKE[2] * (0.8 * nz[2][i] + 0.2 * nz2[2][i])
        cams.append(Cam(C, rot_c2w(yaw, pitch, roll).T, F1, (W_OUT - 1) / 2, CY1))
    return cams


def measure_source_motion(src_dir: Path, alpha_dir: Path, n: int) -> np.ndarray:
    """Median horizontal background flow per frame of the source clip (px/frame)."""
    out = np.zeros(n)
    prev = None
    for i in range(n):
        g = cv2.cvtColor(cv2.imread(str(src_dir / f"{i + 1:04d}.png")), cv2.COLOR_BGR2GRAY)
        a = load_alpha(alpha_dir / f"{i + 1:04d}.png")
        g = cv2.resize(g, (270, 360), interpolation=cv2.INTER_AREA)
        bgm = cv2.resize((a < 0.05).astype(np.uint8), (270, 360), interpolation=cv2.INTER_NEAREST)
        bgm = cv2.erode(bgm, np.ones((7, 7), np.uint8)) > 0
        if prev is not None:
            fl = cv2.calcOpticalFlowFarneback(prev[0], g, None, 0.5, 3, 21, 3, 5, 1.1, 0)
            m = prev[1] & bgm
            out[i] = float(np.median(fl[..., 0][m])) * 4 if m.any() else 0
        prev = (g, bgm)
    out[0] = out[1]
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(prog="factory_orbit render")
    ap.add_argument("--work", required=True)
    ap.add_argument("--photo", required=True)
    ap.add_argument("--texture", default=None, help="super-resolved photo (x4), optional")
    ap.add_argument("--texture-mix", type=float, default=0.5, help="share of the super-resolved texture")
    ap.add_argument("--out", default=None)
    ap.add_argument("--frames", default=None)
    ap.add_argument("--stills", default=None)
    ap.add_argument("--no-post", action="store_true")
    ap.add_argument("--partial", action="store_true", help="only use frames whose matte exists (testing)")
    args = ap.parse_args(argv)
    work = Path(args.work)
    src_dir, alpha_dir = work / "src", work / "alpha"
    t0 = time.time()

    photo = cv2.cvtColor(cv2.imread(args.photo), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
    disp = np.load(work / "disp.npy")
    scene = Scene(photo, disp, PAD_LEFT, PAD_BOTTOM)
    feet = {k: scene.floor_point(u + PAD_LEFT, v) for k, (u, v) in FEET_PHOTO.items()}

    # --- pass 1: matte stats over the whole clip -----------------------------
    stats_path = work / "fig_stats.json"
    avail = [i for i in range(N_FRAMES) if (alpha_dir / f"{i + 1:04d}.png").exists()]
    if stats_path.exists() and not args.partial:
        stats = np.array(json.loads(stats_path.read_text()))
    elif args.partial:
        idx = avail[::4]
        st = []
        for i in idx:
            rgb = load_rgb(src_dir / f"{i + 1:04d}.png")
            a = load_alpha(alpha_dir / f"{i + 1:04d}.png")
            st.append([figure_stats(x) for x in split_figures(rgb, a)])
        st = np.array(st)
        stats = np.zeros((N_FRAMES, 2, 4))
        for f in range(2):
            for j in range(4):
                stats[:, f, j] = np.interp(np.arange(N_FRAMES), idx, st[:, f, j])
    else:
        stats = []
        for i in range(N_FRAMES):
            rgb = load_rgb(src_dir / f"{i + 1:04d}.png")
            a = load_alpha(alpha_dir / f"{i + 1:04d}.png")
            stats.append([figure_stats(x) for x in split_figures(rgb, a)])
        stats = np.array(stats)
        stats_path.write_text(json.dumps(stats.tolist()))
    # smooth foot point and height over time (the matte's frame-to-frame jitter is noise)
    tt = np.arange(N_FRAMES)
    sm = np.zeros_like(stats)
    for f in range(2):
        for j in range(4):
            p = np.polyfit(tt, stats[:, f, j], 3)
            sm[:, f, j] = np.polyval(p, tt)

    mot_path = work / "src_motion.npy"
    if args.partial:
        motion = None
    elif mot_path.exists():
        motion = np.load(mot_path)
    else:
        motion = measure_source_motion(src_dir, alpha_dir, N_FRAMES)
        np.save(mot_path, motion)
    prog = progress_curve(N_FRAMES, motion)
    cams = make_cameras(scene, N_FRAMES, prog, feet)
    mid = cams[N_FRAMES // 2]
    cam_mid = Cam(mid.C * 0, rot_c2w(YAW_MID, 0, 0).T, F1, mid.cx, CY1)

    # --- background planes ----------------------------------------------------
    if args.texture:
        t4 = cv2.cvtColor(cv2.imread(args.texture), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
        tex2 = cv2.resize(t4, (photo.shape[1] * 2, photo.shape[0] * 2), interpolation=cv2.INTER_AREA)
        bic = cv2.resize(photo, (photo.shape[1] * 2, photo.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
        tex2 = args.texture_mix * tex2 + (1 - args.texture_mix) * bic
    else:
        tex2 = cv2.resize(photo, (photo.shape[1] * 2, photo.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
    tex2 = np.pad(tex2, ((0, PAD_BOTTOM * 2), (PAD_LEFT * 2, 0), (0, 0)), mode="symmetric")
    focus = cam_mid.depth(0.5 * (feet[0] + feet[1]) - np.array([0, 0.9, 0]))
    roi = (0, 120, PAD_LEFT + 1000, scene.H)
    bs = BackgroundStack(scene, tex2, 2, cam_mid, focus, APERTURE, roi)

    look = Look((W_OUT, H_OUT))
    frames = range(N_FRAMES) if not args.frames else [int(x) for x in args.frames.split(",")]
    enc = None
    if args.out:
        enc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", f"{W_OUT}x{H_OUT}",
             "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "15",
             "-pix_fmt", "yuv420p", "-profile:v", "high", "-color_primaries", "bt709", "-color_trc", "bt709",
             "-colorspace", "bt709", "-movflags", "+faststart", args.out], stdin=subprocess.PIPE)
    if args.stills:
        Path(args.stills).mkdir(parents=True, exist_ok=True)

    alpha_cache = {}

    def alpha_at(i):
        i = min(max(i, 0), N_FRAMES - 1)
        if i not in alpha_cache:
            alpha_cache[i] = load_alpha(alpha_dir / f"{i + 1:04d}.png")
            for k in list(alpha_cache):
                if k < i - 2:
                    del alpha_cache[k]
        return alpha_cache[i]

    for i in frames:
        cam = cams[i]
        rgb = load_rgb(src_dir / f"{i + 1:04d}.png")
        a = 0.25 * alpha_at(i - 1) + 0.5 * alpha_at(i) + 0.25 * alpha_at(i + 1)
        figs = split_figures(rgb, a)
        clean = decontaminate(rgb, a)

        bg = bs.render(cam, (W_OUT, H_OUT))
        placed = []
        for k in (0, 1):
            fx, fy, top, hgt = sm[i, k]
            col = beanie_shade(clean, figs[k], top, hgt)
            # overhead light: a little brighter at the shoulders than at the shoes
            yy = (np.arange(col.shape[0], dtype=np.float32)[:, None, None] - top) / max(hgt, 1)
            col = col * (1.04 - 0.13 * np.clip(yy, 0, 1)) * np.array([0.985, 0.99, 1.0], np.float32)
            P = feet[k]
            foot_dst, _ = cam.project(P)
            head_dst, _ = cam.project(P - np.array([0, FIG_HEIGHT, 0]))
            z = cam.depth(P - np.array([0, FIG_HEIGHT / 2, 0]))
            s = (F1 * FIG_HEIGHT / z) / hgt
            v = head_dst - foot_dst
            roll = np.arctan2(v[0], -v[1])
            layer = place(col, figs[k], (fx, fy), s, roll, foot_dst, (W_OUT, H_OUT))
            placed.append((z, layer, foot_dst, F1 * FIG_HEIGHT / z))
        placed.sort(key=lambda p: -p[0])
        shadow = np.zeros((H_OUT, W_OUT), np.float32)
        for z, layer, foot, hpx in placed:
            s_k = contact_shadow(layer[..., 3], foot, hpx)
            shadow = 1 - (1 - shadow) * (1 - s_k)
        out = bg * (1 - shadow[..., None] * np.array([0.92, 0.95, 1.0], np.float32))
        a_tot = np.zeros((H_OUT, W_OUT), np.float32)
        for z, layer, foot, hpx in placed:
            out = layer[..., :3] + out * (1 - layer[..., 3:4])
            a_tot = 1 - (1 - a_tot) * (1 - layer[..., 3])
        # light wrap: the bright room bleeds a little onto the figures' edges
        bgb = cv2.GaussianBlur(bg, (0, 0), 14)
        inner = a_tot * (1 - cv2.GaussianBlur(a_tot, (0, 0), 3.0))
        out = out + (0.55 * np.clip(inner * 2.2, 0, 1))[..., None] * (bgb - out) * 0.5
        if not args.no_post:
            out = look(out)
        out = np.clip(out, 0, 1)
        if enc:
            enc.stdin.write((out * 65535 + 0.5).astype("<u2").tobytes())
        if args.stills:
            cv2.imwrite(str(Path(args.stills) / f"{i:04d}.png"),
                        cv2.cvtColor((out * 255 + 0.5).astype(np.uint8), cv2.COLOR_RGB2BGR))
        if i % 30 == 0:
            print(f"frame {i}  {time.time() - t0:.0f}s", flush=True)
    if enc:
        enc.stdin.close()
        enc.wait()
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
