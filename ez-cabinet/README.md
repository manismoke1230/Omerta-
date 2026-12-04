# EZ Cabinet site

`index.html` in this folder is **generated**. Never edit it by hand; edit `src/index.html` and rebuild.

## Layout

- `src/index.html`: the page source. Photos are plain relative paths (`img/<name>.webp`), so it also works served unbuilt.
- `src/img/`: optimized WebP photos, named `tt-<thumbtackId>.webp` / `un-<unsplashId>.webp`, and their line-art blueprint twins `<name>.bp.webp`.
- `build.py`: inlines every image as a `data:` URI (each file once, repeats are filled in by a tiny script) into `index.html`. It fails on external images, `srcset`, `data-src`, or output over 2,500,000 bytes.
- `tools/images.py`: downloads the photos and encodes them to WebP; with `--blueprints` it draws the `.bp.webp` blueprints from the photos already in `src/img/`.
- `tools/assembly_drawing.py`: generates the exploded sideboard drawing. It rewrites the SVG between `<!-- assembly-svg:start -->` and `<!-- assembly-svg:end -->` and the JS data between `// assembly-data:start` and `// assembly-data:end` in `src/index.html`, so hand edits inside those markers are lost on its next run: change the generator instead.
- `tests/`: `test_build.py` and `test_assembly_drawing.py` (unit tests) and `check.js` (Playwright checks).

## Requirements

- Python 3 with Pillow and numpy (`tools/images.py` and `tools/assembly_drawing.py`; `build.py` needs neither).
- Node 22 with the `playwright` package and its Chromium (`tests/check.js`).

## Commands (from the repository root)

```
python3 ez-cabinet/build.py                                   # regenerate ez-cabinet/index.html
python3 -m unittest discover -s ez-cabinet/tests -p 'test_*.py'
node ez-cabinet/tests/check.js --target src                   # check the unbuilt source
node ez-cabinet/tests/check.js --target dist                  # check the built file
node ez-cabinet/tests/check.js --target dist --only hosts --viewport 390x844
python3 ez-cabinet/tools/images.py                            # re-download and re-encode photos
python3 ez-cabinet/tools/images.py --blueprints               # redraw the .bp.webp blueprints
python3 ez-cabinet/tools/assembly_drawing.py                  # regenerate the assembly drawing (then build.py)
python3 ez-cabinet/tools/assembly_drawing.py --print          # print the SVG and JS data without writing
```

External hosts allowed: `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`. The Claude app viewer blocks everything else.
