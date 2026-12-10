# EZ Cabinet v2 "Drawing Set" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the EZ Cabinet site work in the Claude app viewer (embedded photos, no overlaps), then add the "drawing set" layer: an exploded-assembly signature section, blueprint-to-photo reveals, and a technical label system.

**Architecture:**
- The page moves to `ez-cabinet/src/index.html`, with optimized WebP photos in `ez-cabinet/src/img/`.
- `ez-cabinet/build.py` inlines every image as a deduped `data:` URI into the single deliverable `ez-cabinet/index.html`.
- A Playwright harness `ez-cabinet/tests/check.js` runs the same assertions against the unbuilt source and the built file at five viewports plus a landscape phone.

**Tech Stack:**
- HTML/CSS/vanilla JS.
- GSAP 3.15.1 (ScrollTrigger, SplitText, CustomEase) and Lenis 1.3.30 from cdn.jsdelivr.net.
- Google Fonts.
- Python 3 (Pillow 13, numpy) for the build and image tools.
- Node 22 + global `playwright` for checks.

**Spec:** `docs/superpowers/specs/2026-12-03-ez-cabinet-next-level-design.md`. Read it before starting any task.

## Global Constraints

- **Allowed external hosts (only these):** `fonts.googleapis.com`, `fonts.gstatic.com`, `cdn.jsdelivr.net`. The viewer CSP is `img-src 'self' data: blob:` and `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`.
- **Never hand-edit `ez-cabinet/index.html`.** Edit `ez-cabinet/src/index.html`, then run `python3 ez-cabinet/build.py`. Commit both.
- **Built file size:** ≤ 2,500,000 bytes (`MAX_BYTES = 2_500_000` in build.py).
- **Fonts:**
  - Display: `Big Shoulders Display` 600/800/900.
  - Body: `Manrope` 400/500/700, replacing Satoshi.
  - Labels: `JetBrains Mono` 400/500.
  - CSS vars: `--f-display`, `--f-body`, `--f-mono`.
- **Palette, unchanged:** `--ink:#0D0C0A; --walnut:#1C1611; --bone:#EEE7DB; --brass:#C9A24D; --brass-deep:#7A5C1E; --muted-ink:#A49D91; --muted-bone:#5C554A`.
- **Easing:** the CustomEase trio from v1 only: `E.out` = "ez.out" 0.19,1,0.22,1; `E.inOut` = "ez.inOut" 0.77,0,0.18,1; `E.in` = "ez.in" 0.7,0,0.84,0. `'none'` is allowed for linear scrub maps.
- **Motion properties:** transform and opacity; `clip-path` for reveals and `stroke-dashoffset` for line drawing are allowed.
- **Reduced motion:** no Lenis, no pins, calm opacity fades only. Mobile breakpoint: `max-width: 899px`.
- **Business facts stay exactly as v1:**
  - Rating 4.8 from 29 reviews.
  - Stats 46, 4.8, 93%, 7 (days a week).
  - All review text, FAQ answers and Thumbtack links.
- **Owner's name:** Elab (the user's correction, replacing v1's "Elam"). The intro sign-off reads "— Elab, owner & lead installer".
- **Copy:** no copying of madegood.space wording or assets, and no furniture-brand instruction-manual mimicry.
- **Image files:** named `tt-<thumbtackId>.webp` and `un-<unsplashId>.webp`. Blueprint variants are `<name>.bp.webp`. One file per photo, used everywhere it appears. No `srcset`, no `data-src`, no `<link rel=preload as=image>`.
- **Section order and labels:**
  - (01) — The pro
  - (02) — Assembly
  - (03) — Services
  - (04) — Process
  - (05) — Selected work
  - (06) — Word of mouth
  - (07) — FAQ
  - (08) — Start a project
- **Pin refresh order (DOM order):** assembly `refreshPriority: 3`, process `2`, work `1`.
- **Viewports for checks:** desktop 1440×900, 1200×800, 1024×768; mobile 390×844 and 375×667 (`isMobile`, `hasTouch`); landscape phone 844×390 (`isMobile`, `hasTouch`).

## Review Focus

