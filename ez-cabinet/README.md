# EZ Cabinet site

`index.html` in this folder is **generated**. Never edit it by hand; edit `src/index.html` and rebuild.

## Layout

- `src/index.html`: the page source. Photos are plain relative paths (`img/<name>.webp`), so it also works served unbuilt.
- `src/img/`: optimized WebP photos, named `tt-<thumbtackId>.webp` / `un-<unsplashId>.webp`.
- `build.py`: inlines every image as a `data:` URI (each file once, repeats are filled in by a tiny script) into `index.html`. It fails on external images, `srcset`, `data-src`, or output over 2,500,000 bytes.
- `tools/images.py`: downloads the photos and encodes them to WebP.
- `tests/`: `test_build.py` (unit tests) and `check.js` (Playwright checks).

## Commands (from the repository root)

```
python3 ez-cabinet/build.py                                   # regenerate ez-cabinet/index.html
python3 -m unittest discover -s ez-cabinet/tests -p 'test_*.py'
node ez-cabinet/tests/check.js --target src                   # check the unbuilt source
node ez-cabinet/tests/check.js --target dist                  # check the built file
node ez-cabinet/tests/check.js --target dist --only hosts --viewport 390x844
python3 ez-cabinet/tools/images.py                            # re-download and re-encode photos
```

External hosts allowed: `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`. The Claude app viewer blocks everything else.
