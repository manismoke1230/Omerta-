"""Review pack for a render: what a reviewer needs to judge it without a player.

    python -m factory_orbit review   (or: python -m factory_orbit.review RENDER SOURCE OUTDIR)
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def frames(path, idx):
    sel = "+".join(f"eq(n\\,{i})" for i in idx)
    w, h = [int(x) for x in subprocess.check_output(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
         "-of", "csv=p=0", str(path)]).decode().strip().split(",")]
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"select='{sel}'",
                                   "-vsync", "0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
    arr = np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)
    return [Image.fromarray(a) for a in arr]


def label(im, text):
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, 8 * len(text) + 10, 18], fill=(0, 0, 0))
    d.text((5, 3), text, fill=(255, 255, 255))
    return im


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    render, source, out = Path(argv[0]), Path(argv[1]), Path(argv[2])
    out.mkdir(parents=True, exist_ok=True)
    n = int(subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
                                     "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", str(render)]))
    # 1) contact sheet, every 15 frames
    idx = list(range(0, n, 15))
    fr = frames(render, idx)
    tw, th = 270, 360
    cols = 7
    rows = (len(fr) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * tw, rows * th))
    for k, (i, im) in enumerate(zip(idx, fr)):
        sheet.paste(label(im.resize((tw, th), Image.LANCZOS), f"{i}"), ((k % cols) * tw, (k // cols) * th))
    sheet.save(out / "contact.jpg", quality=90)
    # 2) before / after, full frames
    key = [0, n // 2, n - 1]
    a = frames(source, key)
    b = frames(render, key)
    for i, x, y in zip(key, a, b):
        ab = Image.new("RGB", (x.width + y.width, max(x.height, y.height)))
        ab.paste(label(x.copy(), f"SOURCE {i}"), (0, 0))
        ab.paste(label(y.copy(), f"NEW {i}"), (x.width, 0))
        ab.save(out / f"before_after_{i:03d}.jpg", quality=88)
    # 3) full-resolution stills
    for i, y in zip(key, b):
        y.save(out / f"still_{i:03d}.png")
    print("wrote", out)


if __name__ == "__main__":
    main()