1. **CDN blocked or slow.** If `cdn.jsdelivr.net` fails, the loader must clear within 10 s and every section's text and images must be visible. Owner: Task 1, check `nocdn`.
2. **Landscape phone 844×390.** The pinned layouts must not overlap text. Unpinning to the list layout when `innerHeight < 500` is acceptable. Owners: Task 2 and Task 5 overlap checks at 844×390.
3. **Nav anchors after a new pinned section is inserted.** Every header/menu anchor must land with its target section's label inside the viewport. Owner: Task 5, check `anchors`.
4. **Reload mid-page.** After scrolling into the process pin and reloading, there must be no console errors and no overlaps. Owner: Task 2, check `reload`.
5. **Reduced motion on a phone (390×844).** All content must be visible, nothing left at opacity 0, and every image loaded. Owner: Task 1, check `reduced` runs at 1440×900 and 390×844.

---

### Task 1: Self-contained build pipeline, fonts and check harness (fixes "photos didn't load")

**Files:**
- Move: `ez-cabinet/index.html` → `ez-cabinet/src/index.html` (`git mv`; the built file is regenerated at the old path)
- Create: `ez-cabinet/tools/images.py`, `ez-cabinet/src/img/*.webp` (15 photos), `ez-cabinet/build.py`, `ez-cabinet/tests/test_build.py`, `ez-cabinet/tests/check.js`, `ez-cabinet/README.md`
- Regenerate: `ez-cabinet/index.html`

**Interfaces:**
- **Produces (`tools/images.py`):**
  - `PHOTOS: dict[str, tuple[str, int]]`: file name → (source URL, max width). Max width is 1600 for `un-1622372738946-62e02505feb3` (the hero), 1200 for every `tt-*`, and 1000 for other `un-*`.
  - `encode(src: Path, out: Path, max_width: int, quality: int = 62) -> int`: returns bytes written.
  - `fetch_all(dest: Path) -> None`: downloads via curl and the environment's proxy, then encodes.
  - Run with `python3 ez-cabinet/tools/images.py`.
  - Sources:
    - Thumbtack: `https://production-next-images-cdn.thumbtack.com/i/<id>/width/1600.webp`.
    - Unsplash: `https://images.unsplash.com/photo-<id>?auto=format&fit=crop&w=<2×max>&q=80`.
- **Produces (`build.py`):**
  - `class BuildError(Exception)`.
  - `inline_images(html: str, base_dir: Path) -> str`.
  - `build(src: Path = SRC, out: Path = OUT) -> int`: returns bytes written and raises `BuildError` over `MAX_BYTES`.
  - CLI: `python3 ez-cabinet/build.py` prints `wrote ez-cabinet/index.html <bytes> bytes`.
- **Dedupe contract (later tasks rely on it):**
  1. The first `<img src="img/X">` becomes `src="data:image/webp;base64,…" data-img="X"`.
  2. Later uses of the same file become `src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-dup="X"`.
  3. One inline script, inserted immediately before the first `<script` after `<body`, copies `src` from `img[data-img="X"]` to every `img[data-dup="X"]`.
  4. Unbuilt source keeps plain relative `img/X` paths.
- **Produces (`tests/check.js`):**
  - CLI: `node ez-cabinet/tests/check.js --target src|dist [--only a,b] [--viewport WxH]`. Exits 0 only if everything passes, and prints `PASS <n>` / `FAIL <n>` plus one line per failure.
  - It serves `ez-cabinet/` on a random localhost port with Node's `http`.
  - It launches Chromium with `proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' }` when that variable is set.
  - `--target src` loads `/src/index.html`; `dist` loads `/index.html`.
  - Checks live in a `CHECKS` object: `name → { viewports: string[], reducedMotion?: boolean, run: async (ctx) => string[] /* failure messages */ }`.
  - `ctx = { page, viewport, target, requests, consoleErrors }`.
  - Exported helpers that later tasks use:
    - `scrollPin(page, sectionSelector, progress)`: scrolls to the given progress (0–1) of the pinned ScrollTrigger whose trigger is that section, then waits 900 ms.
    - `scrollThrough(page)`: steps down the whole page in 0.6×innerHeight increments, 250 ms apart.
    - `overlaps(page, selectors)`: returns a message for each pair of rendered, visible elements (opacity > 0.05, visibility visible, non-zero size) whose rects intersect by more than 2 px.
    - `visibleAt(page, selector)`: true if `elementFromPoint` at the element's centre is the element or a descendant.

