"""The three neural steps, run locally with ONNX Runtime on CPU.

- BiRefNet (matting): cuts the mannequins out of each source frame.
- Depth Anything V2 Base (monocular depth): gives the factory photo its depth.
- Swin2SR real-world x4, PSNR variant (super-resolution): a cleaner, sharper
  base for the photo, which is magnified about 2.4x in the shot.
- LaMa (inpainting): a clean plate of the far background with the nearer
  machines removed, used only for the slivers the camera move uncovers.

None of them generates picture content. Weights are downloaded once from
Hugging Face into .cache/factory_orbit/models/.
"""
from __future__ import annotations

import os
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np

HF = "https://huggingface.co/{repo}/resolve/main/onnx/model.onnx"
MODELS = {
    "lama": "Carve/LaMa-ONNX",
    "birefnet": "onnx-community/BiRefNet-ONNX",
    "depth": "onnx-community/depth-anything-v2-base",
    "sr": "Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr",
}
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def model_path(cache: Path, name: str) -> Path:
    p = cache / "models" / f"{name}.onnx"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        url = HF.format(repo=MODELS[name])
        if name == "lama":
            url = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
        print(f"downloading {MODELS[name]} ...", flush=True)
        urllib.request.urlretrieve(url, p.with_suffix(".part"))
        os.replace(p.with_suffix(".part"), p)
    return p


def session(cache: Path, name: str, threads: int = 4):
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    # BiRefNet's arena grows past 14 GB without these
    so.enable_cpu_mem_arena = False
    so.enable_mem_pattern = False
    return ort.InferenceSession(str(model_path(cache, name)), so, providers=["CPUExecutionProvider"])


def matte_frames(cache: Path, src_dir: Path, alpha_dir: Path, threads: int = 4, limit: int | None = None,
                 frames: range | None = None) -> int:
    """BiRefNet on every (wanted) frame not yet matted; 16-bit alpha PNGs. Returns frames done."""
    alpha_dir.mkdir(parents=True, exist_ok=True)
    todo = [f for f in sorted(src_dir.glob("*.png")) if not (alpha_dir / f.name).exists()
            and (frames is None or int(f.stem) in frames)]
    if limit:
        todo = todo[:limit]
    if not todo:
        return 0
    sess = session(cache, "birefnet", threads)
    for f in todo:
        t = time.time()
        im = cv2.cvtColor(cv2.imread(str(f)), cv2.COLOR_BGR2RGB)
        h, w = im.shape[:2]
        x = cv2.resize(im, (1024, 1024), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
        x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
        y = sess.run(None, {"input_image": x})[0][0, 0]
        if y.min() < 0 or y.max() > 1:
            y = 1 / (1 + np.exp(-y))
        a = np.clip(cv2.resize(y.astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC), 0, 1)
        tmp = alpha_dir / (f.stem + ".tmp.png")
        cv2.imwrite(str(tmp), (a * 65535).astype(np.uint16))
        os.replace(tmp, alpha_dir / f.name)
        print(f"matte {f.name} {time.time() - t:.1f}s", flush=True)
    return len(todo)


def depth_map(cache: Path, img_rgb: np.ndarray, threads: int = 4) -> np.ndarray:
    """Relative disparity (affine-invariant) at the photo's resolution."""
    sess = session(cache, "depth", threads)
    h, w = img_rgb.shape[:2]
    H, W = 728, 1288                       # multiples of 14 near 1.5x the model's native 518
    x = cv2.resize(img_rgb, (W, H), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
    x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
    d = sess.run(None, {"pixel_values": x})[0][0]
    return cv2.resize(d.astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)


def super_resolve(cache: Path, img_rgb: np.ndarray, threads: int = 4, tile: int = 128, pad: int = 16) -> np.ndarray:
    """Tiled x4 super-resolution with feathered overlaps. uint8 in, uint8 out."""
    sess = session(cache, "sr", threads)
    img = img_rgb.astype(np.float32) / 255
    H, W, _ = img.shape
    sc = 4
    out = np.zeros((H * sc, W * sc, 3), np.float32)
    wsum = np.zeros((H * sc, W * sc, 1), np.float32)
    ramp = np.ones(tile * sc, np.float32)
    r = pad * sc
    ramp[:r] = np.linspace(0.05, 1, r)
    ramp[-r:] = np.linspace(1, 0.05, r)
    win = (ramp[:, None] * ramp[None, :])[..., None]
    ys = range(0, H - pad, tile - pad)
    xs = range(0, W - pad, tile - pad)
    n, total = 0, len(ys) * len(xs)
    for y in ys:
        for x in xs:
            y0, x0 = min(y, H - tile), min(x, W - tile)
            t = img[y0:y0 + tile, x0:x0 + tile].transpose(2, 0, 1)[None]
            res = sess.run(None, {"pixel_values": t})[0][0].transpose(1, 2, 0)[:tile * sc, :tile * sc]
            out[y0 * sc:(y0 + tile) * sc, x0 * sc:(x0 + tile) * sc] += res * win
            wsum[y0 * sc:(y0 + tile) * sc, x0 * sc:(x0 + tile) * sc] += win
            n += 1
            if n % 20 == 0:
                print(f"super-resolution {n}/{total}", flush=True)
    return (np.clip(out / np.maximum(wsum, 1e-6), 0, 1) * 255 + 0.5).astype(np.uint8)


def inpaint(cache: Path, img_rgb: np.ndarray, mask: np.ndarray, threads: int = 4) -> np.ndarray:
    """LaMa at 512 x 512 on the whole (square-padded) image. float RGB 0..1 in and out."""
    sess = session(cache, "lama", threads)
    h, w = mask.shape
    S = max(h, w)
    im = np.zeros((S, S, 3), np.float32)
    im[:h, :w] = img_rgb
    m = np.ones((S, S), np.float32)
    m[:h, :w] = mask
    x = cv2.resize(im, (512, 512), interpolation=cv2.INTER_AREA).transpose(2, 0, 1)[None]
    mm = (cv2.resize(m, (512, 512), interpolation=cv2.INTER_NEAREST) > 0.5).astype(np.float32)[None, None]
    y = sess.run(None, {"image": x.astype(np.float32), "mask": mm})[0][0].transpose(1, 2, 0)
    if y.max() > 2:
        y = y / 255.0
    return np.clip(cv2.resize(y, (S, S), interpolation=cv2.INTER_CUBIC)[:h, :w], 0, 1).astype(np.float32)
