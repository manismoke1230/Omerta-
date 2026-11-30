"""Command line: python -m factory_orbit <command>

  prepare   source frames, BiRefNet mattes (frames 69-96), photo depth and x4
            super-resolution (resumable; mattes take ~25 s a frame on 4 CPU cores)
  render    the factory shot -> review/factory_orbit/factory_orbit.mp4
  studio    the white-studio version -> review/factory_orbit/studio_white.mp4
            (needs mattes for all source frames: prepare --all)
  review    contact sheet, before/after frames and stills for a render
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np

from . import models, render, review, studio

ROOT = Path(__file__).resolve().parent.parent
PHOTO = ROOT / "assets" / "factory" / "factory_photo.webp"
SOURCE = ROOT / "assets" / "factory" / "orbit_source.mp4"
CACHE = ROOT / ".cache" / "factory_orbit"
OUT = ROOT / "review" / "factory_orbit"


def cmd_prepare(a):
    work = Path(a.work)
    src = work / "src"
    if not src.exists() or not any(src.glob("*.png")):
        src.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(SOURCE), "-vsync", "0", str(src / "%04d.png")], check=True)
    photo = cv2.cvtColor(cv2.imread(str(PHOTO)), cv2.COLOR_BGR2RGB)
    if not (work / "disp.npy").exists():
        np.save(work / "disp.npy", models.depth_map(CACHE, photo, a.threads))
        print("wrote depth")
    if not (work / "photo_x4.png").exists():
        sr = models.super_resolve(CACHE, photo, a.threads)
        cv2.imwrite(str(work / "photo_x4.png"), cv2.cvtColor(sr, cv2.COLOR_RGB2BGR))
        print("wrote super-resolved photo")
    # only the source frames the shot uses (plus one either side for matte smoothing);
    # the studio version uses the whole clip
    lo = 1 if a.all else int(min(render.SRC_FROM, render.SRC_TO)) - 1
    hi = studio.N_SRC if a.all else int(max(render.SRC_FROM, render.SRC_TO)) + 1
    need = [src / f"{k:04d}.png" for k in range(lo, hi + 1)]
    # BiRefNet's memory creeps up per run; do it in fresh processes of 25 frames
    while any(not (work / "alpha" / f.name).exists() for f in need):
        subprocess.run([sys.executable, "-c",
                        "import sys; from pathlib import Path; from factory_orbit import models; "
                        f"models.matte_frames(Path(r'{CACHE}'), Path(r'{src}'), Path(r'{work / 'alpha'}'), "
                        f"{a.threads}, 25, range({lo}, {hi + 1}))"],
                       check=True, cwd=ROOT)
    print("prepare: done")


def cmd_render(a):
    work = Path(a.work)
    OUT.mkdir(parents=True, exist_ok=True)
    argv = ["--work", str(work), "--photo", str(PHOTO), "--texture", str(work / "photo_x4.png"),
            "--out", str(a.out)]
    if a.frames:
        argv += ["--frames", a.frames]
    render.main(argv)


def cmd_studio(a):
    out = a.out if a.out != str(OUT / "factory_orbit.mp4") else str(OUT / "studio_white.mp4")
    argv = ["--work", str(a.work), "--out", out]
    if a.frames:
        argv += ["--frames", a.frames]
    studio.main(argv)


def cmd_review(a):
    out = Path(a.out)
    dest = OUT / "studio" if out.stem == "studio_white" else OUT
    review.main([str(out), str(SOURCE), str(dest)])


def main():
    ap = argparse.ArgumentParser(prog="python -m factory_orbit")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("prepare", cmd_prepare), ("render", cmd_render), ("studio", cmd_studio),
                     ("review", cmd_review)):
        p = sub.add_parser(name)
        p.set_defaults(fn=fn)
        p.add_argument("--work", default=str(CACHE / "work"))
        p.add_argument("--threads", type=int, default=4)
        p.add_argument("--out", default=str(OUT / "factory_orbit.mp4"))
        p.add_argument("--frames", default=None, help="comma list of frame numbers (render/studio only)")
        p.add_argument("--all", action="store_true", help="prepare: matte every source frame (studio)")
    a = ap.parse_args()
    Path(a.work).mkdir(parents=True, exist_ok=True)
    a.fn(a)


if __name__ == "__main__":
    main()
