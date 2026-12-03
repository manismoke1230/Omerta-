#!/usr/bin/env python3
"""Download the site photos and encode them as WebP into src/img/.

Run: python3 ez-cabinet/tools/images.py
Uses curl so the environment's proxy settings apply.
"""
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

DEST = Path(__file__).resolve().parent.parent / "src" / "img"

_TT = "https://production-next-images-cdn.thumbtack.com/i/{id}/width/1600.webp"
_UN = "https://images.unsplash.com/photo-{id}?auto=format&fit=crop&w={w}&q=80"

TT_IDS = [
    "570487231547645957",
    "594572736190496772",
    "575564470452658184",
    "570487230627758091",
    "594572738206908417",
]
UN_IDS = [
    "1622372738946-62e02505feb3",  # hero
    "1586864387967-d02ef85d93e8",
    "1567361808960-dec9cb578182",
    "1565183928294-7063f23ce0f8",
    "1530124566582-a618bc2615dc",
    "1505798577917-a65157d3320a",
    "1504148455328-c376907d081c",
    "1503387762-592deb58ef4e",
    "1540932239986-30128078f3c5",
]
HERO = "1622372738946-62e02505feb3"


def _un_width(uid: str) -> int:
    return 1600 if uid == HERO else 1000


PHOTOS: dict[str, tuple[str, int]] = {}
for _id in TT_IDS:
    PHOTOS[f"tt-{_id}.webp"] = (_TT.format(id=_id), 1200)
for _id in UN_IDS:
    PHOTOS[f"un-{_id}.webp"] = (_UN.format(id=_id, w=2 * _un_width(_id)), _un_width(_id))


def encode(src: Path, out: Path, max_width: int, quality: int = 62) -> int:
    """Resize to at most max_width and save as WebP; returns bytes written."""
    with Image.open(src) as im:
        im = im.convert("RGB")
        if im.width > max_width:
            im = im.resize((max_width, round(im.height * max_width / im.width)), Image.LANCZOS)
        im.save(out, "WEBP", quality=quality, method=6)
    return out.stat().st_size


def fetch_all(dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (url, width) in PHOTOS.items():
            raw = Path(tmp) / name
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(raw), url], check=True)
            size = encode(raw, dest / name, width)
            print(f"{name}: {size:,} bytes")


if __name__ == "__main__":
    fetch_all(DEST)
