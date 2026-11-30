"""Factory Orbit, rebuilt: the mannequins on the real factory floor.

Normally run through `python -m factory_orbit render`; see __main__.py.

Timing. The source's camera swings about 30 degrees and the figures turn with
it; a single photo cannot support an arc that wide. So the figures are taken
from source frames 95 -> 70, played in reverse and slowed to fill the 7 s with
flow-interpolated in-betweens, and the camera arcs 4.5 degrees to the left -
the turn the figures actually show over that span (measured on the face), and
an arc at which both shoes stay within ~2 px of their floor points.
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
from .foreground import (SourceClip, beanie_shade, clean_figure, contact_shadow, figure_stats,
                         place, split_figures)
from .post import Look
from .scene import Scene

# --- staging -----------------------------------------------------------------
PAD_LEFT, PAD_BOTTOM = 160, 100
# where each figure's feet stand, as pixels of the original photo (on open floor)
FEET_PHOTO = {0: (112, 853), 1: (296, 837)}
FIG_HEIGHT = 1.86            # m, shoe sole to top of beanie
F1 = 3080.0                  # output focal length, px
CY1 = 545.0                  # horizon row of the level output camera (lens shift: framing low)
YAW_MID = np.radians(-23.3)  # mid-shot heading (photo camera looks along 0)
ARC = np.radians(4.5)        # total arc around the pair, camera moving left
APERTURE = 0.030             # m, entrance pupil
SHAKE = (np.radians(0.04), np.radians(0.03), np.radians(0.05))   # yaw, pitch, roll amplitudes
# source frames (1-based) at the first and last output frame. Solved together with
# ARC so that both shoes of each figure stay within ~2 px of the floor they
# stand on (see qc.py): the figures' own turn then matches the camera's arc.
SRC_FROM, SRC_TO = 95.0, 70.0


def progress_curve(n: int) -> np.ndarray:
    """0..1, nearly linear with soft ends, shared by the camera and the figures' clock."""
    t = np.linspace(0, 1, n)
    return t - 0.06 * np.sin(2 * np.pi * t) / (2 * np.pi)


def make_cameras(n: int, prog: np.ndarray, feet: dict) -> list[Cam]:
    pivot = 0.5 * (feet[0] + feet[1])
    C0 = np.zeros(3)
    rel = C0 - pivot
    R = np.hypot(rel[0], rel[2])
    phi0 = np.arctan2(rel[0], rel[2])
    nz = [smooth_noise(n, s, 7.0) for s in (11, 12, 13)]
    nz2 = [smooth_noise(n, s, 2.5) for s in (21, 22, 23)]
    aim0 = np.arctan2(pivot[0] - C0[0], pivot[2] - C0[2])
    cams = []
    for i in range(n):
        phi = phi0 - ARC * (0.5 - prog[i])          # phi grows: the camera moves to its left
        C = pivot + np.array([R * np.sin(phi), 0.0, R * np.cos(phi)])
        C[1] = 0.0
        aim = np.arctan2(pivot[0] - C[0], pivot[2] - C[2])
        yaw = YAW_MID + (aim - aim0) + SHAKE[0] * (0.8 * nz[0][i] + 0.2 * nz2[0][i])
        pitch = SHAKE[1] * (0.8 * nz[1][i] + 0.2 * nz2[1][i])
        roll = SHAKE[2] * (0.8 * nz[2][i] + 0.2 * nz2[2][i])
        cams.append(Cam(C, rot_c2w(yaw, pitch, roll).T, F1, (W_OUT - 1) / 2, CY1))
    return cams


def figure_track(clip: SourceClip, k0: int, k1: int, cache: Path) -> dict:
    """Per source frame: (foot_x, foot_y, top, height) of each figure, smoothed over ~9 frames."""
    if cache.exists():
        raw = {int(k): np.array(v) for k, v in json.loads(cache.read_text()).items()}
    else:
        raw = {}
    for k in range(k0, k1 + 1):
        if k in raw:
            continue
        fg, a = clip.frame(k)
        figs = split_figures(fg, a)
        raw[k] = np.array([figure_stats(clean_figure(fg, x)) for x in figs])
    cache.write_text(json.dumps({str(k): v.tolist() for k, v in raw.items()}))
    ks = np.arange(k0, k1 + 1)
    arr = np.stack([raw[k] for k in ks])                # (n, 2, 4)
    sm = ndimage.gaussian_filter1d(arr, 2.5, axis=0, mode="nearest")
    return {"k": ks, "raw": arr, "smooth": sm}


