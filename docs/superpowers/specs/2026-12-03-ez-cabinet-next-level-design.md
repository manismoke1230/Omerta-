# EZ Cabinet site — v2 "Drawing Set" design

Date: 2026-12-03 · Status: design calls made by Claude (the user asked for the work to go ahead without further questions; every call below is open to the user's correction)

## Intent

v1 (`ez-cabinet/index.html`, commit 9332b05) is a bold, cinematic single-file site for EZ Cabinet Assembly & Installation (Reynoldsburg, OH; owner and lead installer Elab). The user opened it on their phone in the Claude app and reported two bugs:

1. **No photos loaded.** Confirmed root cause: the app's viewer enforces `img-src 'self' data: blob:` and `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`. Every Unsplash and Thumbtack image is blocked (23 of 23), and so is the Fontshare stylesheet (Satoshi). Scripts from `cdn.jsdelivr.net` and Google Fonts are allowed. `data:` and `blob:` image URLs load.
2. **The process captions overlap on mobile.** Confirmed root cause: the four `.process__shot` figures are stacked absolutely and have no background. At step 04 all are revealed. With the images blocked they are transparent, so all four `figcaption`s show at once. Also, the outgoing image's `yPercent:-10` moves a broken-image border into view. Separately, at 1200×800 desktop the giant "01" counter collides with the step title "SEND IT OVER".

The user also wants the site taken "to the next level", using **madegood.space** as a reference. Made Good, a London builder, presents itself "as a drawing set: rooms begin as blueprints and resolve into photographs as you scroll". It uses "Fig. 0N" captions, zero-padded counters ("01 / 06"), scroll cues ("Scroll to rebuild the house"), clean storytelling transitions, and a 3D/WebGL feel. It was an Awwwards nominee in Nov 2026.

## Goals

- **G1 — Works in the Claude app viewer.** Every image is embedded as a `data:` URI. No request goes to any host except `fonts.googleapis.com`, `fonts.gstatic.com` and `cdn.jsdelivr.net`. Replace Satoshi with a Google Font.
- **G2 — No overlaps.**
  - Each process shot is opaque, and only the active step's caption is visible.
  - Nothing collides with the counter or title at 1440×900, 1200×800, 1024×768, 390×844 or 375×667.
- **G3 — The "drawing set" layer, adapted to an assembly business.** The idea: *every job starts as a drawing and a pile of parts*.
  - **G3a — Signature section, "Scroll to build it" (new, pinned).**
    - An original SVG exploded-view line drawing of ONE low sideboard with two arched doors, matching the client's photographed piece, which has no drawer. It uses a clean axonometric/oblique projection and is a separate drawing that gives way to the photo, not a tracing. Parts:
      - carcass sides, top, bottom and back panel
      - shelf, plinth, two arched doors
      - hinges, cam locks/dowels, pulls
    - Instruction-sheet part callouts (A, B, C… with leader lines) and dimension lines with inch values.
    - On scroll, in order:
      1. The lines draw in.
      2. Parts slide from exploded positions into the assembled cabinet.
      3. Callouts fade out.
      4. The drawing gives way to the real photo of a finished sideboard.
      5. Caption: `FIG. 03 — Sideboards, assembled`, numbered by the page-order figure counter.
    - Visible step counter `01 / 04` and the cue "Scroll to build it".
  - **G3b — Blueprint-to-photo reveals.**
    - The build script generates a line-art "blueprint" version of chosen photos (edge detection, brass/bone lines on transparent or ink).
    - Those images first appear as the drawing and resolve into the photo as they scroll in.
    - Apply to: the hero (during the loader exit), the five work cards, and the two intro figures.
  - **G3c — Technical label system.**
    - Mono font for labels.
    - Figures numbered in page order by one CSS counter: the 2 intro figures, the assembly photo and the 5 work cards (FIG. 01–08). Process shots and process list images are not counted.
    - Zero-padded counters, hairline rules, and small registration/crop marks on framed images.
    - Section indices renumbered to the new order.
- **G4 — Calmer, more refined motion.** Follow Made Good's "clean" tag: one easing family, fewer competing effects per viewport, and deliberate pacing. Keep the bold condensed display type, the ink/walnut/bone/brass palette and the cinematic feel. The user asked for "bold and cinematic" in v1 and raised no complaint about the style.
- **G5 — Nothing from v1 regresses.** All of these must keep working:
  - Lenis smooth scroll; ScrollTrigger scrub; SplitText hero; drift on scroll.
  - Pinned process; horizontal work gallery; parallax; clip reveals.
  - Scroll-linked theme stage; header theme probe; velocity marquee.
  - Grain, cursor, magnetic button, loader, menu, FAQ.
  - Reduced-motion and mobile modes; JSON-LD; accessibility.

## Non-goals

- No WebGL or Three.js (see Approaches).
- No new pages, routing, search or library feature.
- No change to business facts:
  - Ratings: 4.8 from 29 reviews.
  - Stats: 46 hires, 4.8, 93%, 7 (days a week).
  - Review text, FAQ answers and contact links stay exactly as v1.
- No new copy beyond section titles, captions and microcopy for the new parts.

## Anti-goals (failure even if it "works")

- Copying Made Good's words, layout or assets. We borrow the *idea* (drawing → photograph, figure labels), nothing else.
- Imitating any furniture brand's instruction-manual look, such as an IKEA-style mascot or wordless pictogram style. The drawing is a clean architectural line drawing in our palette.
- Jank on a mid-range phone.
- A built file over ~2.5 MB.
- Any request to a host outside the allow-list.
- Overlapping text anywhere at the listed sizes.
- Hand-editing the built file.

## Constraints

- **Deliverable:** one self-contained `ez-cabinet/index.html`. Inline CSS and JS, CDN libraries from jsdelivr, images as data URIs.
- **Editable source:**
  - Page: `ez-cabinet/src/index.html`.
  - Images: `ez-cabinet/src/img/` (optimized WebP).
  - Build: `ez-cabinet/build.py` (Python 3, Pillow + numpy are installed) writes `ez-cabinet/index.html`.
  - The source must also run unbuilt from a local server (relative image paths), so it can be tested directly.
- **Image budget:**
  - WebP q≈60–65. Hero ≤1600 px wide, wide cards ≤1200, others ≤900, thumbnails ≤480.
  - Blueprint variants as small WebP with alpha.
  - Duplicate images are embedded once: the build dedupes, or JS clones the `src` at runtime.
- **Motion:** transform/opacity wherever possible. `stroke-dashoffset` for line drawing and `clip-path` for reveals are allowed (v1 already uses clip-path).
- **Reduced motion:** no pins and no Lenis; the drawing shows assembled; calm fades only.
- **Mobile (≤899 px):** the new section still works (pinned, scaled drawing). Touch has no hover dependence.
- **Libraries:** GSAP 3.15.1 (ScrollTrigger, SplitText, CustomEase), Lenis 1.3.30, as in v1.
- **Accessibility:**
  - The SVG has `role="img"` and a `<title>`/`<desc>`; parts are `aria-hidden`.
  - Captions are real `figcaption` text.
  - Focus states and the skip link are kept.

## Approaches considered

1. **Drawing-set layer on the v1 site (chosen).** Adds the SVG exploded-assembly section, build-time blueprint versions of photos, and the technical label system.
   - It speaks the client's own language: assembly diagrams are literally the job.
   - It works under the viewer's restrictions, stays light, is accessible, and degrades well with reduced motion.
2. **WebGL/Three.js wireframe cabinet assembling in 3D.**
   - Closest to Made Good's 3D tag and the most "wow".
   - But it is heavy on phones, WebGL can be unavailable, it is hard to make accessible, and it can't be checked in the viewer test.
   - Kept as a push-further idea.
3. **Full restyle to Made Good's calm, light architectural look** (white, serif, whitespace). This throws away the bold-cinematic brief the user set and liked, and turns a reference into a copy.

Call: approach 1, made by Claude because the user handed over the how ("take it to the next level").

## Decided parts

- **Section order:**
  1. loader
  2. hero
  3. marquee
  4. intro `(01) The pro`
  5. **assembly `(02)` (new)**
  6. services `(03)`
  7. process `(04)`
  8. work `(05)`
  9. reviews `(06)`
  10. FAQ `(07)`
  11. CTA
  12. footer
- **Fonts (Claude's call):**
  - Display: keep Big Shoulders Display.
  - Body: Satoshi → **Manrope** (Google; closest in feel).
  - Labels: **JetBrains Mono** 400/500 (Google).
- **Photos:**
  - The real Thumbtack job photos and the Unsplash photos are downloaded at build-ready sizes into `src/img/`. Scratch copies exist from v1.
  - The assembly section's final photo is the client's own sideboard photo (Thumbtack 570487230627758091, three black arched sideboards). The drawing should echo that piece: a sideboard with an arched-door feel.
- **Process fix:**
  - Shots get an opaque background.
  - One caption element is driven by the timeline, or each shot's caption is hidden unless that shot is active.
  - The counter and step text are laid out so they can't collide; check by bounding boxes at every listed size.

## Left to the builder

- Exact SVG geometry and part list detail.
- Edge-detection parameters and blueprint colour treatment.
- Timings and scroll lengths.
- How dedupe works.
- Exact caption copy for figures. Plain and descriptive, like v1.

## Builder-check answers (Claude's calls)

- The assembly drawing is a clean, separate exploded drawing that gives way to the photo, not a tracing. It has no drawer, because the real piece has none; a plinth takes the drawer's place.
- Figure numbering is one page-order counter, so the sideboard is FIG. 03.
- The "7" stat is "7 days a week", as in v1.
- Where crop marks appear.

## Verification

- An automated Playwright check (`ez-cabinet/tests/`) against both the source and the built file. It asserts:
  1. No request to a host outside the allow-list.
  2. Every `<img>` has `naturalWidth > 0` after a full scroll.
  3. No console errors.
  4. Exactly one process caption is visible at each step.
  5. No bounding-box overlap between the counter, step title and body, at all listed sizes.
  6. Reduced-motion and mobile runs pass.
  7. Built file size is within budget.
- Then a check in the Claude viewer sandbox (the same CSP), with screenshots of hero, intro, assembly, process and work.
