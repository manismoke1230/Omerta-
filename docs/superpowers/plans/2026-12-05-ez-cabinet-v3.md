# EZ Cabinet v3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every v2 bug, build the owner's three upgrades (smaller tall photos, the loader and label polish, a desktop 3D sideboard), give visitors a direct way to price and text a job to Elab, and replace generic effects with ones only this business has.

**Architecture:**
- The page stays a single built file. `ez-cabinet/src/index.html` is the editable page, and `ez-cabinet/build.py` inlines every image (and, from Task 14, every local script) into `ez-cabinet/index.html`.
- Two new script files keep big features out of the 2,400-line page:
  - `src/js/core.js` holds the owner's facts (the config block), contact links, the sticky bar, Box Count and the live hours line. It needs no CDN, so all of that works even when the animation libraries are slow or blocked.
  - `src/js/gl.js` holds the 3D renderer.
- Motion stays in the page script (GSAP, ScrollTrigger, Lenis).

**Tech Stack:**
- HTML, CSS and vanilla JS.
- GSAP 3.15.1 (ScrollTrigger, SplitText, CustomEase) and Lenis 1.3.30 from cdn.jsdelivr.net.
- three 0.187.0 `+esm` from cdn.jsdelivr.net (Tasks 14–15).
- Python 3 (Pillow, numpy) for the build and image tools.
- Node 22 with global Playwright and Chromium for the checks, and `node:test` for core.js.

**Spec:** `docs/superpowers/specs/2026-12-05-ez-cabinet-v3-design.md`, approved by the owner on 2026-12-05. Read it with this plan. "§" and item numbers (A1, C3, V10…) point into it, and it holds the measured targets and the reasons.

## Global Constraints

- **Built file:**
  - `ez-cabinet/index.html` must stay at or below 2,500,000 bytes (`MAX_BYTES`). Never hand-edit it.
  - Rebuild with `python3 ez-cabinet/build.py` and commit src and dist together.
- **Dedupe contract:**
  - The build inserts the image copy script immediately before the first `<script` after `<body>`.
  - No `<img>` may come after that script. New `<img>` markup goes before the first body script, and new early scripts go in `<head>`.
- **Viewer:**
  - CSP: `img-src 'self' data: blob:`; `style-src 'self' 'unsafe-inline' fonts.googleapis.com`.
  - The only network hosts are fonts.googleapis.com, fonts.gstatic.com and cdn.jsdelivr.net.
  - The Claude app's desktop frame is about 1200×609. On iPhone the app uses WebKit, which is not available here.
- **Pinned versions:** GSAP 3.15.1, Lenis 1.3.30, three 0.187.0. jsDelivr scripts loaded by tag carry SRI and `crossorigin="anonymous"`.
- **Palette:** `--ink:#0D0C0A; --walnut:#1C1611; --bone:#EEE7DB; --brass:#C9A24D; --brass-deep:#7A5C1E; --muted-ink:#A49D91; --muted-bone:#5C554A`.
- **Eases:**
  - GSAP: only `E.out` (0.19,1,0.22,1), `E.inOut` (0.77,0,0.18,1), `E.in` (0.7,0,0.84,0), or `'none'` for linear scrub maps.
  - CSS transitions use the same curves.
  - CSS `steps()` is allowed only for the reduced-motion loader.
- **Animated properties:** transform and opacity; clip-path for reveals; stroke-dashoffset for line drawing.
- **Reduced motion:** no Lenis, no pins, calm opacity fades only.
- **Breakpoints:** phones are `max-width: 899px`. Short screens (`max-height: 499px`) get no pins.
- **Pin refresh priorities:** assembly 3, process 2, work 1.
- **Business facts:**
  - The only sources are spec §2: the owner's answers, the owner's Thumbtack text, and the reviews.
  - Every value is read from `EZ` in `src/js/core.js`. UI for a `null` value is hidden, with no placeholder.
  - The markup uses typographic apostrophes (’). Tests normalise ’ to ' before comparing.
- **Voice (V2, V27):** first person, Elab. The crew of three is mentioned once. Keep "we" only where it means Elab and the customer together ("before we talk price", "We walk it together").
- **Sections:** the (01)–(08) labels stay: The pro, Assembly, Services, Process, Selected work, Word of mouth, FAQ, Start a project. The new blocks (Box Count, landlords, Your turn) carry no number.
- **No copying:** no wording, assets, layout or signature moments from madegood.space. No imitation of a brand's instruction manuals.
- **Images:** named `tt-<thumbtackId>.webp` and `un-<unsplashId>.webp`. No srcset, no preload.
- **Browsers:** never run `playwright install`, and never install another browser.
- **Tests:**
  - Every behaviour change starts with a check that fails first.
  - Never weaken, skip or delete an assertion to get green.
- **Commits and git:**
  - Commit with explicit pathspecs.
  - End every message with:
    ```
    Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
    Claude-Session: https://claude.ai/code/session_01QE3ZjiXpYFPi65PVoRUhqM
    ```
  - Put no model names anywhere else.
  - Push to `claude/modest-faraday-lj4jtt`.
- **Rulings:** any new decision made for the owner is added as the next row (V28 onwards) of the ledger in spec §2, in the same commit as the change.

## Decisions this plan makes

- **The JS split above.** `core.js` is the first body script, placed before the CDN tags. Task 14 adds script inlining to `build.py`, and Task 16 creates `core.js`. The spec puts the config block "at the top of the page script"; `core.js` is that place, so it works without the CDN.
- **Images without JS (A14).**
  - The spec fixes these by reordering markup, so that each file's first use is one a visitor sees without JS. Instead, `build.py` lets the use marked `data-primary` carry the image data. The effect is the same, without moving sections (Task 5).
  - Neither fix can show every use without JS: `tt-570487230627758091.webp` is shown three times in the static layout and is inlined once. Placeholders the copy script never filled are therefore removed from the layout without JS (`html:not(.js) img[data-dup]{display:none}`), where before they showed as empty frames.
- **The 3D edge-contrast test (B5).** The spec samples at p=0.999, but by then the canvas has faded to 0.12 under the photo. Task 15 samples the finished model just before that fade, which is what V10's "brass edges kept at 0.6" protects.
- **New rulings, added to the spec ledger with this plan:**
  - **V21 (D1):** the level vial replaces the badge. The Ohio swallowtail notch is used only on the FIG tags, the Box Count estimate tag and a "Built in Ohio" footer tag.
  - **V22 (A2):** the fixed colour stage is deleted. Each section paints its own background, and a brass seam draws across each boundary.
  - **V23 (D9):** the marquee stays, because it names the services, but loses its velocity skew.
  - **V24 (C2/C3):** with a phone number, the sticky bar carries only Text and Call. The Box Count sheet opens from the service rows, the header and hero quote buttons, and the CTA.
  - **V25 (D9):** the other template-style devices stay as they are: the split-letter hero type, the word-by-word intro fade, the count-up stats, the giant footer wordmark and the gallery's outline text. v3 retools the badge, loader, cursor, grain, CTA wipe, marquee skew and services hover instead.
  - **V26 (C4):** every quote button reads "Price my job": header, hero, CTA, work outro and menu. With JS it opens Box Count as a sheet; without JS it is a link to `#boxcount`. Thumbtack becomes a secondary text link.
  - **V27 (C6):** the hero line becomes "I make it look EZ.", the services title "What I build" and the marquee's label "What I put together", because the owner asked for the copy to centre on "I".

## Review Focus

These are the inputs a real visitor will hit that no task's main tests cover. Each has a test in the task named.

1. **Inside the Claude app's frame, `sms:`, `tel:` and the clipboard can be blocked.** The visitor must still get the "Didn't open?" panel, with the number and the whole message selectable (Task 20, `boxsendframe`).
2. **With the CDN slow or blocked,** the sticky bar, Box Count's price and message, and the text link must all still work (Task 18 `stickybarnocdn`, Task 19 `boxcountnocdn`).
3. **A visitor in another time zone** must still see Reynoldsburg time in "On the tools today" (Task 23, `ontools` run in America/Los_Angeles).
4. **Messy input** must give the right area result, and a text whose body decodes to exactly the composed message. Cases: a ZIP+4, spaces or letters in the ZIP, and notes with `& # ?`, a newline and an emoji (Task 19 node tests, Task 20 `boxsend`).
5. **Resizing a desktop window across the 3D gate while 3D runs** must dispose the 3D, show the SVG and log no errors (Task 15, `assembly3dresize`).

## How to run things

- **Unit tests:** `python3 -m unittest discover -s ez-cabinet/tests -p 'test_*.py'`. From Task 19, also `node --test ez-cabinet/tests/core.test.js`.
- **Checks:** `node ez-cabinet/tests/check.js --target src --only a,b [--viewport WxH]`. For dist, run `python3 ez-cabinet/build.py` first, then use `--target dist`.
- **What implementers run:**
  - their own checks;
  - `console,hosts,images` at `1440x900` and `390x844`;
  - the unit tests.
- **Full suites** run at the phase checkpoints, in the background. Each takes 30 minutes or more.

## Harness conventions (`ez-cabinet/tests/check.js`)

- **A check** is `name: { viewports, run(ctx) → string[] failures, …options }`. Existing options: `reducedMotion`, `initScript`, `blockCdn`, `slowCdn`, `distOnly`.
- **New options, and the task that adds each:**
  - `path` (URL suffix such as `#faq` or `?3d=force`) and `cpuThrottle`: Task 3
  - `noJs`: Task 5
  - `slowFontsCss`: Task 6
  - `slowFonts` and `slowHero`: Task 11
  - `frame` (`{width, height}`, wraps the page in an iframe and passes `ctx.frame`): Task 14
  - `timezoneId` and `clockTime`: Task 23
- **New ctx fields:** `url` (Task 3) and `consoleWarnings` (Task 8).
- **Shared helpers:**
  - `bgColorAt`, `contrastRatio` and `contrastFailures` (Task 2)
  - `tabThrough` (Task 4)
  - `window.__asmTl()`: a page-side helper that returns the assembly timeline. runCheck injects it into every check's page with `addInitScript` (Task 1).

## Budget ledger (built bytes; each task that changes the build adds a row)