- [ ] **Step 1: Write failing build tests** in `ez-cabinet/tests/test_build.py` (stdlib `unittest`, temporary dirs):
  - `test_inlines_img_src`: the output contains `src="data:image/webp;base64,` and does not contain `img/a.webp`.
  - `test_dedupes_repeated_file`: the base64 payload occurs exactly once; the output has `data-dup="a.webp"` and the copy script.
  - `test_rejects_external_image`: `<img src="https://x.test/y.jpg">` raises `BuildError` whose message contains `https://x.test/y.jpg`.
  - `test_rejects_srcset_and_data_src`: either attribute raises `BuildError`.
  - `test_missing_file`: raises `BuildError` naming the file.
  - `test_size_budget`: `build()` raises `BuildError` when the output exceeds a patched `MAX_BYTES = 10`.
- [ ] **Step 2: Run the tests and see them fail.** Run `cd ez-cabinet && python3 -m unittest discover -s tests -p 'test_*.py' -v`. Expected: errors on importing `build`.
- [ ] **Step 3: Implement `build.py`** per the interfaces, with regex or `html.parser` attribute rewriting. The build also fails on any `https?://` URL inside an `<img>` `src` or inside CSS `url(…)`.
- [ ] **Step 4: Run the tests and see them pass.** Same command; expected: `OK`.
- [ ] **Step 5: Images.**
  1. Implement `tools/images.py`, run it, and confirm 15 files in `src/img/`, total ≤ 1.4 MB.
  2. In `src/index.html`, point every photo at `img/<name>.webp`, mapping each v1 URL to its id-based name.
  3. Remove all `srcset`/`sizes`, `data-src` and the image preload. The services hover preview now uses plain `src`; update its JS so it no longer reads `data-src`.
- [ ] **Step 6: Fonts.**
  1. Remove the Fontshare preconnects and stylesheet.
  2. Load in one Google Fonts link: `Big+Shoulders+Display:wght@600;800;900`, `Manrope:wght@400;500;700`, `JetBrains+Mono:wght@400;500`.
  3. Set `--f-body:"Manrope",…` and add `--f-mono:"JetBrains Mono",ui-monospace,monospace`.
  4. The loader's font wait must still resolve.
- [ ] **Step 7: Write `tests/check.js`** with these checks:

  | Check | Viewports | Asserts |
  |---|---|---|
  | `hosts` | all six | Every request host is localhost or an allowed host. In `dist`, the only localhost request is `/index.html`. |
  | `images` | all six | After `scrollThrough`, every `img` has `complete && naturalWidth > 0`. |
  | `console` | all six | No console errors and no page errors. |
  | `reduced` | 1440×900 and 390×844, `reducedMotion: 'reduce'` | After `scrollThrough`, no element matching `[data-reveal],[data-lines],[data-words],.step,.work-card,.review` has computed opacity < 0.99, and images pass. |
  | `nocdn` | 1440×900 | Route-abort `cdn.jsdelivr.net`. Within 10 s `.loader` is gone or hidden, and `h1` is visible. |
  | `size` | dist only | `index.html` ≤ 2,500,000 bytes. |
- [ ] **Step 8: Build and run the checks.** Run `python3 ez-cabinet/build.py && node ez-cabinet/tests/check.js --target src && node ez-cabinet/tests/check.js --target dist`. Expected: every listed check PASSes for both targets. If `nocdn` fails because v1 lacks the fallback, fix the fallback in `src/index.html`.
- [ ] **Step 9: Write `ez-cabinet/README.md`.** About 20 lines: layout of src/, img/ and build, and the build, test and image-refresh commands. State the rule that `index.html` is generated.
- [ ] **Step 10: Commit.** `git add -A ez-cabinet && git commit -m "ez-cabinet: self-contained build with embedded images, Google fonts, check harness"`

### Task 2: Process frame fixes (fixes "overlapping")

**Files:** Modify `ez-cabinet/src/index.html` (process CSS ~lines 318–345 and 525–540, `processPin()`), `ez-cabinet/tests/check.js`; regenerate `ez-cabinet/index.html`.

**Interfaces:**
- **Consumes:** `scrollPin`, `overlaps`, `visibleAt` and `CHECKS` from Task 1.
- **Produces:** check names `process` and `reload`, and the export `processSteps = 4`.

