"""Studio White: the two mannequins turning on a plain white backdrop.

Made to the client's reference (a phone video of a mannequin turning in front
of a white wall): 9:16, a static phone camera, a seamless off-white backdrop
that falls off and warms toward the floor, soft contact shadows, phone-style
processing, quiet room tone.

The source's camera makes a slow orbit around the pair (about 25° over 7 s).
On a seamless white backdrop that is exactly what it looks like: a slow arc
around two mannequins whose feet stay put, the back one sliding a little
against the front one with real parallax. The source camera's wobble and
drift are smoothed out, the pair is held centred and at a constant average
size, and the whole clip is used at its own speed.

    python -m factory_orbit studio      (see __main__.py)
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

from .camera import smooth_noise
from .foreground import (SourceClip, beanie_shade, clean_figure, contact_shadow, figure_stats, place,
                         split_figures)

W, H, FPS = 1080, 1920, 30
N_SRC = 210
# One similarity transform per frame maps the source onto the frame, the same
# for both figures, so their spacing and overlap are the source's own.
AVG_HEIGHT = 1225.0          # mean height of the two figures in the frame, px
CENTRE = (540.0, 1520.0)     # where the pair's centre (width) / mean foot line (height) sits


def backdrop() -> np.ndarray:
    """Seamless white wall into floor, lit from above-left: white, with only a gentle falloff."""
    y = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    x = np.linspace(0, 1, W, dtype=np.float32)[None, :]
    v = 228 + 19 * np.exp(-y / 0.42)                      # 247 at the top, ~236 mid, ~229 at the floor
    v = v - x * (1.5 + 4.0 * y)                            # falls off a touch to the right, low down
    warm = np.clip((y - 0.45) / 0.55, 0, 1)                # the floor is a shade warmer
    rgb = np.dstack([v + 0.5 * warm, v - 0.8 * warm, v - 4.0 * warm]) / 255.0
    return np.clip(rgb, 0, 1).astype(np.float32)


def wall_occlusion(a_tot: np.ndarray) -> np.ndarray:
    """The faint, wide shade the backdrop picks up behind the pair in soft light (0..1)."""
    small = cv2.resize(a_tot, (W // 8, H // 8), interpolation=cv2.INTER_AREA)
    wide = cv2.GaussianBlur(small, (0, 0), 14)
    M = np.float32([[1, 0, 3], [0, 1, 3]])                 # light is above-left: shade sits low-right
    occ = 0.035 * cv2.warpAffine(wide, M, (W // 8, H // 8), borderMode=cv2.BORDER_REPLICATE)
    return cv2.resize(occ, (W, H), interpolation=cv2.INTER_CUBIC)


def phone_look(img: np.ndarray, rng) -> np.ndarray:
    """What a phone does to a frame: crisp-ish sharpening, clean low noise, a punchy curve."""
    s = np.clip(img, 0, 1)
    s = s + 0.10 * (s * s * (3 - 2 * s) - s)                         # mild S
    blur = cv2.GaussianBlur(s, (0, 0), 1.1)
    s = s + 0.55 * (s - blur)                                        # sharpening, small overshoot
    n = cv2.GaussianBlur(rng.standard_normal(s.shape[:2]).astype(np.float32), (0, 0), 0.6)
    s = s + (0.0035 * n)[..., None]                                  # what's left after phone NR
    return np.clip(s, 0, 1).astype(np.float32)


def room_tone(seconds: float, path: Path, seed: int = 3) -> None:
    """Quiet room tone like the reference's track (~-60 dBFS, centroid ~800 Hz)."""
    sr = 48000
    n = int(seconds * sr)
    rng = np.random.default_rng(seed)
    out = []
    for ch in range(2):
        x = rng.standard_normal(n + sr)
        X = np.fft.rfft(x)
        f = np.fft.rfftfreq(len(x), 1 / sr)
        shape = 1 / np.sqrt(np.maximum(f, 20) / 200)             # pink-ish
        shape *= 1 / (1 + (f / 2500) ** 2)                      # rolled off like a phone mic in a room
        shape[f < 40] *= (f[f < 40] / 40) ** 2
        y = np.fft.irfft(X * shape)[sr // 2: sr // 2 + n]
        y = y / np.sqrt(np.mean(y ** 2)) * 10 ** (-60 / 20)
        out.append(y)
    pcm = (np.stack(out, 1) * 32767).astype("<i2")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(sr), "-ac", "2", "-i", "-",
                    "-c:a", "aac", "-b:a", "128k", str(path)], input=pcm.tobytes(), check=True)


def track(clip: SourceClip, cache: Path) -> tuple[np.ndarray, np.ndarray]:
    """Per source frame, smoothed: figure stats (foot_x, foot_y, top, height) and the pair's x extent."""
    raw = {int(k): v for k, v in json.loads(cache.read_text()).items()} if cache.exists() else {}
    have = [k for k in range(1, N_SRC + 1) if (clip.alpha_dir / f"{k:04d}.png").exists()]
    for k in have:
        if k not in raw:
            fg, a = clip.frame(k)
            raw_rgb = clip._raw(k)[0]
            figs = [clean_figure(fg, x, raw_rgb) for x in split_figures(fg, a)]
            cols = np.nonzero((np.maximum(figs[0], figs[1]) > 0.5).any(0))[0]
            raw[k] = {"stats": [list(figure_stats(x)) for x in figs], "ext": [float(cols.min()), float(cols.max())]}
    cache.write_text(json.dumps({str(k): v for k, v in raw.items()}))
    keys = sorted(raw)
    near = [raw[min(keys, key=lambda j: abs(j - k))] for k in range(1, N_SRC + 1)]
    stats = np.array([n["stats"] for n in near])
    ext = np.array([n["ext"] for n in near])
    return (ndimage.gaussian_filter1d(stats, 2.5, axis=0, mode="nearest"),
            ndimage.gaussian_filter1d(ext, 6.0, axis=0, mode="nearest"))