| After | Built bytes | Change |
|---|---|---|
| 19f83ef | 1,919,958 | — |
| Task 9 (after a98a717) | 1,677,509 | −254,184 vs 1,931,693 at a98a717 |
| Task 13 | 1,699,228 | +18,064 vs 1,681,164 at c43d173 (the ASSEMBLY_MODEL and ASSEMBLY_PROJ block is 18,014 B) |
| Task 14 | 1,717,257 | +18,029 vs 1,699,228 at a790ab3 (js/gl.js inlined is 10,023 B; the gate, load path, swap and CSS 8,006 B; three itself comes from the CDN at run time) |
| Task 15 | 1,736,044 | +18,787 vs 1,717,257 at 81b2950 (js/gl.js +14,274 B to 24,278 B: camera poses and blend, lacquer and brass finish, ghosts, draw-in, door swing, 3D dimensions, frame timing; index.html +4,513 B: G tweens, watchdog, teardown and dimension labels) |
| Task 15 fix 1 | 1,736,341 | +297 vs 1,736,044 at cdea788 (the door swing after the doors land, a gap before the pulls, the dimensions drawn by the fade) |
| Task 16 | 1,743,179 | +6,838 vs 1,736,341 at dc3f252 (js/core.js inlined, 50 ZIPs included; FAQ entries, price markup and copy in index.html) |
| Task 17 | 1,750,238 | +7,059 vs 1,743,179 at a0c7ea4 (installer block, landlords block, guarantee and credentials lines, longer review excerpts and job-detail lines, Lori R.'s paired quote and its reveal, CSS) |
| Task 18 | 1,756,020 | +5,782 vs 1,750,238 at 81099ae (the sticky bar's CSS, markup and logic in js/core.js; the header number, contact links and the pin-active toggles in index.html) |
| Task 19 | 1,780,504 | +24,484 vs 1,756,020 at f98ac3c (Box Count: the price engine, message, ZIP check and builder wiring in js/core.js; the section markup and CSS in index.html) |
| Task 20 | 1,795,567 | +14,912 vs 1,780,655 at 3f2f2d5 (Box Count sending: buttons, QR, clipboard, "Didn't open?" panel and the sheet in js/core.js; the dialog, the CTA block, the quote-button wording and CSS in index.html) |
| Task 21 | 1,795,888 | +321 vs 1,795,567 at 99e87cc (the level vial and bubble ticker, three swallowtail clip-paths and the footer tag, less the badge markup, CSS and spin) |
| Task 22 | 1,802,131 | +6,243 vs 1,795,888 at 0a15654 (the screws tag and footer screw button, their CSS and the count script in index.html, the `land0`-`land7` labels; the footer wordmark's padding became a margin) |
| Task 23 | 1,804,597 | +1,890 vs 1,802,707 at f773521 (`EZ.toolsLine`, the render and minute timer in js/core.js; the two `.tools-line` spans; the Scroll cue's CSS and keyframes removed) |
| Task 24 | 1,818,138 | +13,541 vs 1,804,597 at a06e7e2 (the Your turn section, its CSS and game script in index.html, the callout helpers hoisted out of `assembly()`, the per-part `part` override in js/gl.js; fix round 1: the static drawing's photo back at the end, its game drawing capped to the screen height) |
| Task 25 | 1,827,825 | +9,687 vs 1,818,138 at c59a449 (the site plan SVG 3.4 KB, its CSS and draw-in in index.html; `EZ.ZIP_TOWN`, `EZ.zipTown`, `EZ.OUTSIDE` and the ZIP field logic in js/core.js) |
| Task 26 | 1,832,675 | +4,878 vs 1,827,797 at 77209d7 (the fridge sheet: print CSS and #fridge markup in index.html; Print and Share buttons, the sheet sync and the share call in js/core.js) |
| Task 27 | 1,837,640 | +4,965 vs 1,832,675 at 656a094 (the match-cut: the photo's `data-box`, the drawing's move onto it and the 3D's `G.box` in index.html, the CSS that clears the move for the 3D and Your turn; the frontal pose landing on `G.box` in js/gl.js) |
| Task 28 | 1,864,228 | +26,588 vs 1,837,640 at HEAD (all seven traced blueprints on one 1.25 px antialiased stroke at their displayed width: kitchen 2,132 to 5,270 B, hutches 4,440 to 7,478 B, sideboard 2,282 to 5,762 B, hammer 1,772 to 3,294 B, dresser 4,940 B, patio 6,114 B, sectional 4,926 B after the redraw) |
| Task 29 | 1,769,378 | −94,850 vs 1,864,228 at HEAD (every photo re-encoded from its original through `grade`: photo files 1,072,064 to 1,000,478 B, −71,586 B; fix round 1 made the white balance a partial grey-world correction and the black lift a real black point, −41,430 B more; the work-card recrop CSS and its `--zoom` read are small additions) |

## Progress (full-suite counts at each checkpoint)

| Checkpoint | Unit | src pass/fail | dist pass/fail |
|---|---|---|---|
| 19f83ef | 12 OK | 57/0 | 58/0 |
| Phase A: a98a717 | 18 OK | 95/8 | 96/8 |
| Phase A fixes: 76c586c (re-run `assembly,nojs`; all 8 failures were `assembly`) | 21 OK | 10/0 | 10/0 |
| Phase B: dc3f252 | 34 OK | 130/0 | 130/1 (`loaderfast` 4616 ms vs 4600; re-runs flake at the threshold — 2 of 7 over at dc3f252, 1 of 4 at c1a5307 (Task 11's head), so not a Phase B regression; routed to the final fix wave) |
| Phase C: 99e87cc | 70 OK, node 14/14 | 158/1 (`longtask` 822 ms vs 815 under a concurrent implementer run; re-run idle) | 158/2 (`pairs` @390 is a test defect: it selects `img[data-primary]`, which build.py strips by design — mini-fix queued; `loaderfast` 4681 ms, the known threshold flake routed to the final fix wave) |

---

## Phase A: bugs

### Task 1: The drawing draws, and its timeline follows the flights (A1; A14, timeline)

**Files:**
- Modify: `ez-cabinet/src/index.html`: `assembly()` (~1798–1912)
- Test: `ez-cabinet/tests/check.js`: runCheck injects `window.__asmTl`; new checks `drawing` and `asmtimeline`

**Interfaces:**
- Produces:
  - the assembly timeline gets labels `flightsEnd` (end of the last flight) and `dims` (start of the dimension lines);
  - the counter marks stay `[1.85, 6.05, 8.3]`;
  - `window.__asmTl()`, injected by runCheck into every check's page, returns `ScrollTrigger.getAll().find(t => t.trigger && t.trigger.id === 'assembly').animation`.
- Consumed by: Tasks 12, 15, 22, 24 and 27.

- [ ] **Step 1: Write the failing checks**

```js
drawing: { viewports: ['1440x900', '390x844'], run: async ({ page }) => page.evaluate(() => {
  const tl = __asmTl(), out = [];
  // a linear draw-in stroke, then an E.out dimension line (sampled early, where E.out still moves)
  for (const [sel, fs] of [['.part > .w', [0.2, 0.4, 0.6, 0.8]], ['.dim path', [0.05, 0.1, 0.15, 0.2]]]) {
    const el = document.querySelector('.assembly__svg ' + sel), tw = tl.getTweensOf(el)[0], own = tw.vars.duration;
    const v = fs.map(f => { tl.seek(tw.startTime() + own * f, false); return parseFloat(getComputedStyle(el).strokeDashoffset); });
    if (!v.every(x => x > 0 && x < 1)) out.push(`${sel}: stroke-dashoffset ${v} not strictly between 0 and 1`);
    if (!v.every((x, i) => !i || x < v[i - 1])) out.push(`${sel}: stroke-dashoffset ${v} not decreasing`);
  }
  return out;
}) },
asmtimeline: { viewports: ['1440x900'], run: async ({ page }) => page.evaluate(() => {
  const L = __asmTl().labels, out = [];
  if (!(L.flightsEnd > 0)) out.push('no flightsEnd label');
  if (!(L.dims >= L.flightsEnd)) out.push(`dimensions start at ${L.dims}, before the last flight ends at ${L.flightsEnd}`);
  return out;
}) },
```

- [ ] **Step 2: Run it and watch it fail**
  - Run: `node ez-cabinet/tests/check.js --target src --only drawing,asmtimeline`
  - Expected: FAIL with "stroke-dashoffset 1,1,0,0 not strictly between 0 and 1" (GSAP rounds px), and with "no flightsEnd label".
- [ ] **Step 3: Fix the rounding.** Add `autoRound: false` to the three `strokeDashoffset` tweens in `assembly()`: the strokes at 0, the callout lines at 0.6, and the dimension paths. Grep the page for any other `strokeDashoffset` tween and add it there too.
- [ ] **Step 4: Derive the times.**
  - Before the flight loop: `if (!ASSEMBLY_FLIGHTS.some(f => f.includes('hinges'))) throw new Error('assembly: no hinges flight')`. `build()`'s catch already shows the static page.
  - After the loop:
    - `const flightsEnd = t - 0.48 + 0.42`, then `tl.addLabel('flightsEnd', flightsEnd)`;
    - `const dimsAt = Math.max(7.4, flightsEnd + 0.1)`, then `tl.addLabel('dims', dimsAt)`;
    - the dimension paths start at `dimsAt`, and the dimension text at `dimsAt + 0.2`.
  - Keep the marks, the photo wipe at 8.3 and the step swaps.
- [ ] **Step 5: Run and watch it pass.** Run `--only drawing,asmtimeline,assembly,labels,console`. Expected: all ok.
- [ ] **Step 6: Rebuild, run `--target dist --only drawing,asmtimeline,size`, and commit** `ez-cabinet/src/index.html ez-cabinet/index.html ez-cabinet/tests/check.js` with the message "ez-cabinet: the assembly drawing draws instead of jumping, and the dimensions wait for the last part".

### Task 2: Sections paint their own backgrounds (A2; V22)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - CSS 90–100: `[data-theme]` gets `background: var(--bg)`; delete `.stage`, `.stage__layer` and the no-JS background rules they made necessary;
  - markup 689: delete the `.stage` div;
  - `frameSystems()`: delete the stage layer loop (~2093–2160); the badge and marquee parts stay;
  - new `seams()` in the page script, and the `data-seam` markup.
- Test: `ez-cabinet/tests/check.js`: helpers `bgColorAt`, `contrastRatio`, `contrastFailures`; checks `contrast` and `contrastrm`.

**Interfaces:**
- Produces (consumed by Tasks 4 and 5):
  - `bgColorAt(page, x, y) → Promise<[r,g,b] | null>`. It composites the computed background colours of `document.elementsFromPoint(x, y)` from the top down until opaque. It returns `null` when an `img`, `canvas`, `video` or `svg image` is hit first.
  - `contrastRatio(a, b) → number` (WCAG).
  - `contrastFailures(page, { step = 0.25, only }) → Promise<string[]>`. It walks scrollY from 0 to the end in steps of `step × innerHeight`, using `lenis.scrollTo(y, { immediate: true })` when Lenis exists, then two rAFs and 150 ms.
    - At each stop it judges every element with a direct text node whose rect overlaps the viewport by at least 8 px, whose effective opacity is at least 0.5, and which isn't inside `[aria-hidden="true"]`.
    - Thresholds: at least 4.5 if the font is under 24 px, at least 3 otherwise.
    - Elements over images are skipped. Each failure reads `selector ratio:1 at y=…`, deduplicated per selector.

- [ ] **Step 1: Write the failing checks**

```js
contrast: { viewports: ['1200x609', '1440x900', '390x844'], run: async ({ page }) => {
  const out = await contrastFailures(page, { step: 0.25 });
  await page.evaluate(() => scrollTo(0, 0)); await sleep(300);
  await page.evaluate(() => scrollTo(0, document.querySelector('#services').offsetTop)); await sleep(300); // one big jump
  out.push(...(await contrastFailures(page, { only: '.service__name' })).map(m => `after one jump: ${m}`));
  return out;
} },
contrastrm: { viewports: ['1440x900', '390x844'], reducedMotion: true, run: async ({ page }) => contrastFailures(page, { step: 0.25 }) },
```

- [ ] **Step 2: Run them and watch them fail.** Run `--only contrast,contrastrm`. Expected: FAIL. For example, the stat numbers at about 1.0:1 on `390x844`, and the service names at about 1.05:1 on `1200x609`.
- [ ] **Step 3: Implement the backgrounds.**
  - Every `main > section` and the footer paints `var(--bg)` through its `data-theme`.
  - Delete the stage element, its CSS and its loop.
- [ ] **Step 4: Add the seams.**
  - Mark with `data-seam` each section whose `data-theme` differs from the previous section's.
  - CSS: `[data-seam]::before{content:'';position:absolute;inset:0 0 auto;height:1px;background:var(--brass);transform:scaleX(var(--seam,1));transform-origin:left}`.
  - `seams()` tweens `--seam` from 0 to 1 with `E.inOut` over 0.8 s, once, when the section's top reaches 85%.
  - Under reduced motion, `--seam` stays 1 (static).
- [ ] **Step 5: Run and watch it pass.** Run `--only contrast,contrastrm,reduced,blueprint,console`. Expected: all ok.
- [ ] **Step 6: Rebuild, run dist `--only contrast`, and commit** the src, dist and check.js files.

### Task 3: Boot: reloads open at the top, hash links land, the build yields, a reduced-motion change reloads (A3; A14, build yield and live toggle)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - 1603–1609;
  - `build()` (2304–2334);
  - the end flow (2381–2398).
- Test: `ez-cabinet/tests/check.js`:
  - runner options `path` and `cpuThrottle` (`Emulation.setCPUThrottlingRate` through a CDP session before `goto`), and `ctx.url` (the page URL without a hash);
  - `reload` gets one more assertion;
  - new checks `hash`, `longtask` and `rmtoggle`.

**Interfaces:**
- Produces:
  - `build() → Promise<void>`, which resolves after `ScrollTrigger.sort(); ScrollTrigger.refresh()`;
  - performance marks `ez:build:start` and `ez:build:end`;
  - `landOnHash()`.
- Consumed by: Task 11, which awaits `build()`.

- [ ] **Step 1: Write the failing checks**

```js
// reload: after the existing loader wait
const y = await page.evaluate(() => scrollY); if (y !== 0) out.push(`reload landed at ${Math.round(y)}, not the top`);

hash: { viewports: ['1440x900', '390x844'], run: async ({ page, url }) => {
  const out = [];
  for (const h of ['#faq', '#work']) {
    await page.goto(url + h, { waitUntil: 'load' });
    await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }); await sleep(800);
    const off = await page.evaluate(h => { const el = document.querySelector(h), st = ScrollTrigger.getAll().find(t => t.pin && t.trigger === el);
      return st ? scrollY - st.start : el.getBoundingClientRect().top; }, h);
    if (Math.abs(off) > 4) out.push(`${h} landed ${Math.round(off)}px off`);
  }
  return out;
} },
longtask: { viewports: ['1440x900'], cpuThrottle: 6,
  initScript: () => { window.__lt = []; new PerformanceObserver(l => l.getEntries().forEach(e => __lt.push([e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true }); },
  run: async ({ page }) => page.evaluate(() => {
    const s = performance.getEntriesByName('ez:build:start')[0], e = performance.getEntriesByName('ez:build:end')[0];
    if (!s || !e) return ['no ez:build marks'];
    const worst = Math.max(0, ...__lt.filter(([t, d]) => t + d > s.startTime && t < e.startTime).map(([, d]) => d));
    return worst > 300 ? [`longest task during the build: ${Math.round(worst)} ms at 6x CPU`] : [];
  }) },
rmtoggle: { viewports: ['1440x900'], run: async ({ page, consoleErrors }) => {
  const nav = page.waitForNavigation({ timeout: 5000 }).then(() => true, () => false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (!(await nav)) return ['changing prefers-reduced-motion did not reload the page'];
  await page.waitForFunction(() => !document.querySelector('.loader'), null, { timeout: 15000 }).catch(() => {});
  const pins = await page.evaluate(() => window.ScrollTrigger ? ScrollTrigger.getAll().filter(t => t.pin).length : 0);
  return (pins ? [`${pins} pins after switching to reduced motion`] : []).concat(consoleErrors.map(e => `console: ${e}`));
} },
```

- [ ] **Step 2: Run them and watch them fail.** Run `--only reload,hash,longtask,rmtoggle`. Expected:
  - "reload landed at …";
  - "#faq landed …px off";
  - "no ez:build marks";
  - "did not reload".
- [ ] **Step 3: Scroll memory and hash landing.**
  - Right after `ScrollTrigger.config(...)`, call `ScrollTrigger.clearScrollMemory('manual')`.
  - `landOnHash()` runs after `build()` on the normal path (not `late`). It scrolls with `immediate: true` to the hash target, or to that target's pin start if it is pinned.
- [ ] **Step 4: Make the build yield.**
  - `build()` marks `ez:build:start` and `ez:build:end`.
  - Inside the `mm.add` callback, run each section setup through `ctx.add(() => setup())`, with `await new Promise(requestAnimationFrame)` between setups, so the matchMedia context still records them.
  - Collect undo functions in the bag. Resolve after the last step, the sort and the refresh.
  - If 300 ms is out of reach for one setup, record the measured worst case as a ruling and set the threshold 15% above it.
- [ ] **Step 5: Reload on a reduced-motion change.** `matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => location.reload())`.
- [ ] **Step 6: Run and watch it pass.** Run `--only reload,hash,longtask,rmtoggle,slowcdn,nocdn,anchors,console`. Expected: all ok.
- [ ] **Step 7: Rebuild, run dist `--only reload,hash`, and commit.**

### Task 4: Keyboard reach, focus rings and touch targets (A4, A5; A14, menu rotation, tap targets, back to top, arrow)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - `cta()`, `work()` and `calmReveals()`;
  - CSS 81, 191–194 and 557;
  - menu foot 735, footer 1538, the menu button;
  - `openMenu`/`closeMenu` (2249–2275).
- Test: `ez-cabinet/tests/check.js`: helper `tabThrough`; checks `keyboard`, `keyboardrm`, `focusrings`, `menurotate`, `targets`.

**Interfaces:**
- Consumes: `bgColorAt` and `contrastRatio` (Task 2).
- Produces: `tabThrough(page, max = 250) → Promise<Array<{ key, top, bottom, vh, scrollLeft }>>`. It presses Tab up to `max` times, waits 300 ms after each, and records `document.activeElement.dataset.k`, its rect, `innerHeight` and `.work.scrollLeft`.

- [ ] **Step 1: Write the failing checks**

```js
const keyboardRun = async ({ page }) => {
  const want = await page.evaluate(() => Array.from(document.querySelectorAll('main a[href], main button, main summary'))
    .filter(el => el.getClientRects().length && !el.closest('[inert]') && !(el.closest('details:not([open])') && el.tagName !== 'SUMMARY'))
    .map((el, i) => (el.dataset.k = 'k' + i)));
  const seen = await tabThrough(page), order = seen.map(s => s.key).filter(Boolean), out = [];
  want.forEach(k => { const n = order.filter(o => o === k).length; if (n !== 1) out.push(`${k} focused ${n} times`); });
  if (order.join() !== want.filter(k => order.includes(k)).join()) out.push('focus order differs from DOM order');
  seen.filter(s => s.key && (s.bottom <= 0 || s.top >= s.vh)).forEach(s => out.push(`${s.key} focused off-screen`));
  seen.filter(s => s.scrollLeft !== 0).forEach(s => out.push(`.work scrolled to ${s.scrollLeft} while ${s.key} had focus`));
  return out;
};
keyboard:   { viewports: ['1440x900', '390x844'], run: keyboardRun },
keyboardrm: { viewports: ['1440x900', '390x844'], reducedMotion: true, run: keyboardRun },
```

The other checks:
- **`focusrings`** (`1440x900`, `390x844`). Tab through `main`, then, on phones, open the menu and tab through it including Close. For every focused element:
  - outline style is not `none`;
  - outline width is at least 2 px;
  - `contrastRatio(outlineColor, bgColorAt(a point 3 px outside the element's edge))` is at least 3.
- **`menurotate`** (`844x390`). Open the menu, then `page.setViewportSize({ width: 1024, height: 768 })` and wait 500 ms. Then:
  - `.menu` is hidden;
  - `html` has no `menu-open` or `lenis-stopped` class;
  - `#main` is not inert.
- **`targets`** (`390x844`, `375x667`):
  - every `a, button, summary` in `.header`, `.menu` (opened) and `.footer` has a hit box at least 44×44, measured as its rect plus any `::after` hit area;
  - the `.menu__foot` quote link is at least 56 px tall;
  - `.footer a[href="#top"]` exists;
  - its arrow's computed transform is `matrix(0, -1, 1, 0, 0, 0)`.

- [ ] **Step 2: Run them and watch them fail.** Run `--only keyboard,keyboardrm,focusrings,menurotate,targets`. Expected:
  - the CTA links are focused 0 times;
  - ".work scrolled to 2924";
  - the menu outline is at 1.0:1;
  - the menu is still open after rotation;
  - "18 px tall".
- [ ] **Step 3: Reveals.** Every reveal whose targets contain links or buttons tweens `opacity`, not `autoAlpha`. That covers `cta()`'s lede, actions and info, the work outro, and `calmReveals()` on `.service`; grep `autoAlpha` for any others.
- [ ] **Step 4: Work focus.** In pinned desktop work, `listen(bag, track, 'focusin', …)` does two things:
  - sets `.work.scrollLeft = 0`;
  - scrolls to `st.start + (el.offsetLeft + el.offsetWidth / 2 − innerWidth / 2) / dist() × (st.end − st.start)`, clamped to the pin, with `immediate: true`.
- [ ] **Step 5: Focus colours.**
  - `.menu :focus-visible, .menu-open .header :focus-visible, [data-theme="brass"] :focus-visible { outline-color: var(--ink) }`.
  - `.menu__list a:focus-visible { outline-offset: -4px }`.
  - `[data-theme="bone"] :focus-visible { outline-color: var(--brass-deep) }`.
- [ ] **Step 6: Menu and targets.**
  - `matchMedia('(min-width: 900px)')` closes an open menu when it starts matching.
  - The `.menu__foot` link becomes a 56 px `btn btn--ink`.
  - The footer links and the menu button get 44 px hit areas.
  - "Back to top" becomes `<a class="footer__top" href="#top">`, with its arrow rotated −90°.
- [ ] **Step 7: Run and watch it pass.** Run `--only keyboard,keyboardrm,focusrings,menurotate,targets,anchors,console`. Expected: all ok.
- [ ] **Step 8: Rebuild, run dist `--only keyboard,targets`, and commit.**

### Task 5: Without JS, and for screen readers (A6, A7; A14, no-JS images and reduced-motion extras)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - header CSS 172–174;
  - a space before each `<br>` in the SplitText headings (885, 1192, 1327, 1460);
  - `wordScrub()` (1689): SplitText `aria: 'none'`;
  - SVG 901: `aria-labelledby="asm-t" aria-describedby="asm-d"`;
  - the reviews heading;
  - the reduced-motion block (~678);
  - `data-primary` on the use of each repeated file that matters most without JS: every `.work-card` photo first, then the process figures;
  - CSS `html:not(.js) img[data-dup]{display:none}`, so placeholders the copy script never filled leave the layout instead of showing as empty frames.
- Modify `ez-cabinet/build.py`:
  - the carrier is the first `<img>` with `data-primary` for that file, or else the first use;
  - `COPY_SCRIPT` removes `data-dup` after copying.
- Test:
  - `ez-cabinet/tests/test_build.py`;
  - `ez-cabinet/tests/check.js`: `fallbackFailures` also judges `.header a`; runner option `noJs` (`javaScriptEnabled: false`); checks `nojs` and `a11ynames`; `reduced` gets one more assertion.

**Interfaces:**
- Produces: `inline_images()` honours `data-primary`, and `COPY_SCRIPT` contains `removeAttribute('data-dup')`. `build.py` strips `data-primary` from the output.

- [ ] **Step 1: Write the failing unit tests**

```python
def test_primary_use_carries_data(self):
    out = self.run_inline('<img src="img/a.webp"><img data-primary src="img/a.webp">')
    first, second = build.IMG_TAG.findall(out)
    self.assertIn('data-dup="a.webp"', first)
    self.assertIn('data:image/webp;base64,', second)
    self.assertNotIn('data-primary', out)

def test_copy_script_clears_the_marker(self):
    self.assertIn("removeAttribute('data-dup')", build.COPY_SCRIPT)
```

- [ ] **Step 2: Write the failing checks**
  - **`nojs`** (`1440x900`, `390x844`, `noJs: true`):
    - Scroll through in steps of one viewport. Every displayed `img` that overlaps the viewport, is visible, has opacity above 0, and isn't `.bp` or inside `[aria-hidden="true"]` must have `naturalWidth > 1`.
    - The hero photo and every `.work-card` photo (not `.bp`) are displayed, with `naturalWidth > 1`.
    - In dist, for every `data-dup` value, the `img[data-img]` that carries that file is displayed. This stops a fix that hides every use of a file.
    - `.footer a[href="#top"]` exists.
  - **`a11ynames`** (`1440x900`, `390x844`):
    - for every visible `h1, h2, h3`, the name from `ariaSnapshot()` equals its `innerText` with whitespace collapsed;
    - no `p[aria-label]`;
    - the drawing's `aria-labelledby` text is under 120 characters.
  - **`reduced` addition.** After hovering the first `.service`, scrolling down 600 px and then up 300 px, `.header`, `.service` and `.faq__item` have a computed transform of `none` or the identity.
- [ ] **Step 3: Run them and watch them fail.** Run the unit tests, then `--only nojs,a11ynames,reduced,nocdn`. Expected:
  - "heading named "What webuild"…";
  - "a <p> has aria-label";
  - dist `nojs`: images 1 px wide;
  - `nocdn`: the header at 1.0:1.
- [ ] **Step 4: Implement.**
  - The CSS: `html:not(.js) .header{position:absolute}`.
  - The markup and SplitText fixes listed under Files.
  - "Reviews" added to the reviews heading in a `.visually-hidden` span.
  - In reduced motion, stop `faqIn`, the header slide and the service hover shift.
  - The `build.py` carrier logic and `COPY_SCRIPT` change.
  - `data-primary` as listed under Files. `tt-570487230627758091.webp` is both a work card and the process step 4 figure, and only one use can carry it, so the work card wins and the step figure leaves the layout without JS.
  - Check that no page code reads `data-dup`.
- [ ] **Step 5: Run and watch it pass.** Run the unit tests, then src and dist `--only nojs,a11ynames,reduced,nocdn,images,console`. Expected: all ok.
- [ ] **Step 6: Commit** `build.py`, `test_build.py`, `check.js`, src and dist.

### Task 6: Layout stability, font loading and the first view (A8, A9, A13)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - CSS 430;
  - new fallback `@font-face` rules;
  - the head font link (line 15) and its loader script;
  - a hero `@media (max-height: 700px)` rule.
- Test: `ez-cabinet/tests/check.js`: runner option `slowFontsCss` (delays `fonts.googleapis.com` requests); checks `cls`, `slowfonts`, `herofold`.

- [ ] **Step 1: Write the failing checks**
  - **`cls`** (`1440x900`, `1200x609`, `390x844`). An `initScript` sums `layout-shift` entry values without `hadRecentInput`, observed with `buffered: true`. After `scrollThrough`, the sum must be under 0.1.
  - **`slowfonts`** (`1440x900`, `slowFontsCss: 8000`, goto `waitUntil: 'commit'`). `performance.getEntriesByName('first-contentful-paint')[0].startTime` must be under 1000 ms.
  - **`herofold`** (`1200x609`, `375x667`, `1280x620`, `1440x900`, `390x844`). `.hero__foot`'s bottom must be at or above `innerHeight`.
- [ ] **Step 2: Run them and watch them fail.** Run `--only cls,slowfonts,herofold`. Expected:
  - CLS about 3.98 at `1440x900`;
  - FCP about 8200 ms;
  - "hero foot at 673 > 667".
- [ ] **Step 3: Work CLS.** Inside `@media (min-width: 900px)`: `.motion-ok .work{overflow:visible;clip-path:inset(0)}`.
- [ ] **Step 4: Font CLS.**
  - Add metric-matched fallbacks: `"Manrope Fallback"` from `local("Arial")`, and `"Big Shoulders Fallback"` from `local("Arial Narrow"), local("Arial")`. Each sets `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override`.
  - Append them to `--f-body` and `--f-display`.
  - Measure the values against the real fonts: read the woff2 files from fonts.gstatic.com with fontTools if it is installed, otherwise match text widths in Chromium. Note the method in a CSS comment.
- [ ] **Step 5: Non-blocking fonts.**
  - The link becomes `<link id="ez-fonts" rel="stylesheet" href="…" media="print">`.
  - Add a `<noscript>` copy of it.
  - Right after the link, an inline script: `var l=document.getElementById('ez-fonts'); if(l.sheet) l.media='all'; else l.addEventListener('load',function(){l.media='all'});`.
  - Keep the `fonts.ready` race.
- [ ] **Step 6: First view.** `@media (max-height: 700px){ .hero__title{font-size:23svh} .hero{padding-top:4.5rem} }`, tuned until `herofold` passes everywhere.
- [ ] **Step 7: Run and watch it pass.** Run `--only cls,slowfonts,herofold,images,blueprint,blueprinthero,labels,console`. Expected: all ok.
- [ ] **Step 8: Rebuild, run dist `--only cls,herofold`, and commit.**

### Task 7: Motion fixes: phone carousel edge, cursor disc, CTA wipe, grain on touch (A10, A11, A12; A14, grain)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - CSS 431/433, 147 and 103–111;
  - `cursor()` (2183–2228);
  - `cta()` (2051–2066);
  - the `data-cursor` attributes on `.btn` and `.service__link`.
- Test: `ez-cabinet/tests/check.js`: checks `carousel`, `cursorlabel`, `ctawipe`, `grain`.

- [ ] **Step 1: Write the failing checks**
  - **`carousel`** (`390x844`, `375x667`, `844x390`). Scroll so `.work` sits at the top. Then:
    - the first `.work-card`'s left edge is between `--margin` and `--margin + 2` px;
    - at `844x390`, at least one `.work-card img` overlaps the viewport by 50% or more.
  - **`cursorlabel`** (`1440x900`):
    - no `[data-cursor]` on any `.btn` or `.service__link`;
    - hovering the first visible `.btn` leaves the cursor label empty or hidden, with the ring's `gsap.getProperty(ring, 'scale')` at 0.6 or less;
    - hovering a `.work-card` shows a non-empty label.
  - **`ctawipe`** (`1440x900`, `390x844`):
    - with `#contact`'s top at 100%, 80%, 60% and 35% of `innerHeight`, `.cta__panel`'s clip-path bottom inset strictly decreases, from 100% to 0%;
    - at 90%, the visible brass height is at least `0.05 × innerHeight`.
  - **`grain`**: `.grain` is `display: none` at `390x844`, and displayed at `1440x900`.
- [ ] **Step 2: Run them and watch them fail.** Run `--only carousel,cursorlabel,ctawipe,grain`. Expected:
  - "first card at 0px";
  - "data-cursor=Book on .btn";
  - a circle clip instead of an inset;
  - grain displayed on the phone.
- [ ] **Step 3: Implement.**
  - `.work__track{scroll-padding-inline:var(--margin)}`.
  - Remove `data-cursor` from `.btn` and `.service__link`.
  - `cursor()` shrinks the ring to 0.6 over `.btn, .service__link`; labels stay for the work track only.
  - `cta()`: `gsap.fromTo('.cta__panel', { clipPath: 'inset(0% 0% 100% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', ease: E.out, scrollTrigger: { trigger: '.cta', start: 'top 100%', end: 'top 35%', scrub: 1 } })`.
  - `@media (pointer: coarse){ .grain{display:none} }`.
- [ ] **Step 4: Run and watch it pass.** Run `--only carousel,cursorlabel,ctawipe,grain,keyboard,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 8: Build guards, resilience and search tags (A14, build and console; A15; "dist is a fresh build")

**Files:**
- Modify `ez-cabinet/build.py`: reject a relative CSS `url(…)` and an unquoted `src=`.
- Create: `ez-cabinet/tests/test_dist.py`.
- Modify `ez-cabinet/src/index.html`:
  - `<title>` (6) and the meta description (7), per spec C8;
  - JSON-LD (24–36);
  - OG and Twitter meta tags;
  - CDN tags 1561–1565: `integrity` and `crossorigin="anonymous"`.
- Test:
  - `ez-cabinet/tests/test_build.py`;
  - `ez-cabinet/tests/check.js`: `ctx.consoleWarnings`; `console` fails on warnings; new check `jsonld`.

- [ ] **Step 1: Write the failing unit tests**

```python
def test_rejects_relative_css_url(self):
    with self.assertRaises(build.BuildError): self.run_inline('<div style="background:url(img/a.webp)"></div>')
def test_rejects_unquoted_src(self):
    with self.assertRaises(build.BuildError): self.run_inline('<img src=img/a.webp alt="">')
# test_dist.py
def test_dist_matches_a_fresh_build(self):   # build(SRC, tmp) is byte-identical to ez-cabinet/index.html
def test_copy_script_is_the_first_body_script(self):   # in the committed dist, the first '<script' after '<body' is the copy script
```

- [ ] **Step 2: Write the failing check `jsonld`** (`1440x900`). It parses `script[type="application/ld+json"]` and asserts:
  - there is no `aggregateRating`;
  - `telephone === '+1-707-849-7077'`;
  - `openingHoursSpecification` covers Monday to Sunday, 08:00–22:00;
  - `areaServed` includes `{ "@type": "AdministrativeArea", "name": "Franklin County, Ohio" }`;
  - `priceRange === '$$'`;
  - `paymentAccepted === 'Cash, Credit Card, Check, PayPal, Venmo, Zelle'`;
  - `hasOfferCatalog.itemListElement.length >= 4`;
  - `og:title`, `og:description`, `og:type` and `twitter:card` are present;
  - `document.title === 'Cabinet Installation & Furniture Assembly in Reynoldsburg & Columbus, OH | EZ Cabinet'`;
  - the meta description contains "Franklin County";
  - every `script[src*="cdn.jsdelivr.net"]` has an `integrity` starting `sha384-` and `crossorigin="anonymous"`.

  The `console` check returns `consoleErrors` plus `consoleWarnings`, apart from a `WARN_OK` allowlist that starts empty; every entry needs a comment.
- [ ] **Step 3: Run them and watch them fail.** Expected: the unit tests fail on the missing errors; `jsonld` reports `aggregateRating`, the missing telephone and the missing SRI.
- [ ] **Step 4: Implement.**
  - The `build.py` guards.
  - The JSON-LD values, verbatim from spec A15, including a City entry for each `TOWNS` name.
  - The OG and Twitter tags.
  - The title and description.
  - The SRI on the CDN scripts, using the five hashes in spec A15. Re-verify each with `curl -s URL | openssl dgst -sha384 -binary | openssl base64 -A`.
- [ ] **Step 5: Run and watch it pass.** Run the unit tests, then src and dist `--only jsonld,console,hosts,nocdn`. Expected: all ok.
- [ ] **Step 6: Commit.**

### Phase A checkpoint
- [ ] Run the unit tests, then the src and dist full suites in the background. Record the counts in Progress, fix any regression in the owning task's code, and push.

## Phase B: the owner's three upgrades

### Task 9: Shrink the two tall photos (B1)

**Files:**
- Modify `ez-cabinet/tools/images.py` (l.44–64): `TT_MAX_HEIGHT = 1500`; `PHOTOS: dict[str, tuple[str, int, int | None]]`; `encode(src, out, max_width, quality=62, max_height=None)`; `fetch_all` unpacks the height.
- Modify: `src/img/tt-594572736190496772.webp`, `src/img/tt-594572738206908417.webp`, and both `<img>` sizes in src (→ `width="700" height="1500"`).
- Create: `ez-cabinet/tests/test_images.py`.

- [ ] **Step 1: Write the failing tests**

```python
def test_encode_fits_both_limits(self):        # a 956x2048 image, max_width=1200, max_height=1500 → exactly (700, 1500)
def test_only_the_tall_photos_are_capped(self):
    capped = {n for n, (_, _, mh) in images.PHOTOS.items() if mh}
    self.assertEqual(capped, {'tt-594572736190496772.webp', 'tt-594572738206908417.webp'})
    self.assertEqual({mh for _, _, mh in images.PHOTOS.values() if mh}, {1500})
```

- [ ] **Step 2: Run them and watch them fail** (wrong tuple shape; no `max_height`).
- [ ] **Step 3: Implement.** Scale by `min(1, max_width / w, max_height / h if max_height else 1)`.
- [ ] **Step 4: Re-encode.**
  - Run `python3 ez-cabinet/tools/images.py` if the Thumbtack CDN answers.
  - Otherwise, re-encode the two local files with `encode(...)`, and say which way you did it in the commit message.
- [ ] **Step 5: Rebuild and check.**
  - Rebuild and add a Budget ledger row. The target is about 1,665,774; re-measure.
  - Run src and dist `--only images,blueprint,size`. Expected: ok.
- [ ] **Step 6: Commit** the tool, the two images, src, dist, the tests and the plan's ledger.

### Task 10: Process steps clear the progress row (B2)

**Files:**
- Modify `ez-cabinet/src/index.html`: `processPin()` (~1919), the incoming step rise `yPercent: 35` → `12`.
- Test: `ez-cabinet/tests/check.js`: new check `processsweep`.

- [ ] **Step 1: Write the failing check**

```js
processsweep: { viewports: ['1440x900', '1200x609', '390x844', '375x667'], run: async ({ page }) => {
  await scrollPin(page, '.process', 0.01);
  return page.evaluate(() => {
    const tl = ScrollTrigger.getAll().find(t => t.pin && t.trigger.classList.contains('process')).animation, out = new Set();
    const bar = document.querySelector('.process__progress').getBoundingClientRect().top;
    const keep = ['.process__count', '.process__head'].map(s => document.querySelector(s)).filter(Boolean);
    for (let i = 0; i <= 400; i++) {
      tl.progress(i / 400);
      document.querySelectorAll('.step').forEach(step => {
        if (parseFloat(getComputedStyle(step).opacity) <= 0.05) return;
        step.querySelectorAll('.step__title, .step__body').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.bottom > bar + 2) out.add(`${el.className} reaches ${Math.round(r.bottom - bar)}px past the progress row`);
          keep.forEach(k => { const q = k.getBoundingClientRect();
            if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top) out.add(`${el.className} overlaps ${k.className}`); });
        });
      });
    }
    return [...out].slice(0, 10);
  });
} },
```

- [ ] **Step 2: Run it and watch it fail.** Expected: "reaches 30px past the progress row" on desktop.
- [ ] **Step 3: Implement.** Change 35 to 12 in both the `gsap.set` and the rise.
- [ ] **Step 4: Run and watch it pass.** Run `--only processsweep,process,reload`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 11: The moving loader, with a hard 10-second cap (B3)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - CSS: `@keyframes tape{to{transform:scaleX(.6)}}`; `.js .loader__fill{animation:tape 8s var(--ease-out) both}`; under reduced motion, `animation-timing-function:steps(8,end)`;
  - a head script right after the `window.ezFallback` script;
  - the loader code (2337–2398).
- Test: `ez-cabinet/tests/check.js`:
  - runner options `slowFonts` (delays `fonts.gstatic.com`) and `slowHero` (delays the hero image, src only);
  - an initScript helper that records `window.__loaderGone` with a MutationObserver;
  - `slowcdn` extended;
  - new checks `slowcdnrm`, `slowassets53`, `slowassets57`, `loaderfast`.

**Interfaces:**
- Consumes: `build() → Promise` (Task 3).
- Produces, in `<head>`:
  - `window.EZ_DEADLINE = 10000`;
  - `window.ezCount`: the counter value, 0–100, while the tape runs, and `false` after the hand-off.
  - The head failsafe becomes `setTimeout(…, Math.max(0, EZ_DEADLINE - performance.now()))`.

- [ ] **Step 1: Write the failing checks**
  - **`slowcdn` (extend).** Sample the digits, the fill's computed scaleX, the loader state and `!!window.gsap` every 100 ms up to 11 s. Assert:
    - the digits are at least 020 by 1.5 s;
    - they never decrease;
    - they are at most 060 while `gsap` is missing;
    - the loader is hidden by 10.1 s.
  - **`slowcdnrm`** (`reducedMotion`, `slowCdn: 20000`): at most 8 distinct counter values before the scripts arrive.
  - **`slowassets53` and `slowassets57`** (`1440x900`, `390x844`; `slowCdn` 5300 or 5700, `slowFonts: 20000`, `slowHero: 20000`). Assert:
    - `__loaderGone <= 10250`;
    - at least one pin exists;
    - the h1 is visible;
    - no console errors.
  - **`loaderfast`** (`1440x900`, `390x844`): `__loaderGone <= 4600`.
- [ ] **Step 2: Run them and watch them fail.** Expected:
  - "000 at 1.5 s";
  - the loader is gone at about 12.8–13.2 s.
- [ ] **Step 3: Tape and head counter.**
  - Each rAF, the head script reads the fill's computed scaleX, writes the three digits and stores `window.ezCount`.
  - It stops when `ezCount === false`, when `js` is removed, or when the fill is disconnected.
- [ ] **Step 4: Hand-off.** All in one task:
  - `fromTape = late ? 0 : ezCount`, then `ezCount = false`;
  - `fill.style.animation = 'none'` and `gsap.set(fill, { scaleX: fromTape / 100 })`;
  - the counter starts at `fromTape`;
  - the first run goes to 86 over `Math.max(.5, 1.6 * (86 - fromTape) / 86)`;
  - the counter never goes backwards.
- [ ] **Step 5: The cap.**
  - `DEADLINE = EZ_DEADLINE`, `EXIT = reduce ? 900 : 2500`, `BUILD = 500`.
  - `budget = Math.max(0, DEADLINE - EXIT - BUILD - performance.now())`.
  - The race becomes `wait(Math.min(5000, budget))`, with the minimum wait `Math.min(reduce ? 300 : 1500, budget)`.
  - The failsafe becomes `setTimeout(finish, Math.max(0, DEADLINE - performance.now()))`.
  - If less than `EXIT` remains, time-scale the exit timeline to fit.
- [ ] **Step 6: Measure and record (spec B3, item 5).**
  - On simulated slow 4G (CDP `Network.emulateNetworkConditions`: 1.6 Mbps down, 150 ms RTT), measure the time to readable content with the `late` threshold at 6000 and at 3000 ms, and the head failsafe at 10 s and at 3 s.
  - Keep whichever gets content readable soonest without breaking the intro on a normal connection.
  - Record it as the next ruling, with the numbers.
- [ ] **Step 7: Run and watch it pass.** Run `--only slowcdn,slowcdnrm,slowassets53,slowassets57,loaderfast,nocdn,reload,console`. Expected: all ok.
- [ ] **Step 8: Rebuild, run dist `--only loaderfast,slowcdn`, and run `test_dist.py`, which still requires the copy script to be the first body script. Commit.**

### Task 12: Readable drawing labels at every size (B4)

**Files:**
- Modify `ez-cabinet/tools/assembly_drawing.py`:
  - `RING_EM = 0.82`, used for the ring `<circle r>` (~l.461) and the leader ends in `callout_geom` (l.412);
  - `js_data()` emits `const ASSEMBLY_RING = 0.82;`;
  - `CALLOUT_X["top"]` (l.209) changes from `(−40, −40)` to `(−40, −60)`;
  - then regenerate with `python3 ez-cabinet/tools/assembly_drawing.py`.
- Modify `ez-cabinet/src/index.html`:
  - `place()` multiplies the leader ends by `ASSEMBLY_RING`;
  - a ResizeObserver on `.assembly__svg` sets `--tag` to `Math.max(16, (innerWidth >= 900 ? 11.5 : 8.5) / svg.getScreenCTM().a)`;
  - CSS: `.assembly__svg[style*="--tag"] :is(.callout,.dim){font-size:var(--tag)}`. Keep 398/575/669 as the no-JS fallback.
- Test:
  - `ez-cabinet/tests/test_assembly_drawing.py`;
  - `ez-cabinet/tests/check.js`: `assembly` runs `assemblyLabels(page, tag, 11)` at all five desktop viewports, pinned at p=0.02 and in the reduced-motion static layout; new helper `assemblyCollisions(page, tag)` and check `asmcollide`.

**Interfaces:**
- Produces: `ASSEMBLY_RING` (0.82, in em) in the `assembly-data` block.

- [ ] **Step 1: Write the failing tests**
  - Unit `test_ring_is_082em`: `render()` contains `r="0.82em"` for callout rings, and `js_data()` contains `ASSEMBLY_RING = 0.82`.
  - Unit `test_top_callout_offset`: `CALLOUT_X['top'][1] == (-40, -60)`.
  - Check **`asmcollide`** (the five desktop viewports and `390x844`) runs at p=0.18 and at the start time of each flight (`__asmTl().getTweensOf(<first part of the flight>)[0].startTime()`). Assert:
    - ring gaps of at least 2 px;
    - no leader within r of another ring's centre;
    - no ring touching a dimension label;
    - every ring inside `.assembly__frame`;
    - no visible model line within 0.62·r of a tag centre. At `390x844` at most one letter may be crossed; the prototype measured one (E), down from five.
- [ ] **Step 2: Run them and watch them fail.** Expected: tags at 8.3 px at `1024x768`, and callout C crossed by the top panel's edge.
- [ ] **Step 3: Implement.** Make the generator and page changes listed under Files, then regenerate.
- [ ] **Step 4: Run and watch it pass.** Run the unit tests, then `--only assembly,asmcollide,labels,drawing,console`. Expected: all ok. Record which letter, if any, is still crossed on phones.
- [ ] **Step 5: Rebuild and commit** the generator, the tests, src, dist and check.js.

### Task 13: The 3D model data (B5, part 1)

**Files:**
- Modify `ez-cabinet/tools/assembly_drawing.py`:
  - `box()` (l.55) and `cylinder()` (l.72) append their parameters to a module-level `PRIMS` list;
  - arch and circle lines carry parametric specs;
  - new `model_data() → dict`;
  - `main()` rewrites the text between `// assembly-model:start` and `// assembly-model:end`.
- Modify `ez-cabinet/src/index.html`: add the marker pair and the generated block next to the `assembly-data` block.
- Test: `ez-cabinet/tests/test_assembly_drawing.py`.

**Interfaces:**
- Produces, consumed by Task 14:
  - **`const ASSEMBLY_MODEL`** = `{ prims, lines, explode, flights, anchors, dims, pen }`. All values are in generator inches, before the z flip.
    - `prims`: `{ part, kind: 'box', min: [x,y,z], max: [x,y,z] }` or `{ part, kind: 'cyl', axis: 'x'|'y'|'z', centre: [x,y,z], r, a0, a1 }`.
    - `lines`: `{ part, cls, kind: 'poly', pts: [[x,y,z], …] }`, or `{ part, cls, kind: 'arch', … }` / `{ part, cls, kind: 'circle', … }` with the generator's own parameters.
    - `explode`: `INCH_EXPLODE`.
    - `flights`: `FLIGHTS`.
    - `anchors`: `{ part: [x,y,z] }`, the callout anchors.
    - `dims`: `[{ p0, p1, label }]`.
    - `pen`: the `pen_tour` part order.
  - **`const ASSEMBLY_PROJ`** = `{ theta: 36, k: 0.62, s: 9.6, centre: [600, 452], matrix: [16 numbers, column-major] }`. `matrix` maps generator inches, with z→−z applied, to SVG user units; this is the parity projection.

- [ ] **Step 1: Write the failing tests**
  - `test_model_bboxes_match_svg`: for every part, the bounding box of its prims projected through `ASSEMBLY_PROJ.matrix` equals the bounding box of that part's SVG paths within 0.15 units.
  - `test_model_block_is_current`: the block between the markers in src equals the generator's output.
- [ ] **Step 2: Run them and watch them fail** (no `model_data`).
- [ ] **Step 3: Implement.**
  - Arches and holes are emitted as parameters, not points, to keep the block near 3 KB.
  - Map z→−z inside `matrix`, because the generator's axes are left-handed.
- [ ] **Step 4: Run and watch it pass.** Run the unit tests, then `--only assembly,console`. Expected: ok, and the page is unchanged.
- [ ] **Step 5: Rebuild, add a Budget ledger row, and commit.**

### Task 14: 3D renderer, gate and fallback (B5, part 2)

**Files:**
- Create: `ez-cabinet/src/js/gl.js`, a classic script that defines `window.ezAssemblyGL`.
- Modify `ez-cabinet/src/index.html`:
  - `<script src="js/gl.js"></script>` between the CDN tags and the page script;
  - CSS `.assembly__gl` (an absolutely placed canvas in `.assembly__frame`, `aria-hidden="true"`) and `.assembly--gl .part{opacity:0}`;
  - `want3D()`, the load path, and the swap in the page script.
- Modify `ez-cabinet/build.py`: `inline_scripts(html, base_dir)` replaces `<script src="js/NAME.js"></script>` with the file inline. It raises `BuildError` for any other local script `src`, a missing file, or `</script` inside a file.
- Test:
  - `ez-cabinet/tests/test_build.py`;
  - `ez-cabinet/tests/check.js`: runner option `frame`; checks `assembly3dfallback`, `assembly3dfallbackrm`, `assembly3dfallbackframe`, `assembly3dblocked`, `assembly3d`.

**Interfaces:**
- Consumes: `ASSEMBLY_MODEL` and `ASSEMBLY_PROJ` (Task 13); the assembly timeline and its labels (Task 1).
- Produces, consumed by Tasks 15, 24 and 27:
  - `window.ezAssemblyGL({ frame, model, proj }) → Promise<{ canvas, render(G), project([x,y,z]) → [x, y] (SVG user units), stats() → { calls, triangles } (from the last render), dispose() }>`. It rejects on an import or context failure.
  - `want3D() → { ok: boolean, reason: string }`.
  - `window.__ez3d = { state: 'off'|'loading'|'on'|'failed', reason: string, renders: number, gl }`.
  - `G = { draw, left: number[], solid, cam, dims, hinge }`. Every value is 0–1; `left[i]` is per flight, with 1 meaning exploded.

- [ ] **Step 1: Write the failing unit tests.** `test_inlines_local_script`; `test_rejects_other_local_script_src`; `test_rejects_script_end_tag_inside_file`.
- [ ] **Step 2: Write the failing checks**
  - **`assembly3dfallback`** (`1440x900`, `390x844`, default headless, where SwiftShader is rejected):
    - `__ez3d.state === 'off'`;
    - no `.assembly__gl`;
    - `.part` opacity is 1;
    - no console warning.
  - **`assembly3dfallbackrm`** (reduced motion) and **`assembly3dfallbackframe`** (`frame: { width: 1200, height: 609 }`): the same assertions.
  - **`assembly3dblocked`** (`initScript` sets `window.EZ_FORCE_3D = true`, and the three URLs are routed to abort):
    - `state === 'failed'`;
    - the SVG is visible;
    - one `console.warn` starting "3D off:";
    - no console error.
  - **`assembly3d`** (`1440x900`, `1024x768`, `initScript` force, DPR 1). Assert:
    - `.assembly__gl` exists, `.part` opacity is 0, and `#asm-t` and `#asm-d` remain;
    - at p=0.02, for every callout anchor, `__ez3d.gl.project(anchor)` lies within 1 unit of the SVG anchor;
    - `__ez3d.renders` doesn't change over 1 s idle, or with `#work` in view;
    - no console errors;
    - only allowed hosts are contacted.
- [ ] **Step 3: Run them and watch them fail** (no `__ez3d`).
- [ ] **Step 4: Gate.** `want3D()` passes only when all of these hold:
  - `matchMedia('(min-width:1024px) and (min-height:500px) and (hover:hover) and (pointer:fine)')`;
  - motion is allowed;
  - no `saveData`, and the effective type isn't `2g` or `slow-2g`;
  - `deviceMemory >= 4` where reported;
  - `hardwareConcurrency >= 4`;
  - a WebGL2 context with `failIfMajorPerformanceCaveat: true`;
  - the unmasked renderer doesn't match `/swiftshader|llvmpipe|software|basic render/i`.

  There is no iframe check (V10).

  Overrides:
  - `?3d=off`;
  - `?3d=force` and `window.EZ_FORCE_3D`: these skip every check except the WebGL2 context, and turn off Task 15's watchdog.

  A gate rejection is silent; only failures after a passed gate warn.
- [ ] **Step 5: Load and render.**
  - **Load.** After the intro's exit completes, `import()` `https://cdn.jsdelivr.net/npm/three@0.187.0/+esm` and the three line addons under `…/three@0.187.0/examples/jsm/lines/…js/+esm`.
  - **Scene.** Build it from `ASSEMBLY_MODEL` with the parity camera: `projectionMatrix` from `ASSEMBLY_PROJ.matrix`. Use depth testing, brass `LineMaterial` edges at 1.5 CSS px, a transparent canvas and DPR ≤ 1.5.
  - **Swap.** Swap the canvas in only while the pin is inactive.
  - **Render.** The timeline's `onUpdate` calls `gl?.render(G)`; render on demand only. Nothing is rebuilt or refreshed when 3D arrives.
  - **Labels.** `place()` positions the SVG callouts from `project(anchor)` while 3D is on.
  - **Failures.** An import failure, a context failure or `webglcontextlost` disposes the 3D, keeps the SVG, sets `state = 'failed'` and calls `console.warn('3D off: …')`.
- [ ] **Step 6: Run and watch it pass.** Run the unit tests, then `--only assembly3d,assembly3dfallback,assembly3dfallbackrm,assembly3dfallbackframe,assembly3dblocked,assembly,hosts,console`. Expected: all ok.
- [ ] **Step 7: Rebuild, run dist `--only assembly3d,assembly3dfallback,hosts,size`, add a Budget ledger row, and commit** `gl.js`, `build.py`, the tests, src and dist.

### Task 15: 3D choreography, black finish and watchdog (B5, part 3)

**Files:**
- Modify: `ez-cabinet/src/js/gl.js`.
- Modify `ez-cabinet/src/index.html`:
  - `assembly()`: tweens of `G` at the existing timeline positions;
  - the watchdog;
  - dispose on matchMedia teardown.
- Test: `ez-cabinet/tests/check.js`: `assembly3d` extended; new check `assembly3dresize`.

**Interfaces:**
- Produces: the timeline label `fade`, where the drawing (SVG or canvas) starts fading under the photo (8.2 today). Task 27 keeps it.

**Choreography and finish** (spec B5 and V10; follow these exactly):
- **PARTS, 0–1.85.** Start in the parity camera. Edges draw in `ASSEMBLY_MODEL.pen` order. From 1.0 the camera lifts into a three-quarter perspective.
  - The camera blend lerps the oblique and perspective clip matrices, after scaling the perspective matrix so w = 1 at the model's centre.
- **FRAME, 1.95–6.05.**
  - Each part solidifies as it lands: `solid = 1 − left`.
  - The hidden-line ghosts (depth `Greater`, 24% opacity) fade out.
  - The cam discs turn 180° as they lock.
  - The camera orbits from −30° to −18° yaw and dollies in 8%.
- **DOORS, 6.1 to `flightsEnd`.** The hinges arrive, then the doors fly home, swing open about 25° on their hinge lines and close. Then the pulls arrive.
- **DONE.** From `dims`, the 3D dimensions draw. The camera settles on the frontal pose that matches the photo. The photo wipe runs at 8.3, and the canvas fades to 0.12.
- **Finish.**
  - Black lacquer `MeshStandardMaterial`: colour `#141210`, roughness 0.35, metalness 0, per-part opacity.
  - Brass hardware at metalness 0.5.
  - A warm key light from the upper left and a faint rim light, so the top and left faces read on the ink background.
  - Brass edges stay at 0.6 opacity in the finished state.
  - No textures and no post-processing.
- **Budgets.**
  - At most 60 draw calls and at most 20k triangles.
  - Nothing renders outside the pin.
  - A watchdog on the first 30 frames: a median over 16 ms drops DPR to 1; over 22 ms disposes the 3D and falls back to the SVG. The watchdog is off when forced.

- [ ] **Step 1: Write the failing checks.** Both run forced, at DPR 1.
  - **`assembly3d` (extend):**
    - at p=0.15, 0.5 and 0.85, the `assembly` check's overlap and one-caption assertions hold;
    - at p=0.999, the photo's clip inset is 0, the canvas opacity is at most 0.2, and the counter reads 04/04;
    - inside `frame: { width: 1200, height: 609 }` with `path: '?3d=force'`, `state === 'on'`;
    - at timeline time `__asmTl().labels.fade − 0.05`, the finished model just before the canvas fades, in a screenshot of the canvas, the brightest pixel within 2 px of each projected corner of the assembled model's 2D hull is at least 3:1 against `#0D0C0A`;
    - after a render, `__ez3d.gl.stats()` gives `calls <= 60` and `triangles <= 20000`.
  - **`assembly3dresize`** (`1440x900`, forced):
    - with 3D on, `setViewportSize({ width: 800, height: 900 })`;
    - within 1 s, there is no canvas, `state` is `off`, `.part` opacity is 1, and there are no console errors;
    - back at 1440, there are no console errors.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement** the choreography, finish, budgets, watchdog and teardown above.
- [ ] **Step 4: Run and watch it pass.** Run `--only assembly3d,assembly3dresize,assembly3dfallback,assembly,asmcollide,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Phase B checkpoint
- [ ] Run the full suites as at the Phase A checkpoint. Record the counts and push.

## Phase C: turn visitors into booked jobs

### Task 16: The owner's facts: one config block, the FAQ and the copy (C1, C5, C8; V27)

**Files:**
- Create: `ez-cabinet/src/js/core.js`. For now it holds only the config, the `EZ_OVERRIDES` merge, `window.EZ`, and `module.exports` when `module` exists.
- Modify `ez-cabinet/src/index.html`:
  - `<script src="js/core.js"></script>` as the first body script, before the CDN tags;
  - every copy change in spec C8, including the FAQ aside's "Text it to (707) 849-7077" with a plain `sms:` link (C2);
  - the first-person lines of V27: the h1 and its `aria-label` become "I make it look EZ.", the services title "What I build", the marquee's `aria-label` "What I put together";
  - the C5 FAQ entries;
  - the price ranges under Services and in the pricing FAQ, written as static markup from `PRICES` with `PRICES.label`.
- Create: `ez-cabinet/tests/test_copy.py`.
- Test: `ez-cabinet/tests/check.js`: new check `faq`.

**Interfaces:**
- Produces, consumed by Tasks 17–25:
  - `window.EZ` with exactly the spec §2 values: `CONTACT, HOURS, PRICES, GUARANTEE, CREDENTIALS, TOWNS, FRANKLIN_ZIPS, THUMBTACK, PHOTOS, SITE, AS_OF`. `CREDENTIALS` is `{ insured: true, licensedDisconnects: true }`.
  - `window.EZ_OVERRIDES`, when set before `core.js` runs, is shallow-merged in. It is for tests only.
  - `core.js` touches `document` only inside a `typeof document !== 'undefined'` guard, so Node can `require` it. Tasks 18–25 keep to this.
  - `FRANKLIN_ZIPS` is every ZIP with any part in Franklin County, Ohio. Compile it from a public ZIP-to-county source (for example, the Census ZCTA-to-county relationship file) and cite it in a comment.

- [ ] **Step 1: Write the failing unit tests.** `test_copy.py` reads `src/index.html`, and gets the config as JSON from `node -e "process.stdout.write(JSON.stringify(require('./ez-cabinet/src/js/core.js')))"`.
  - Copy assertions run on `text`: the markup with tags removed, entities decoded, ’ normalised to ' and whitespace collapsed. Link assertions run on the raw markup.
  - **`test_markup_matches_config`** (C1: the fallback text can't drift from the config):
    - the raw markup contains `CONTACT.display`, `'tel:' + CONTACT.tel` and `'sms:' + CONTACT.sms`;
    - `text` contains `GUARANTEE`, `PRICES.label`, "as of " + `AS_OF`, and each range written as `$low–$high` from `PRICES`: $75–$150, $120–$250, $80–$150 and $35–$60.
  - **`test_removed_claims`:** each of these is absent from `text` (case-insensitive):
    - "minutes before the owners"
    - "Always on the truck"
    - "usually reply the same day"
    - "back to you the same day"
    - "crew of three based"
    - `fig__meta">Columbus, OH<`
    - `fig__meta">Reynoldsburg, OH<`
    - "Pickerington"
    - "Pataskala"
    - "Blacklick"
    - "greater Columbus"
    - "We make it look"
    - "What we build"
    - "What we put together"
    - and, in the raw markup, `Start a project<svg`: the work outro button changes, while the (08) section label keeps "Start a project".
  - **`test_new_copy`:** each of these is present in `text`:
    - "Every photo here is a real EZ job, the same ones on my Thumbtack profile."
    - "Real EZ job"
    - "I'm Elab."
    - "Bigger jobs, I bring my crew of three."
    - "Every day, 8 am–10 pm"
    - "Cash · Card · Check · PayPal · Venmo · Zelle"
    - "Top Pro on Thumbtack, as of December 2026"
    - "Price my job"
    - "Reynoldsburg, Ohio & all of Franklin County"
    - "Tap a service, send a couple of photos, and I'll text back a straight price."
    - "Tell me what you've got: boxes, blueprints, or a drawer that won't close. Send 2–3 photos and your ZIP for a free estimate."
    - "Franklin County, Ohio"
    - "Serving all of Franklin County"
    - "Text it to (707) 849-7077"
    - "I make it look EZ."
    - "What I build"
  - **`test_towns_match`:** every `TOWNS` name appears in the "Where do you work?" answer and as a JSON-LD City.
  - **`test_franklin_zips`:**
    - '43068', '43215', '43209' and '43054' are in;
    - '43015', '43130' and '45202' are out;
    - every entry is a 5-digit string;
    - there are at least 40 entries.
- [ ] **Step 2: Write the failing check `faq`** (`1440x900`, `390x844`):
  - each C5 question is a `summary`: pricing, how it works, guarantee, hours, area, payment, flat-pack cabinets, damaged parts, insured and disconnects;
  - each opens on click to a non-empty answer;
  - no question mentions cancellation, being home, lead time or hauling away.
- [ ] **Step 3: Run them and watch them fail.**
- [ ] **Step 4: Implement.**
  - The FAQ answers follow spec C5 word for word where it quotes. The insured and disconnects answer: "Yes, I’m insured. I’m also licensed for plumbing and electrical disconnects."
  - Typographic apostrophes in the markup.
- [ ] **Step 5: Run and watch it pass.** Run the unit tests, then src and dist `--only faq,a11ynames,contrast,keyboard,console,hosts`. Expected: all ok.
- [ ] **Step 6: Rebuild, add a Budget ledger row, and commit.**

### Task 17: Meet your installer, the guarantee, and paired reviews (C6, C7)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - an `.installer` block in `#about`: a drawn monogram tag and two lines from the owner's About and Process text; no `<img>` while `PHOTOS.headshot` is `null`;
  - the `GUARANTEE` line in `.hero__foot` and in `#contact`;
  - a credentials line: "Background-checked · Insured · Licensed for plumbing and electrical disconnects";
  - a `#landlords` block after Services;
  - the reviews: Judy's and Cynthia's longer excerpts and the job-detail lines from spec §2, plus "as of December 2026";
  - Lori R.'s `<blockquote>` in the "Fire-table sectional" figcaption. On desktop it is revealed after that card's blueprint wipe; on phones it sits under the card.
- Test: `ez-cabinet/tests/check.js`: new checks `trust` and `pairs`.

- [ ] **Step 1: Write the failing checks**
  - **`trust`** (`1440x900`, `390x844`) asserts each of the following:
    - `#about .installer` contains "Elab" and no `img`;
    - the guarantee text appears in `.hero__foot` and in `#contact`;
    - the credentials line contains all three credentials;
    - `#landlords` comes after `#services` and contains "invoice";
    - Judy's review contains "[He] finished in less than an hour.";
    - Cynthia's review contains "I'm a senior citizen";
    - every `.review` has a job-detail line;
    - "as of December 2026" sits beside Top Pro, 46 and 29.
  - **`pairs`** (`1440x900`, `390x844`) uses the fixture `[{ card: 'Fire-table sectional', reviewer: 'Lori R.' }]`.
    - That card holds a blockquote citing "Lori R." that includes "5 piece outdoor furniture set".
    - On desktop, its opacity is at most 0.05 before the card's wipe and at least 0.99 after it, inside the viewport.
    - On phones, its top is at or below the card image's bottom, and it is visible.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only trust,pairs,blueprint,keyboard,contrast,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 18: Direct contact and the sticky phone bar (C2; V4, V20, V24)

**Files:**
- Modify `ez-cabinet/src/js/core.js`:
  - `EZ.telHref()` and `EZ.smsHref(body = '', ua = navigator.userAgent)`;
  - the bar logic: IntersectionObservers on the hero's main button, `#contact` and the footer.
- Modify `ez-cabinet/src/index.html`:
  - a `.callbar` (two links: "Text photos" first, then "Call");
  - the header number link on desktop. Add it to the `anchors` check's overlap list (`overlaps(page, ['.brand', '.nav a', '.header__cta', …])`, check.js ~l.727), so the nav still clears it from 900 px up;
  - tel and sms links in `#contact` and the footer;
  - the process step 01 link (Task 16 already wrote the FAQ aside's);
  - CSS: a 52 px bar inset 12 px, shown with opacity plus translateY using `cubic-bezier(0.19,1,0.22,1)` over 0.6 s, or opacity only under reduced motion;
  - in the page script, `html.classList.toggle('pin-active', …)` from the assembly and process pins' `onToggle`;
  - CSS rules `.pin-active .callbar, .menu-open .callbar, .callbar--away { opacity:0; pointer-events:none }`.
- Test: `ez-cabinet/tests/check.js`: new checks `stickybar`, `stickybarrm`, `stickybarnocdn` and `contactlinks`.

**Interfaces:**
- Produces:
  - `EZ.telHref() → 'tel:+17078497077'`;
  - `EZ.smsHref(body, ua)`: on iOS (`/iPhone|iPad|iPod/`) `sms:+17078497077&body=<encoded>`, otherwise `sms:+17078497077?body=<encoded>`, and plain `sms:+17078497077` when there is no body.

- [ ] **Step 1: Write the failing checks**
  - **`stickybar`** (`390x844`, `375x667`). Visible means opacity ≥ 0.99, pointer-events auto, and inside the viewport.
    - Visible in `#about`, `#services`, `#work`, `#reviews` and `#faq`. Task 19 adds `#boxcount` to this list.
    - Hidden at `scrollPin('.assembly', 0.5)` and `scrollPin('.process', 0.5)`.
    - Hidden in `#contact` and the footer, and while the menu is open.
    - There is a scroll position where the last `.faq__item`'s bottom is at or above the bar's top while the bar is visible.
    - Its links' hrefs start with `sms:+17078497077` and `tel:+17078497077`.
  - **`stickybarrm`** (reduced motion): the same, without the pin assertions.
  - **`stickybarnocdn`** (`blockCdn`): visible in `#services`, with correct hrefs.
  - **`contactlinks`** (`1440x900`, `390x844`):
    - on desktop, the header shows a visible "(707) 849-7077" tel link;
    - `#contact` and the footer each have tel and sms links;
    - the FAQ aside and process step 01 each have an sms link;
    - there is no `mailto:` anywhere.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.** `core.js` must not reference `gsap`.
- [ ] **Step 4: Run and watch it pass.** Run `--only stickybar,stickybarrm,stickybarnocdn,contactlinks,anchors,keyboard,targets,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 19: Box Count: the builder and the price engine (C3, part 1; V17–V19)

**Files:**
- Modify `ez-cabinet/src/js/core.js`:
  - pure functions `price`, `formatPrice`, `message` and `inArea`;
  - the Box Count wiring: chips, steppers, fields, and an `<output aria-live="polite">` for the result.
- Modify `ez-cabinet/src/index.html`: `<section class="boxcount section" id="boxcount" data-theme="bone" aria-labelledby="boxcount-title">` between Services and Process.
  - It works without GSAP and has no `<img>`. Its label carries no section number.
  - Without JS it shows a short line with plain `tel:` and `sms:` links.
- Create: `ez-cabinet/tests/core.test.js` (`node:test`).
- Test: `ez-cabinet/tests/check.js`: new checks `boxcount`, `boxcountrm`, `boxcountnoprice`, `boxcountnocdn` and `boxcountnojs`; `stickybar` gets `#boxcount` in its list.

**Interfaces:**
- Produces, consumed by Tasks 20, 25 and 26:
  - **`EZ.price(lines) → { low, high, from, photos }`**
    - `lines` is `[{ kind: 'piece'|'wardrobe'|'cabinet'|'rta'|'photos', count: number | [min, max|null] }]`.
    - The minimum is applied to both ends, and only when at least one line is priced. With no priced line, `low` and `high` are 0.
    - A count of `[min, null]` gives `from: true, high: null`.
    - Any `photos` line gives `photos: true`.
  - **`EZ.formatPrice(r) → string`**
    - Possible outputs: "$225–$450", "from $1,680", "$225–$450 + items priced from photos", "Priced from photos" (photo lines only).
    - Returns `''` when `PRICES` is `null` or nothing is chosen.
  - **`EZ.message(state) → string`**
    - `state` is `{ service, items: [{ label, count }], store, model, anchor, cabinets: { band, type, rta, room, removeOld }, zip, when, name, reply, notes }`. Every field except `service` is optional.
    - Item labels are the stepper names in lower case ("dresser", "wardrobe/PAX frame"). `when` is composed as "<timing>[, <weekday|weekend> <morning|afternoon|evening>]", for example "this week, weekend morning".
    - The lines, in this order, each dropped when empty. Where a line joins two parts with " · ", a missing part takes its separator with it ("Reply by call").
      ```
      Hi Elab, quote request from your website.
      Job: <service>
      Items: <count> × <label>, …
      Cabinets: <band> boxes[, <type>], <flat-pack (RTA) | already assembled>[, <room>]
      Remove old cabinets: yes
      From: <store> · Model/link: <model>
      Anchor to wall: <yes | no | not sure>
      ZIP: <zip> · When: <when>
      Name: <name> · Reply by <text | call>
      Notes: <notes, newlines kept>
      I'll attach photos of the boxes/instructions here.
      ```
  - **`EZ.inArea(zip) → 'in' | 'out' | 'invalid'`**
    - It trims spaces and accepts ZIP+4.
    - Anything that isn't 5 digits is `'invalid'`.
  - The service chips carry `data-service`. Task 20 adds `EZ.openBox(service)`.

- [ ] **Step 1: Write the failing node tests** (fixtures from spec C3 and Review Focus 4)

```js
const test = require('node:test'), assert = require('node:assert'), EZ = require('../src/js/core.js');
const r = (low, high, from = false, photos = false) => ({ low, high, from, photos });
test('2 dressers + 1 bed', () => assert.deepEqual(EZ.price([{ kind: 'piece', count: 3 }]), r(225, 450)));
test('1 PAX frame', () => assert.deepEqual(EZ.price([{ kind: 'wardrobe', count: 1 }]), r(120, 250)));
test('1 bookcase', () => assert.deepEqual(EZ.price([{ kind: 'piece', count: 1 }]), r(75, 150)));
test('cabinets 6-10, flat-pack', () => assert.deepEqual(EZ.price([{ kind: 'cabinet', count: [6, 10] }, { kind: 'rta', count: [6, 10] }]), r(690, 2100)));
test('cabinets 21+, assembled', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'cabinet', count: [21, null] }])), 'from $1,680'));
test('RTA only, 1-5', () => assert.deepEqual(EZ.price([{ kind: 'rta', count: [1, 5] }]), r(75, 300)));
test('a line priced from photos', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'piece', count: 1 }, { kind: 'photos', count: 1 }])), '$75–$150 + items priced from photos'));
test('only photo lines', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'photos', count: 1 }])), 'Priced from photos'));
test('nothing chosen', () => { assert.deepEqual(EZ.price([]), r(0, 0)); assert.equal(EZ.formatPrice(EZ.price([])), ''); });
test('zip input', () => {
  for (const z of ['43068', ' 43209 ', '43054-1234']) assert.equal(EZ.inArea(z), 'in');
  assert.equal(EZ.inArea('43015'), 'out');
  for (const z of ['4306', 'abcde', '']) assert.equal(EZ.inArea(z), 'invalid');
});
test('message', () => assert.equal(EZ.message({ service: 'Furniture assembly', items: [{ label: 'wardrobe (IKEA PAX)', count: 1 }, { label: 'nightstand', count: 2 }],
  anchor: 'yes', zip: '43068', when: 'this week, weekend morning', name: 'Dana', reply: 'text' }),
  "Hi Elab, quote request from your website.\nJob: Furniture assembly\nItems: 1 × wardrobe (IKEA PAX), 2 × nightstand\nAnchor to wall: yes\nZIP: 43068 · When: this week, weekend morning\nName: Dana · Reply by text\nI'll attach photos of the boxes/instructions here."));
test('cabinet message', () => assert.equal(EZ.message({ service: 'Cabinet installation',
  cabinets: { band: '6–10', type: 'wall and base', rta: true, room: 'kitchen', removeOld: true }, zip: '43209', when: 'flexible', reply: 'call' }),
  "Hi Elab, quote request from your website.\nJob: Cabinet installation\nCabinets: 6–10 boxes, wall and base, flat-pack (RTA), kitchen\nRemove old cabinets: yes\nZIP: 43209 · When: flexible\nReply by call\nI'll attach photos of the boxes/instructions here."));
test('worked examples: item lines', () => {
  const line = st => EZ.message(st).split('\n')[2];
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'dresser', count: 2 }, { label: 'bed', count: 1 }] }), 'Items: 2 × dresser, 1 × bed');
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'wardrobe/PAX frame', count: 1 }] }), 'Items: 1 × wardrobe/PAX frame');
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'bookcase', count: 1 }] }), 'Items: 1 × bookcase');
  assert.equal(line({ service: 'Cabinet installation', cabinets: { band: '6–10', rta: true } }), 'Cabinets: 6–10 boxes, flat-pack (RTA)');
  assert.equal(line({ service: 'Cabinet installation', cabinets: { band: '21+', rta: false } }), 'Cabinets: 21+ boxes, already assembled');
  assert.equal(line({ service: 'Cabinet assembly (RTA)', cabinets: { band: '1–5', rta: true } }), 'Cabinets: 1–5 boxes, flat-pack (RTA)');
});
test('notes keep their lines', () => assert.match(EZ.message({ service: 'Repair', items: [{ label: 'drawer', count: 1 }], notes: 'Gate code: 4#2 & leave by the shed?\nThanks 🙂' }),
  /\nNotes: Gate code: 4#2 & leave by the shed\?\nThanks 🙂\nI'll attach photos/));
```

- [ ] **Step 2: Write the failing checks.** `boxcount` runs at `390x844`, `375x667` and `1440x900`.
  - **Keyboard only:** Tab to the chips, press Space on "Furniture assembly", press Enter on "+" for Dresser twice and Bed once, and type ZIP 43068. Then:
    - the `<output>` reads "$225–$450";
    - the result lists the parts as lettered lines, "A" for the dressers and "B" for the bed;
    - it shows `PRICES.label` and the line "Additional charges may apply for complex installations, same-day service, or long-distance travel outside Franklin County. Discounts may be available for multiple items or larger jobs." (the owner's pricing text, §2);
    - the message preview contains "2 × dresser" and "1 × bed";
    - changing the ZIP to 43015 shows "Outside Franklin County? Text me; a travel charge may apply."
  - **No outside requests:** nothing outside `ALLOWED_HOSTS` is requested while you use it.
  - **No overflow:** `scrollingElement.scrollWidth <= innerWidth`.
  - **`boxcountrm`:** the same under reduced motion.
  - **`boxcountnoprice`:** an `initScript` sets `window.EZ_OVERRIDES = { PRICES: null }`. After the same input, no text on the page matches `/\$\d/`.
  - **`boxcountnocdn`** (`blockCdn`): the same input still gives "$225–$450" and the message.
  - **`boxcountnojs`** (`noJs: true`, `390x844`): `#boxcount` shows visible `sms:` and `tel:` links.
  - **`stickybar`:** add `#boxcount` to the sections where the bar shows.
- [ ] **Step 3: Run them and watch them fail.**
- [ ] **Step 4: Implement.**
  - The fields follow spec C3.
  - Line kinds follow V18: Wardrobe/PAX → `wardrobe`; Dresser, Bed, Desk, Bookcase, Crib, Table, Chair and patio pieces → `piece`; playset, gazebo, repair, custom, "remove old cabinets" and Other → `photos`.
  - The cabinet band gives `cabinet`, plus `rta` when the boxes are flat-pack.
  - Steppers are `<button>`s at least 44 px.
- [ ] **Step 5: Run and watch it pass.** Run `node --test ez-cabinet/tests/core.test.js`, then `--only boxcount,boxcountrm,boxcountnoprice,boxcountnocdn,boxcountnojs,stickybar,keyboard,contrast,console,hosts`. Expected: all ok.
- [ ] **Step 6: Rebuild, add a Budget ledger row, and commit.**

### Task 20: Box Count: sending, fallbacks and the ways in (C3, part 2; C4; V24, V26)

**Files:**
- Modify `ez-cabinet/src/js/core.js`:
  - the buttons: "Text it to Elab" (`smsHref(message)`), "Call (707) 849-7077", "Copy message", and "Prefer Thumbtack? ↗" (per-service URL, falling back to `THUMBTACK.cabinets`);
  - the "Didn't open?" panel: if the page hasn't lost focus 1.2 s after a tap on Text or Call, show the number and the message in a read-only `textarea`;
  - the clipboard, falling back to `select()` plus a hint;
  - on desktop (`pointer: fine`): hide Text and show a QR code of the sms link.
    - The QR comes from `qrcode-generator@1.4.4`, lazy-loaded from cdn.jsdelivr.net with SRI.
    - It carries `data-href` set to the sms link.
    - If the library fails, show the number instead.
  - `EZ.openBox(service)`, which opens Box Count as a `<dialog>` sheet with that chip pressed.
- Modify `ez-cabinet/src/index.html`:
  - the service rows get `data-service` and open the sheet;
  - V26: the header, hero, CTA and work-outro quote buttons and the menu's quote link read "Price my job" and are links to `#boxcount`; with JS, all but the menu link open the sheet instead;
  - C4: one 64 px "Price my job" button in `#contact`, with "or text (707) 849-7077" and "Request on Thumbtack ↗" under it;
  - the "Didn't open?" panel also covers the sticky bar's Text and Call links (spec C2).
- Test: `ez-cabinet/tests/check.js`: new checks `boxsend`, `boxsendframe` and `cta`.

**Interfaces:**
- Consumes: Task 19's functions; `EZ.smsHref` (Task 18).
- Produces: `EZ.openBox(service?: string) → void`.

- [ ] **Step 1: Write the failing checks**
  - **`boxsend`** (`390x844`, `1440x900`). Build "2 dressers + 1 bed", with notes `Gate code: 4#2 & leave by the shed?\nThanks 🙂`. Then:
    - on phones, the Text href starts with `sms:+17078497077`, and `decodeURIComponent(href.split(/[?&]body=/)[1])` equals `EZ.message(state)` exactly;
    - clicking Text shows the "Didn't open?" panel within 1500 ms, containing "(707) 849-7077" and the whole message;
    - with clipboard permission granted, Copy puts the message on the clipboard;
    - without permission, Copy leaves the message selected and shows the hint;
    - on desktop, Text is hidden and the QR is visible, with `data-href` equal to the sms href;
    - with the QR library aborted, the number shows instead;
    - each `[data-service]` row opens the dialog with that chip at `aria-pressed="true"`;
    - there is no `mailto:`.
  - **`boxsendframe`**: in `frame: { width: 1200, height: 609 }`, clicking Box Count's Call shows the panel within 1500 ms; in `frame: { width: 390, height: 844 }`, so does tapping the sticky bar's Text.
  - **`cta`** (`1440x900`, `390x844`):
    - `#contact` has one primary "Price my job" button, at least 64 px tall, which opens the sheet;
    - there is an sms link reading "(707) 849-7077" and a "Request on Thumbtack ↗" text link;
    - the header and hero quote buttons open the sheet;
    - no `a` or `button` reads "Start a project", "Get a quote" or "Get a free quote" (the (08) section label keeps "Start a project").
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only boxsend,boxsendframe,cta,boxcount,stickybar,keyboard,focusrings,console,hosts`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Phase C checkpoint
- [ ] Run the full suites. Record the counts and push.

## Phase D: one of a kind, and better looking

### Task 21: Dead level and Ohio swallowtail tags (D1; V21)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - delete the `.badge` markup, its CSS (235–238, 597) and its rotation in `frameSystems()` (2121, 2146);
  - add a `.level` SVG (about 1 KB, `aria-hidden`) next to the logo;
  - the bubble's translateX follows the ticker's smoothed velocity and settles to 0 about 0.8 s after scrolling stops;
  - hovering the quote button centres it;
  - under reduced motion it stays static;
  - swallowtail `clip-path: polygon(0 0, 100% 0, 88% 50%, 100% 100%, 0 100%)` on `.fig__no`, the Box Count estimate tag, and a footer "Built in Ohio" tag.
- Test: `ez-cabinet/tests/check.js`: new checks `level` and `levelrm`.

- [ ] **Step 1: Write the failing checks**
  - **`level`** (`1440x900`, `390x844`):
    - there is no `.badge`;
    - after 1 s idle, `|translateX(.level__bubble)| < 0.5 px`;
    - within 100 ms of a wheel or scrollBy movement, it is above 1 px;
    - `.fig__no`'s computed clip-path contains `polygon`.
  - **`levelrm`** (reduced motion): the bubble's transform doesn't change while scrolling.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only level,levelrm,labels,contrast,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 22: Zero leftover screws (D2)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - a `.screws` tag (`aria-hidden`): in the header on phones, fixed bottom-left on desktop; hidden while the menu is open and on screens under 500 px tall;
  - the count:
    - starts at "LEFT OVER: 12";
    - flights 1–8 (the frame) each take one away as they land, so 12 becomes 4;
    - Services, Process, Work and Reviews each take one away as their top passes mid-screen, so 4 becomes 0;
    - `#contact` reads "0 left over";
    - a lone footer screw can be tapped into the bag, and the tag then reads "All accounted for";
  - under reduced motion the numbers change without animation.
- Test: `ez-cabinet/tests/check.js`: new check `screws`.

- [ ] **Step 1: Write the failing check `screws`** (`1440x900`, `1200x609`, `390x844`):
  - the tag reads "12" at the top, "4" after the assembly pin, and "0 left over" at `#contact`;
  - tapping the footer screw gives "All accounted for";
  - at `1200x609`, `overlaps()` finds no collision between `.screws` and any `.btn`, heading or paragraph.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only screws,stickybar,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 23: On the tools today (D3; V13)

**Files:**
- Modify `ez-cabinet/src/js/core.js`: `EZ.toolsLine(date = new Date()) → string`, `EZ.renderTools()`, and a one-minute timer.
- Modify `ez-cabinet/src/index.html`: a `.tools-line` in `.hero__foot`, replacing the "Scroll" cue, and in the CTA hours `dd`. The static text without JS is "Every day, 8 am–10 pm".
- Test:
  - `ez-cabinet/tests/core.test.js`;
  - `ez-cabinet/tests/check.js`: runner options `timezoneId` and `clockTime` (`page.clock.setFixedTime` before `goto`); new check `ontools`.

**Interfaces:**
- Produces: `EZ.toolsLine(date)`, always in `HOURS.tz`.
  - From 08:00 to 21:59: "<Weekday> <h:mm am|pm> in Reynoldsburg. I’m on the tools till 10 pm."
  - Otherwise: "<h:mm am|pm> in Reynoldsburg. Back on at 8 am."

- [ ] **Step 1: Write the failing node tests**

```js
const at = iso => EZ.toolsLine(new Date(iso)).replace(/’/g, "'");
test('Sunday 16:00 ET', () => assert.equal(at('2026-12-06T21:00:00Z'), "Sunday 4:00 pm in Reynoldsburg. I'm on the tools till 10 pm."));
test('23:30 ET', () => assert.equal(at('2026-12-07T04:30:00Z'), '11:30 pm in Reynoldsburg. Back on at 8 am.'));
test('07:59 ET', () => assert.equal(at('2026-12-07T12:59:00Z'), '7:59 am in Reynoldsburg. Back on at 8 am.'));
test('08:00 ET', () => assert.match(at('2026-12-07T13:00:00Z'), /^Monday 8:00 am in Reynoldsburg\. I'm on the tools/));
test('daylight saving', () => assert.match(at('2027-03-14T12:30:00Z'), /^Sunday 8:30 am in Reynoldsburg/));
```

- [ ] **Step 2: Write the failing check `ontools`** (`390x844`, `1440x900`; `timezoneId: 'America/Los_Angeles'`, `clockTime: '2026-12-06T21:00:00Z'`):
  - the hero line equals the Sunday 4:00 pm text;
  - "free today" appears nowhere.
- [ ] **Step 3: Run them and watch them fail.**
- [ ] **Step 4: Implement** with `Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', … })`.
- [ ] **Step 5: Run and watch it pass.** Run the node tests, then `--only ontools,herofold,console`. Expected: all ok.
- [ ] **Step 6: Rebuild and commit.**

### Task 24: Your turn (D4)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - a `.yourturn` block in normal flow after the assembly section: a "Your turn" button that explodes the drawing again;
  - chips A–L, each at least 44 px;
  - the build order is the flattened `ASSEMBLY_FLIGHTS`;
  - a wrong part stays put and shows a hint. H or I before J shows "Doors before hinges? That’s how they hang crooked." Any other wrong part shows "Not yet. That one goes on after the <name of the next part>.";
  - the end screen reads "12 parts, <n> s. Want me to do yours?", with a link that opens Box Count;
  - one state machine drives the SVG parts and, when 3D is on, `__ez3d.gl.render(G)` (Task 14);
  - under reduced motion, parts move instantly.
- Test: `ez-cabinet/tests/check.js`: new checks `yourturn` and `yourturnrm`.

- [ ] **Step 1: Write the failing checks**
  - **`yourturn`** (`1440x900`, `390x844`):
    - clicking H first shows the doors hint, and H's transform is unchanged;
    - the full correct order shows text matching `/^12 parts, \d+ s\. Want me to do yours\?$/`;
    - the end link opens the Box Count dialog.
  - **`yourturnrm`:** a correct chip moves its part to (0, 0) within one frame.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only yourturn,yourturnrm,assembly,assembly3d,keyboard,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 25: The Franklin County site plan (D5)

**Files:**
- Modify `ez-cabinet/src/index.html`: an inline SVG of 6 KB or less in the FAQ aside.
  - It shows the county outline as a dashed property line, the I-270 ring, and I-70 through Reynoldsburg.
  - The `TOWNS` names are lettered callouts that draw in.
  - It is labelled "Site plan · Franklin County · not to scale".
  - It has `role="img"`, and its `<desc>` lists the towns.
  - Under it, a "Your ZIP?" field.
  - No project counts per area: that is the reference site's signature.
- Modify `ez-cabinet/src/js/core.js`: `EZ.zipTown(zip) → string | null` maps each town's main ZIPs, compiled from the same cited source as `FRANKLIN_ZIPS`. A match gets `.is-match`. An in-county ZIP with no town match highlights nothing and shows "In my area." An out-of-area ZIP shows V6's message.
- Test:
  - `ez-cabinet/tests/test_copy.py`: `test_site_plan_size` (the SVG is at most 6,144 bytes);
  - `ez-cabinet/tests/check.js`: new check `siteplan`.

- [ ] **Step 1: Write the failing tests.**
  - `test_site_plan_size`.
  - `siteplan` (`1440x900`, `390x844`):
    - the SVG has `role="img"`, and its desc lists every `TOWNS` name;
    - ZIP 43209 marks Bexley's callout `.is-match`;
    - ZIP 43015 shows "Outside Franklin County? Text me; a travel charge may apply.";
    - under reduced motion, the callouts are drawn statically.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.**
- [ ] **Step 5: Rebuild and commit.**

### Task 26: The fridge sheet (D6)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - `@media print` rules: print only the Box Count result and the "what to have ready" list (from the FAQ answer at src 1482), on one page, in the drawing-set style;
  - "Print" and "Share" buttons in the result. Share uses `navigator.share({ text })` and is hidden when `navigator.share` is missing.
- Test: `ez-cabinet/tests/check.js`: new check `print`.

- [ ] **Step 1: Write the failing check `print`** (`1440x900`). Build "2 dressers + 1 bed", then `emulateMedia({ media: 'print' })`. Assert:
  - only the result and the ready list are displayed;
  - `page.pdf({ format: 'Letter' })` has exactly one `/Type /Page` object;
  - Share is hidden when `navigator.share` is undefined.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.**
- [ ] **Step 5: Rebuild and commit.**

### Task 27: The drawing becomes the photo (D7)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - in `assembly()`, over the 1.1 units before the 8.3 wipe (E.inOut), move the assembled drawing onto the photo's sideboard pose;
  - when 3D is on, the camera does the same;
  - the photo's `object-position` puts one sideboard under it;
  - the target box is a constant on the photo, `data-box="x0 y0 x1 y1"` as fractions of the image, measured once.
- Test: `ez-cabinet/tests/check.js`: new check `matchcut`.

- [ ] **Step 1: Write the failing check `matchcut`** (`1440x900`, `390x844`, and `1440x900` forced 3D). At timeline time 8.3, the union of the `.part` rects (or the projected 3D hull) and the `data-box` rect on `.assembly__shot img` have an intersection-over-union of at least 0.8.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only matchcut,assembly,assembly3d,drawing,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Task 28: One clean blueprint style (D8)

**Files:**
- Modify `ez-cabinet/tools/images.py`:
  - new traces `_kitchen_trace()` (the hero), `_hutches_trace()`, `_sideboard_trace()` and `_hammer_trace()`, in the style of `_dresser_trace()`: one 1.25 px stroke at output scale, closed contours, a few dimension ticks;
  - `make_all_blueprints` uses them.
- Modify: the four `.bp.webp` files, regenerated.
- Test: `ez-cabinet/tests/test_images.py`.

- [ ] **Step 1: Write the failing tests.** The four are the hero kitchen `un-1622372738946-62e02505feb3`, the hutches `tt-570487231547645957`, the sideboard `tt-570487230627758091` and the hammer `un-1586864387967-d02ef85d93e8`.
  - `test_four_blueprints_are_traced`: each of the four has a `trace` entry in `images.BLUEPRINT_PARAMS`, like the dresser, patio set and sectional.
  - `test_blueprint_sizes`: every `src/img/*.bp.webp` is at most 46,080 bytes, the spec's hard limit. Aim for 12 KB or less each, and report the four sizes.
- [ ] **Step 2: Run them and watch them fail.** Expected: `test_four_blueprints_are_traced` fails, because all four come from edge detection today.
- [ ] **Step 3: Implement and regenerate.**
- [ ] **Step 4: Run and watch it pass.** Run the unit tests, then src and dist `--only blueprinthero,blueprint,blueprintrm,images,size`. Expected: all ok.
- [ ] **Step 5: Rebuild, add a Budget ledger row, and commit.**

### Task 29: Photo grade and crops (D9, part 1)

**Files:**
- Modify `ez-cabinet/tools/images.py`:
  - `grade(img) → img`: a neutral-warm white balance, saturation −12%, and blacks lifted about 6% toward `#1C1611`;
  - per-photo crop boxes that remove the "KRA" shirt logo and the Milwaukee M18 badge (find the photos and measure the boxes);
  - re-encode every photo through `grade`.
- Modify `ez-cabinet/src/index.html`: the second sideboard use in one view gets a different `object-position` and scale. No new image file.
- Test: `ez-cabinet/tests/test_images.py`.

- [ ] **Step 1: Write the failing tests.**
  - `test_grade_desaturates`: a synthetic image's mean HSV saturation drops by 12%, ±2.
  - `test_grade_lifts_blacks`: pure black becomes about 6% of the way toward `#1C1611`.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement, re-encode and rebuild.**
- [ ] **Step 4: Run and watch it pass.** Run the unit tests, then src and dist `--only images,blueprint,size`. Expected: all ok. Look at three graded photos before and after, and say what you saw.
- [ ] **Step 5: Add a Budget ledger row and commit.**

### Task 30: Layout and type polish (D9, part 2; V23)

**Files:**
- Modify `ez-cabinet/src/index.html`:
  - **Mobile work layout:** the intro sits above the track; cards are 82vw with a 9vw peek; an "01 / 05" counter with a progress hairline; the same at `844x390`.
  - **One counter per pinned section:** drop `.assembly__no`, `.process__no` and the process photo captions.
  - **Process step names:** "Send / Price / Build / Walkthrough" everywhere.
  - **Menu numbers:** each menu link shows its section's number: Assembly 02, Services 03, Process 04, Work 05, Reviews 06, Contact 08.
  - **Assembly step text:** crossfades, with no gap between 5.75 and 6.15.
  - **Display type:**
    - XL stays as it is.
    - L is `clamp(4rem, 9vw, 9.5rem)` for the Services, Work and FAQ titles.
    - Pinned is 0.6 × L, and at least 56 px on desktop.
  - **Services hover preview:** +48 px in x, rotation within ±4°, no cursor label.
  - **Hero:** the aside and buttons are fully faded by hero progress 0.35 (E.in).
  - **Marquee:** keep it, without the velocity skew (V23).
- Test: `ez-cabinet/tests/check.js`: new checks `workmobile`, `typescale`, `heroheader`, `serviceshover`, `stepgap` and `menunumbers`.

- [ ] **Step 1: Write the failing checks**
  - **`workmobile`** (`390x844`, `375x667`, `844x390`):
    - when `.work`'s top reaches 0, a card image overlaps the viewport by 50% or more;
    - the counter reads "01 / 05", and "02 / 05" after snapping to card 2.
  - **`typescale`** (`1440x900`, `1200x609`):
    - the assembly and process titles are at least 56 px, and within 1 px of 0.6 × L, where L is the computed size of `.services__title`;
    - L is between 64 and 152 px.
  - **`heroheader`** (`1440x900`, `1200x609`): at scrollY from 0.4 to 0.8 × `innerHeight`, every hero button or aside element that intersects the header's rect has an opacity of at most 0.1.
  - **`serviceshover`** (`1440x900`): for each `.service__name`, the preview doesn't intersect the hovered name, and its rotation is at most 4°.
  - **`stepgap`** (`1440x900`): sampling timeline 5.6–6.3 every 0.02, some `.assembly__step` always has an opacity of at least 0.5.
  - **`menunumbers`** (`390x844`): each `.menu__list a`'s `small` equals the two digits in its target section's `.label`.
- [ ] **Step 2: Run them and watch them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and watch it pass.** Run `--only workmobile,typescale,heroheader,serviceshover,stepgap,menunumbers,carousel,keyboard,contrast,process,processsweep,assembly,console`. Expected: all ok.
- [ ] **Step 5: Rebuild and commit.**

### Phase D checkpoint
- [ ] Run the full suites. Record the counts and push.

## Phase E: finish

### Task 31: README, full verification and the viewer check (E)

**Files:**
- Modify `ez-cabinet/README.md`. It should cover:
  - the `EZ` config block and how to change a price, the phone number or the hours;
  - `?3d=off`, `?3d=force` and `window.EZ_FORCE_3D`;
  - `window.EZ_OVERRIDES` (tests only);
  - a "when you have a domain" checklist: `SITE.url` and `SITE.ogImage`, canonical, `og:url`, `og:image`, the apple-touch icon, and photo sharing from Box Count (`navigator.share` with files, spec C3);
  - how to run every test.
- Modify: this plan's Progress and Budget ledger tables.

- [ ] **Step 1: Write the README sections above.**
- [ ] **Step 2: Run everything.**
  - `python3 -m unittest discover -s ez-cabinet/tests -p 'test_*.py'` and `node --test ez-cabinet/tests/core.test.js`: all OK.
  - The src and dist full suites, in the background: FAIL 0.
  - Record the counts.
- [ ] **Step 3: Check the viewer.** Use the artifact-emulator skill to check how `ez-cabinet/index.html` looks at 1200×609. Look at the screenshots yourself, and confirm no console errors and every visible image loaded.
- [ ] **Step 4: Confirm the ledger.** Every ruling made during the build is a row in spec §2.
- [ ] **Step 5: Commit and push.** Then the final whole-branch review, fix wave and scoped re-review follow (superpowers:subagent-driven-development), and then superpowers:finishing-a-development-branch.
- [ ] **Step 6: Write the final message**, as spec §4 asks:
  - what changed;
  - what the owner still needs to supply: photos, an email address, a domain, job durations, a reply time, and whether the hero's "usually in a single visit" (v2 copy, never confirmed) is true;
  - the iPhone checklist: the loader, the assembly drawing, the sticky bar, Box Count's Text button, focus rings, and 3D in the desktop Claude app;
  - every ruling and its cost if wrong;
  - the remaining risks.