- [ ] **Step 1: Add failing checks to `check.js`.**
  - `process` runs at all six viewports. For k = 0..3: `scrollPin(page, '.process', (k + 0.5) / 4)`, then assert:
    - Exactly one `.process__frame figcaption` satisfies `visibleAt`.
    - `overlaps(page, ['.process__head', '.process__count', '.step:not([style*="visibility: hidden"]) .step__title', '.step:not([style*="visibility: hidden"]) .step__body', '.process__progress', '.process__frame'])` is empty.
  - `reload` runs at 1440×900 and 390×844: `scrollPin(page, '.process', 0.6)`, reload, wait for the loader to clear, then assert no console errors and an empty overlap list for the same selectors.
- [ ] **Step 2: Run and see them fail.** Run `node ez-cabinet/tests/check.js --target src --only process,reload`. Expected: FAIL on the 1200×800 overlap (counter vs title) and on 844×390.
- [ ] **Step 3: Fix in CSS/JS.**
  - Each `.process__shot` gets an opaque `background: var(--walnut)`.
  - Every shot's image stays covering its frame through the outgoing drift, so no frame background shows when images are loaded. For example, give the image a 112% height offset −6% so `yPercent:-10` never exposes the bottom edge.
  - Only the active step's caption may be visible.
  - Lay out `.process__count` and the step text so they cannot share space at any viewport. For example, give the counter its own grid row or column, or size it with `min(…vw, …vh)`.
  - At `innerHeight < 500`, skip the pin (use the list layout) inside the existing `gsap.matchMedia` setup.
- [ ] **Step 4: Run and see them pass.** Run `node ez-cabinet/tests/check.js --target src --only process,reload,images,console`. Expected: all PASS.
- [ ] **Step 5: Build, run the full checks on both targets, then commit.** `git commit -am "ez-cabinet: opaque process shots, single caption, no counter/title collision"`

### Task 3: Technical label system and motion unification

**Files:** Modify `ez-cabinet/src/index.html`, `ez-cabinet/tests/check.js`; regenerate `ez-cabinet/index.html`.

**Interfaces:**
- **Produces (CSS API used by Tasks 4–5):**
  - Figure caption markup: `<figcaption class="fig"><span class="fig__no" aria-hidden="true"></span><span class="fig__title">…</span><span class="fig__meta">…</span></figcaption>`.
  - `.fig__no::before` shows `"FIG. " counter(fig, decimal-leading-zero)`. `main` has `counter-reset: fig` and `.fig` has `counter-increment: fig`.
  - Set in `--f-mono`, uppercase, letter-spacing ≈ .14em.
  - `.crop`: a CSS-only utility that draws four 14 px L-shaped corner marks, 1 px thick, in `var(--line)`, offset 8 px outside the element's box. Use a pseudo-element with gradients; no extra markup.
  - `.label`, the section indices, is set in `--f-mono`.
- **Produces:** check name `labels`.

- [ ] **Step 1: Add a failing `labels` check** at 1440×900. It asserts that:
  - The section label texts, in DOM order, start with `(01)`, `(03)`, `(04)`, `(05)`, `(06)`, `(07)`, `(08)`. (02) arrives in Task 5; the check then expects `(01)`…`(08)` once `#assembly` exists.
  - Every `.fig__no` computed `::before` content matches `/^"FIG\. \d\d"$/`, and the numbers are consecutive from 01.
  - `getComputedStyle(document.querySelector('.label')).fontFamily` includes `JetBrains Mono`.
  - `src/index.html` contains no GSAP ease string matching `/ease:\s*['"](power|expo|sine|circ|back|elastic|bounce)/`. Read the file with `fs`.
- [ ] **Step 2: Run and see it fail.** Run `node ez-cabinet/tests/check.js --target src --only labels`.
- [ ] **Step 3: Implement.**
  - Renumber the labels per Global Constraints.
  - Convert the intro figures' and work cards' captions to the `.fig` markup, keeping their existing titles and meta text. The work card's `.work-card__num` is replaced by `.fig__no`. Process shots and process list images get no `.fig`.
  - Add `.crop` to the intro figures and the process frame.
  - Show zero-padded counters such as `01 / 05` in the work HUD and the process progress.
  - Replace every non-trio ease with `E.out`, `E.in`, `E.inOut` or `'none'`, choosing whichever is closest in feel.
  - Leave reviews and FAQ captions untouched.