def track_at(track: dict, tau: float) -> np.ndarray:
    ks, sm = track["k"], track["smooth"]
    out = np.zeros((2, 4))
    for f in range(2):
        for j in range(4):
            out[f, j] = np.interp(tau, ks, sm[:, f, j])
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
    args = ap.parse_args(argv)
    work = Path(args.work)
    t0 = time.time()

    photo = cv2.cvtColor(cv2.imread(args.photo), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
    disp = np.load(work / "disp.npy")
    scene = Scene(photo, disp, PAD_LEFT, PAD_BOTTOM)
    feet = {k: scene.floor_point(u + PAD_LEFT, v) for k, (u, v) in FEET_PHOTO.items()}

    clip = SourceClip(work / "src", work / "alpha")
    k0, k1 = int(min(SRC_FROM, SRC_TO)), int(np.ceil(max(SRC_FROM, SRC_TO)))
    track = figure_track(clip, k0, k1, work / f"track2_{k0}_{k1}.json")
    print(f"figure track ready {time.time() - t0:.0f}s", flush=True)

    prog = progress_curve(N_FRAMES)
    taus = SRC_FROM + (SRC_TO - SRC_FROM) * prog
    cams = make_cameras(N_FRAMES, prog, feet)
    cam_mid = Cam(np.zeros(3), rot_c2w(YAW_MID, 0, 0).T, F1, (W_OUT - 1) / 2, CY1)

    # --- background planes ----------------------------------------------------
    bic = cv2.resize(photo, (photo.shape[1] * 2, photo.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
    if args.texture:
        t4 = cv2.cvtColor(cv2.imread(args.texture), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
        sr2 = cv2.resize(t4, (photo.shape[1] * 2, photo.shape[0] * 2), interpolation=cv2.INTER_AREA)
        tex2 = args.texture_mix * sr2 + (1 - args.texture_mix) * bic
    else:
        tex2 = bic
    tex2 = np.pad(tex2, ((0, PAD_BOTTOM * 2), (PAD_LEFT * 2, 0), (0, 0)), mode="symmetric")
    focus = cam_mid.depth(0.5 * (feet[0] + feet[1]) - np.array([0, 0.9, 0]))
    roi = (0, 120, PAD_LEFT + 1200, scene.H)
    from . import models
    cache = Path(__file__).resolve().parent.parent / ".cache" / "factory_orbit"
    bs = BackgroundStack(scene, tex2, 2, cam_mid, focus, APERTURE, roi,
                         inpaint=lambda im, m: models.inpaint(cache, im, m),
                         detail_tiles=[(PAD_LEFT + 90, 330)])     # behind the middle printer's left end
    print(f"background ready {time.time() - t0:.0f}s", flush=True)

    look = Look((W_OUT, H_OUT))
    frames = range(N_FRAMES) if not args.frames else [int(x) for x in args.frames.split(",")]
    enc = None
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        enc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", f"{W_OUT}x{H_OUT}",
             "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", "15",
             "-pix_fmt", "yuv420p", "-profile:v", "high", "-color_primaries", "bt709", "-color_trc", "bt709",
             "-colorspace", "bt709", "-movflags", "+faststart", args.out], stdin=subprocess.PIPE)
    if args.stills:
        Path(args.stills).mkdir(parents=True, exist_ok=True)

    for i in frames:
        cam = cams[i]
        fg, a = clip.at(taus[i])
        figs = [clean_figure(fg, x) for x in split_figures(fg, a)]
        st = track_at(track, taus[i])

        bg = bs.render(cam, (W_OUT, H_OUT))
        placed = []
        for k in (0, 1):
            fx, fy, top, hgt = st[k]
            col = beanie_shade(fg, figs[k], top, hgt)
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
            shadow = 1 - (1 - shadow) * (1 - contact_shadow(layer[..., 3], foot, hpx))
        out = bg * (1 - shadow[..., None] * np.array([0.93, 0.96, 1.0], np.float32))
        a_tot = np.zeros((H_OUT, W_OUT), np.float32)
        for z, layer, foot, hpx in placed:
            out = layer[..., :3] + out * (1 - layer[..., 3:4])
            a_tot = 1 - (1 - a_tot) * (1 - layer[..., 3])
        # light wrap: the bright room bleeds a little onto the figures' edges
        bgb = cv2.GaussianBlur(bg, (0, 0), 14)
        inner = a_tot * (1 - cv2.GaussianBlur(a_tot, (0, 0), 3.0))
        out = out + (0.5 * np.clip(inner * 2.2, 0, 1))[..., None] * (bgb - out) * 0.5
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
