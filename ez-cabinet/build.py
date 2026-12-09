#!/usr/bin/env python3
"""Build ez-cabinet/index.html from src/index.html with every image inlined.

Each photo is embedded once as a data: URI; later uses of the same file get a
1x1 gif and a tiny script copies the real src over at load time.
"""
import base64
import itertools
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src" / "index.html"
OUT = ROOT / "index.html"
MAX_BYTES = 2_500_000

PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="
COPY_SCRIPT = (
    "<script>document.querySelectorAll('img[data-dup]').forEach(function(d){"
    "var s=document.querySelector('img[data-img=\"'+d.getAttribute('data-dup')+'\"]');"
    "if(s){d.src=s.src;d.removeAttribute('data-dup');}});</script>\n"
)

IMG_TAG = re.compile(r"<img\b[^>]*>", re.I | re.S)
SRC_ATTR = re.compile(r"""(\bsrc\s*=\s*)(["'])(.*?)\2""", re.I | re.S)
BAD_ATTR = re.compile(r"\s(srcset|data-src)\s*=", re.I)
CSS_URL = re.compile(r"""url\(\s*["']?\s*https?://[^)]*\)""", re.I)
# a url(...) whose target is a file path: not data:, not a fragment (#id or its %23 form), not a scheme
REL_CSS_URL = re.compile(r"""url\(\s*["']?\s*(?!data:|#|%23|[a-z][a-z0-9+.-]*:)[^)\s"']""", re.I)
UNQUOTED_SRC = re.compile(r"""\ssrc\s*=\s*[^"'\s>]""", re.I)


class BuildError(Exception):
    pass


PRIMARY = re.compile(r"\sdata-primary(?:\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+))?", re.I)


def _file_of(tag: str, base_dir: Path):
    m = SRC_ATTR.search(tag)
    if not m:
        return None
    url = m.group(3).strip()
    if re.match(r"https?://", url, re.I) or url.startswith("data:"):
        return None
    return (base_dir / url).name


def inline_images(html: str, base_dir: Path) -> str:
    # The use that carries each file's bytes is the first <img data-primary> for it, else its first use.
    carrier: dict[str, int] = {}
    for i, t in enumerate(IMG_TAG.finditer(html)):
        name = _file_of(t.group(0), base_dir)
        if name is None:
            continue
        primary = bool(PRIMARY.search(t.group(0)))
        if name not in carrier or (primary and not carrier[name][1]):
            carrier[name] = (i, primary)
    index = itertools.count()

    def rewrite(match: re.Match) -> str:
        i = next(index)
        tag = PRIMARY.sub("", match.group(0))
        if UNQUOTED_SRC.search(tag):
            raise BuildError(f"src must be quoted: {tag[:120]}")
        bad = BAD_ATTR.search(tag)
        if bad:
            raise BuildError(f"{bad.group(1)} is not allowed: {tag[:120]}")
        m = SRC_ATTR.search(tag)
        if not m:
            return tag
        url = m.group(3).strip()
        if re.match(r"https?://", url, re.I):
            raise BuildError(f"external image: {url}")
        if url.startswith("data:"):
            return tag
        path = base_dir / url
        if not path.is_file():
            raise BuildError(f"missing image file: {url}")
        name = path.name
        if carrier[name][0] != i:
            new = f'src="{PIXEL}" data-dup="{name}"'
        else:
            b64 = base64.b64encode(path.read_bytes()).decode()
            new = f'src="data:image/webp;base64,{b64}" data-img="{name}"'
        return tag[: m.start()] + new + tag[m.end():]

    out = IMG_TAG.sub(rewrite, html)

    css = CSS_URL.search(out)
    if css:
        raise BuildError(f"external CSS url: {css.group(0)}")

    rel = REL_CSS_URL.search(out)
    if rel:
        raise BuildError(f"relative CSS url: {rel.group(0)}")

    body = re.search(r"<body\b", out, re.I)
    script = re.compile(r"<script\b", re.I).search(out, body.end() if body else 0)
    if carrier:
        if not script:
            raise BuildError("no <script> after <body> to insert the image copy script before")
        if re.search(r"<img\b", out[script.start():], re.I):
            raise BuildError("an <img> appears after the first body <script>; the synchronous copy would miss it")
        out = out[: script.start()] + COPY_SCRIPT + out[script.start():]
    return out


def build(src: Path = SRC, out: Path = OUT) -> int:
    html = inline_images(src.read_text(encoding="utf-8"), src.parent)
    data = html.encode("utf-8")
    if len(data) > MAX_BYTES:
        raise BuildError(f"output is {len(data)} bytes, over the {MAX_BYTES} budget")
    out.write_bytes(data)
    return len(data)


if __name__ == "__main__":
    try:
        n = build()
    except BuildError as e:
        sys.exit(f"build failed: {e}")
    print(f"wrote ez-cabinet/index.html {n} bytes")