- [ ] **Step 4: Run and see it pass.** Then run the full check suite on src.
- [ ] **Step 5: Build, run the dist checks, then commit.** `git commit -am "ez-cabinet: FIG label system, crop marks, mono indices, unified easing"`

### Task 4: Blueprint-to-photo reveals

**Files:** Modify `ez-cabinet/tools/images.py`, `ez-cabinet/src/index.html`, `ez-cabinet/tests/check.js`; create `ez-cabinet/src/img/*.bp.webp` (8 files); regenerate `ez-cabinet/index.html`.

**Interfaces:**
- **Consumes:** `.fig` and `.crop` from Task 3; `scrollThrough` and `CHECKS` from Task 1.
- **Produces:**
  - `make_blueprint(photo: Path, out: Path, max_width: int = 900) -> int`. It writes an RGBA WebP: brass `#C9A24D` lines on a fully transparent background, the same aspect ratio as the photo, ≤ 70 KB each. The edge algorithm and thresholds are the builder's call, with the aim of clean architectural lines rather than noise.
  - `BLUEPRINTS: list[str]`: the hero `un-1622372738946-62e02505feb3`, the 5 work-card photos, and the 2 intro figure photos.
  - Markup contract: the media wrapper gets class `has-bp` and contains the photo `<img>` plus a sibling `<img class="bp" src="img/<name>.bp.webp" alt="" aria-hidden="true" decoding="async">` absolutely covering it. The `bp` image has `pointer-events: none`.
  - JS function `blueprints(desktop: boolean)`, called from `build()` inside the motion-allowed matchMedia branch:
    - Work cards use `containerAnimation` on desktop.
    - Each reveal is scrubbed: the photo wipes in with `clip-path` from `inset(0 0 100% 0)` to `inset(0 0 0% 0)` while `.bp` fades to opacity 0.
    - Hero: inside the loader exit / `playHero`, the blueprint shows first (~0.6 s), then the photo wipes in.
  - Reduced motion: `.bp` has `display: none`.
- **Produces:** check name `blueprint`.