def camera_path(stats: np.ndarray, ext: np.ndarray):
    """Scale and source/frame centres per frame: the source camera, steadied."""
    avg_h = ndimage.gaussian_filter1d(stats[:, :, 3].mean(1), 8.0, mode="nearest")
    scale = AVG_HEIGHT / avg_h
    cx = ndimage.gaussian_filter1d(ext.mean(1), 8.0, mode="nearest")
    cy = ndimage.gaussian_filter1d(stats[:, :, 1].mean(1), 8.0, mode="nearest")
    return scale, np.stack([cx, cy], 1)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="factory_orbit studio")
    ap.add_argument("--work", required=True)
    ap.add_argument("--out", default=None)
    ap.add_argument("--frames", default=None)
    ap.add_argument("--stills", default=None)
    a = ap.parse_args(argv)
    work = Path(a.work)
    t0 = time.time()
    clip = SourceClip(work / "src", work / "alpha")
    sm, ext = track(clip, work / "studio_track3.json")
    scale, csrc = camera_path(sm, ext)
    print(f"track ready {time.time() - t0:.0f}s", flush=True)
    bg = backdrop()
    rng = np.random.default_rng(11)
    nz = [smooth_noise(N_SRC, s, 9.0) for s in (31, 32, 33)]
    frames = range(N_SRC) if not a.frames else [int(x) for x in a.frames.split(",")]

    enc = None
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        tone = Path(a.out).with_suffix(".tone.m4a")
        room_tone(N_SRC / FPS, tone)
        enc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", f"{W}x{H}",
             "-r", str(FPS), "-i", "-", "-i", str(tone), "-map", "0:v", "-map", "1:a",
             "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-profile:v", "high",
             "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
             "-c:a", "copy", "-shortest", "-movflags", "+faststart", a.out], stdin=subprocess.PIPE)
    if a.stills:
        Path(a.stills).mkdir(parents=True, exist_ok=True)

    for i in frames:
        k = i + 1
        fg, al = clip.frame(k)
        figs = [clean_figure(fg, x, clip._raw(k)[0]) for x in split_figures(fg, al)]
        placed = []
        s = scale[i]
        for f in (1, 0):                                   # back figure first
            fx, fy, top, hgt = sm[i, f]
            col = beanie_shade(fg, figs[f], top, hgt)
            yy = (np.arange(col.shape[0], dtype=np.float32)[:, None, None] - top) / max(hgt, 1)
            col = col * (1.03 - 0.08 * np.clip(yy, 0, 1))  # soft key from above
            foot = (CENTRE[0] + s * (fx - csrc[i, 0]), CENTRE[1] + s * (fy - csrc[i, 1]))
            layer = place(col, figs[f], (fx, fy), s, 0.0, foot, (W, H))
            placed.append((layer, foot, s * hgt))
        a_tot = np.zeros((H, W), np.float32)
        for layer, _, _ in placed:
            a_tot = 1 - (1 - a_tot) * (1 - layer[..., 3])
        shadow = wall_occlusion(a_tot)
        for layer, foot, hpx in placed:
            shadow = 1 - (1 - shadow) * (1 - 0.85 * contact_shadow(layer[..., 3], foot, hpx, pool_amt=0.07,
                                                                    pool_rx=0.09, taper=True, falloff=12.0))
        out = bg * (1 - shadow[..., None] * np.array([0.97, 0.98, 1.0], np.float32))
        for layer, _, _ in placed:
            out = layer[..., :3] + out * (1 - layer[..., 3:4])
        # light wrap: the white room bleeds onto the edges
        inner = a_tot * (1 - cv2.GaussianBlur(a_tot, (0, 0), 2.5))
        wrap = np.clip(inner * 2.0, 0, 1)[..., None] * 0.30
        out = out + wrap * (cv2.GaussianBlur(bg, (0, 0), 12) - out)
        # a phone on a stand: barely-there drift
        dx, dy, rot = 1.8 * nz[0][i], 1.5 * nz[1][i], 0.05 * nz[2][i]
        M = cv2.getRotationMatrix2D((W / 2, H / 2), rot, 1.0)
        M[:, 2] += (dx, dy)
        out = cv2.warpAffine(out, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
        out = phone_look(out, rng)
        if enc:
            enc.stdin.write((out * 65535 + 0.5).astype("<u2").tobytes())
        if a.stills:
            cv2.imwrite(str(Path(a.stills) / f"{i:04d}.png"),
                        cv2.cvtColor((out * 255 + 0.5).astype(np.uint8), cv2.COLOR_RGB2BGR))
        if i % 30 == 0:
            print(f"frame {i}  {time.time() - t0:.0f}s", flush=True)
    if enc:
        enc.stdin.close()
        enc.wait()
        Path(a.out).with_suffix(".tone.m4a").unlink(missing_ok=True)
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