- [ ] **Step 1: Add a failing `blueprint` check** at 1440×900 and 390×844. It asserts that:
  - `document.querySelectorAll('.has-bp').length === 8`.
  - Every `.bp` image is loaded.
  - After `scrollThrough` plus scrolling each `.has-bp` into the viewport centre (for work cards: `scrollPin(page, '.work', p)` for the card's p), each wrapper's `.bp` opacity ≤ 0.05 and its photo's computed `clip-path` is `none` or matches `/inset\(0(%|px)? 0(%|px)? 0(%|px)? 0(%|px)?\)/`.
  - Also passes under `reducedMotion: 'reduce'`, where `.bp` is `display: none`.
- [ ] **Step 2: Run and see it fail.**
- [ ] **Step 3: Generate the blueprint files.** Implement `make_blueprint` and run it. Expected: 8 `.bp.webp` files, each ≤ 70 KB. Look at two of them yourself and adjust until they read as line drawings.
- [ ] **Step 4: Implement the markup, CSS and `blueprints()`.** Keep the v1 hero split-text timing intact.
- [ ] **Step 5: Run `blueprint`, then the full suite on src. Build, then run the dist suite.** Expected: all PASS, size ≤ 2.5 MB.
- [ ] **Step 6: Commit.** `git commit -am "ez-cabinet: blueprint-to-photo reveals for hero, intro and work"`

### Task 5: "Scroll to build it" assembly section

**Files:** Modify `ez-cabinet/src/index.html` (new section between `#about` and `#services`, CSS, JS `assembly(desktop)`, header/menu anchors), `ez-cabinet/tests/check.js`; regenerate `ez-cabinet/index.html`.

**Interfaces:**
- **Consumes:**
  - `.fig`, `.crop` and `.label` from Task 3.
  - Photo `img/tt-570487230627758091.webp`; it dedupes with the work card.
  - `scrollPin`, `overlaps` and `CHECKS`.
- **Markup:**
  - `<section class="assembly" id="assembly" data-theme="ink" aria-labelledby="assembly-title">` contains:
    - Label `(02) — Assembly`.
    - `h2#assembly-title.display` "From flat-pack / to finished.".
    - Cue text "Scroll to build it".
    - `.assembly__count` "01 / 04".
    - Four `.assembly__step` captions:
      1. `01 Parts`: "Every panel, cam and dowel counted before the first turn of a screw."
      2. `02 Frame`: "Sides, top and back squared up and locked."
      3. `03 Doors`: "Hinges set, arched doors hung and lined up to the gap."
      4. `04 Done`: "Level, tight, clean — then the photo."
    - `.assembly__stage` containing the SVG and the photo figure. The figure is `figure.assembly__photo.crop` with the sideboard photo (alt text "Three black arched sideboards assembled and lined up in a dining room") and a `.fig` caption with title "Sideboards, assembled" and meta "Reynoldsburg, OH".
- **SVG:**
  - `<svg class="assembly__svg" viewBox="0 0 1200 900" role="img" aria-labelledby="asm-t asm-d">` with `<title id="asm-t">` and `<desc id="asm-d">` describing an exploded sideboard being assembled.
  - An original line drawing (stroke `currentColor`/brass, no fills except `none`) of ONE low sideboard with two arched doors and no drawer, in an axonometric/oblique projection. It is a separate drawing, not traced from the photo. Parts:
    - `.part` groups carry `data-part`: `side-l`, `side-r`, `top`, `bottom`, `back`, `shelf`, `plinth`, `door-l`, `door-r`.
    - Hardware groups: `hinges`, `cams` (cam locks + dowels) and `pulls`.
  - `.callout[data-for=<part>]`: lettered A–L, with leader lines.
  - `.dim`: dimension lines with inch values, e.g. `60"` wide, `32"` high, `18"` deep.
  - Every stroked shape has `pathLength="1"`.
- **JS:**
  - `const ASSEMBLY_EXPLODE = { 'side-l':[x,y], … }` holds exploded offsets in SVG units, at least 60 units each for the panels.
  - `assembly(desktop: boolean)`:
    - Pinned, `scrub: 1`, `refreshPriority: 3`. Pin length is `innerHeight × 3.2` on desktop and `× 2.6` on mobile.
    - Phase 1: strokes draw (`stroke-dasharray: 1`, `stroke-dashoffset` 1→0).
    - Phase 2: parts translate from their exploded offsets to `0,0` in build order (carcass → plinth → shelf → doors → hardware). Callouts fade out and the counter steps 01→04.
    - Phase 3: the photo reveals over the drawing with a clip wipe and the drawing fades to 0.12.
    - Skipped when `innerHeight < 500`, the same rule as Task 2.
  - Reduced motion and no-JS: the drawing is assembled (no offsets), strokes are drawn, callouts are visible, and the photo shows below it.
- **Anchors:** add "Assembly" to the header nav and the menu list. The menu's small numbers become 01–06.
- **Produces:** check names `assembly` and `anchors`.

- [ ] **Step 1: Add failing checks.**
  - `assembly` runs at all six viewports:
    - The SVG has `role="img"` and a non-empty `<title>`.
    - `scrollPin(page, '.assembly', 0.02)`: at least 6 `.part` groups have a computed translate of 40 or more SVG units (use `getCTM()` vs the identity).
    - `scrollPin(page, '.assembly', 0.999)`: every `.part` is within 0.5 units of the identity, the photo `img` satisfies `visibleAt`, and `.assembly__count` reads `04 / 04`.
    - At p = 0.15, 0.5 and 0.85: `overlaps(page, ['.assembly .label', '#assembly-title', '.assembly__count', '.assembly__step (visible one) ', '.assembly__stage'])` is empty.
    - Under `reducedMotion: 'reduce'` at 1440×900: every `.part` is at the identity on load.
  - `anchors` runs at 1440×900 and 390×844 (the latter via the menu button). For every `a[href^="#"]` in `.nav` and the menu: click it, wait 1500 ms, and assert the target section's `.label` (or heading) rect lies inside the viewport.
  - Update `labels` so it expects `(01)`…`(08)`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement the markup, SVG, CSS and `assembly()`.** Register the section with the theme stage and the header probe; it uses `data-theme="ink"`. Look at screenshots at 1440×900 and 390×844 for phases 0, 0.5 and 1 yourself, and refine the drawing until it reads clearly as a sideboard.
- [ ] **Step 4: Run all checks on src. Build, then run all checks on dist.** Expected: all PASS, size ≤ 2.5 MB.
- [ ] **Step 5: Commit.** `git commit -am "ez-cabinet: Scroll-to-build-it exploded assembly section"`
