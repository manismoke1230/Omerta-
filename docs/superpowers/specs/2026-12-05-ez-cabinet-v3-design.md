# EZ Cabinet v3: design spec

- **Date:** 2026-12-05.
- **Status:** approved by the owner on 2026-12-05, together with the V3 confirmation.
- **Base:** `claude/modest-faraday-lj4jtt` at `19f83ef`, open as PR manismoke1230/Omerta-#1. v3 commits land on the same branch, so that PR grows to include them (V14).
- **Origin:** the v3 build prompt the owner pasted on 2026-12-04, merged from five independent reviews of v2 (uniqueness research, a visual and motion critique, an engineering audit, a conversion and content review, and a technical design for the owner's three upgrades). Sections 0, 1, 3 and 4 are that prompt, updated with the owner's answers. Section 2 is new: the answers, the exact config values, and the rulings made on the owner's behalf.

Line numbers refer to commit `19f83ef`. If code has moved, find it again before you edit. The reviewers' prototype files are **not** available. Treat every "measured" or "verified" number below as a target to re-measure, not as a fact to hard-code into tests.

## Intent

EZ cabinet assembly & installation is Elab and a small crew in Reynoldsburg, Ohio. The site exists to turn a visitor into a booked job. v2 looks good but has real bugs: the signature drawing never actually draws, text vanishes at section edges, and keyboard users can't reach the booking buttons. It also gives visitors no direct way to reach Elab, because every button goes to Thumbtack. And it leans on effects that many template sites share. v3 fixes the bugs, builds the owner's three chosen upgrades, gives visitors a fast, direct path to a quote by text, and swaps generic effects for ones only this business could have.

## Goals, non-goals, anti-goals

**Goals**
1. Every Phase A bug fixed, each proven by a check that failed first.
2. The owner's chosen upgrades: smaller tall photos (B1), the process overlap, loader and label polish (B2–B4), and the 3D sideboard on desktop (B5).
3. A visitor can price a job and send it to Elab by text in under a minute (C2, C3).
4. The site says *this* business: the drawing-set language, the tool motifs, Franklin County, real reviews beside real photos (Phase D).

**Non-goals**
- A backend, a form that posts anywhere, or accounts. There is no server.
- Hosting or a domain. The owner will host later; v3 stays ready for it (V11).
- New photos. The owner will send them later; v3 keeps room for about 6.

**Anti-goals (a failure even if it works)**
- Any invented business fact: a price the owner hasn't approved, a guarantee, a licence, a town, hours, review text.
- Anything that breaks inside the Claude app viewer, which is where the owner looks at the site.
- A slower first look: the loader must be gone by 10 s on every path.
- Copying madegood.space or any furniture brand's manuals.

## Approaches

The prompt settled the approaches, and the owner gave it as the brief. Recorded here with what was rejected:
- **Contrast at section edges (A2):** each section gets its own background, so boundaries are hard edges that move with the content (chosen). Rejected: re-colouring text while the fixed stage crossfades (two moving colours still cross at low contrast); text shadows over the stage (muddy, and still fails at the midpoint).
- **Loader (B3):** a compositor-only CSS tape animation from first paint, a tiny head script mirroring it into the counter, and a hard 10 s deadline (chosen). Rejected: a JS-only counter (it freezes while the scripts download, which is the problem); no loader (the intro needs the libraries).
- **3D (B5):** Three.js 0.187.0 `+esm` from cdn.jsdelivr.net, a parity camera that starts identical to the SVG, one shared timeline, and the SVG as the base layer and fallback (chosen). Rejected: hand-written WebGL2 (about 15 KB more code to own), OGL or twgl (no fat lines), CSS 3D panels (fragile in Safari), video or image sequences (budget and CSP), Spline or model-viewer (hosts outside the allow-list).
- **Getting the job to Elab (C3):** compose an editable text message on the visitor's own phone (chosen). Rejected: a form that posts to a service (no backend, and the viewer blocks other hosts); Thumbtack only (the owner now gives a direct number; Thumbtack stays as the alternative).

## 0. How to work (read first)

- **Use the superpowers skills, in this order:**
  1. **superpowers:brainstorming.** Done: this document is its output.
  2. **superpowers:writing-plans.** Write a plan with phases A–E from §3 as tasks, each with acceptance criteria and tests.
  3. **superpowers:subagent-driven-development.**
     - A fresh implementer subagent builds each task, and a separate reviewer subagent checks it for spec compliance and quality.
     - Reviewers and implementers check each other's work; findings go back through the fix loop.
     - After the last task, run one whole-branch review on the most capable model, then one fix wave and one scoped re-review.
  4. **superpowers:test-driven-development** for every behaviour change. Write a failing check first, watch it fail, then fix.
  5. **superpowers:verification-before-completion** before claiming anything is done.
  6. **superpowers:finishing-a-development-branch** at the end.
- **The owner answered §2 and approved this document on 2026-12-05.** Build to §2's values.
- **Never invent business facts.** That covers prices, guarantees, insurance, licences, hours, team size, phone numbers, towns served, review text and job details. The only sources are §2: the owner's answers, the owner's own Thumbtack text, and the reviews. Every value lives in the config block (C1), and the matching UI hides itself while a value is `null`.
- **Keep a ledger of every ruling you make on the owner's behalf.** §2 seeds it with V1–V20, the plan added V21–V27, and the build continues from V28. Give each one a "cost if wrong". The final message lists all of them under "Rulings I made".
- **Git:**
  - Work on the branch your session is assigned.
  - Base it on `claude/modest-faraday-lj4jtt`, which is open as PR manismoke1230/Omerta-#1. If that PR has been merged, base it on the repo's default branch, `claude/new-session-q9dfsu`, instead.
  - Commit early and often with explicit pathspecs, and push.
  - Don't open a pull request unless the owner asks for one.
- **Never run `playwright install`,** and never install another browser. Chromium is pre-installed; `require('playwright')` works from any directory. No WebKit is available, so Safari behaviour must be checked by the owner on their iPhone. Say so wherever it matters.

## 1. Project facts

### The business
- **Name and owner:** "EZ cabinet assembly & installation", run by its owner, **Elab**.
- **Location:** Reynoldsburg, Ohio, serving Franklin County.
- **Contact and hours:** calls and texts to (707) 849-7077; every day, 8 am to 10 pm. No email.
- **Services:** cabinet installation, furniture and flat-pack assembly, repairs, and finish carpentry.
- **Sources:** the real job photos and reviews come from the owner's Thumbtack profile.

### Files
| Path | What it is |
|---|---|
| `ez-cabinet/src/index.html` | The editable source: about 2,400 lines of HTML, CSS and JS. |
| `ez-cabinet/src/img/*.webp` | The photos, plus their `.bp.webp` blueprint twins. |
| `ez-cabinet/build.py` | Inlines every image as a data URI into `ez-cabinet/index.html`. **Never hand-edit that generated file.** Rebuild it and commit both. |
| `ez-cabinet/tools/assembly_drawing.py` | The source of truth for the exploded-sideboard SVG and its JS data, written between markers in the source. Hand edits between those markers are overwritten. |
| `ez-cabinet/tools/images.py` | Prepares the photos, and the blueprints with `--blueprints`. Needs Pillow and numpy. |
| `ez-cabinet/tests/check.js` | The Playwright harness. |
| `ez-cabinet/tests/test_*.py` | The unit tests. |
| `ez-cabinet/README.md` | Project notes. |
| `docs/superpowers/specs/2026-12-03-ez-cabinet-next-level-design.md` | The v2 design spec. Read it. |
| `docs/superpowers/plans/2026-12-03-ez-cabinet-next-level.md` | The v2 plan. Read it. |

- **Build contract:**
  - The built page must be at most 2,500,000 bytes (MAX_BYTES). At 19f83ef it is 1,919,958.
  - **Dedupe:** the first `<img>` in page order carries the data. Later uses get a 1×1 gif plus `data-dup`, and a synchronous copy script sits immediately before the first `<script` after `<body>`. No `<img>` may come after that script; the build raises an error if one does. At 19f83ef the first body script is at src 1561, so:
    - any new markup containing `<img>` (headshot, new photos, Box Count, the site plan) must go before it;
    - any new early script goes in `<head>`.
- **Libraries:**
  - GSAP 3.15.1 (ScrollTrigger, SplitText, CustomEase) and Lenis 1.3.30, as five synchronous script tags from cdn.jsdelivr.net (src lines 1561–1565).
  - Fonts from Google Fonts: Big Shoulders Display 600/800/900, Manrope 400/500/700, JetBrains Mono 400/500.
- **Where it is viewed:**
  - Mainly in the Claude app's HTML viewer: a desktop iframe of about **1200×609**, and on iPhone, where the app uses WebKit.
  - The viewer's CSP allows images only from 'self', data: and blob:, and styles from 'self', inline, and fonts.googleapis.com.
  - **The only allowed network hosts are fonts.googleapis.com, fonts.gstatic.com and cdn.jsdelivr.net.** So there is no backend and no third-party form or map inside the viewer.
  - The site must also work as a normal hosted website. Mark every feature that needs hosting.

### How to run the tests
```
python3 -m unittest discover -s ez-cabinet/tests -p 'test_*.py'
node ez-cabinet/tests/check.js --target src
node ez-cabinet/tests/check.js --target dist
```
- Both harness commands accept `[--only a,b] [--viewport WxH]`.
- At 19f83ef the results are: 12 unit tests OK, src 57 pass / 0 fail, dist 58 pass / 0 fail. Each full run takes about 11 minutes, so run long suites in the background.
- The harness launches Chromium with `proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' }` (check.js around line 879).
- Viewports:
  - desktop: 1440×900, 1200×800, 1024×768, 1280×620 and 1200×609;
  - phone: 390×844 and 375×667;
  - landscape phone: 844×390.

### Rules carried over from v2
These are from plan lines 21–61, and they still apply.
- **Palette:** `--ink:#0D0C0A; --walnut:#1C1611; --bone:#EEE7DB; --brass:#C9A24D; --brass-deep:#7A5C1E; --muted-ink:#A49D91; --muted-bone:#5C554A`.
- **Eases:** only `E.out` "ez.out" (0.19,1,0.22,1), `E.inOut` (0.77,0,0.18,1), `E.in` (0.7,0,0.84,0), or `'none'` for linear scrub maps. One exception: CSS `steps()` timing is allowed for the reduced-motion loader (B3).
- **Animated properties:** transform and opacity; also clip-path for reveals and stroke-dashoffset for line drawing.
- **Reduced motion:** no Lenis, no pins, calm opacity fades only. The mobile breakpoint is `max-width: 899px`. Short screens (`max-height:499px`) get no pins.
- **Pin refresh priorities:** assembly 3, process 2, work 1.
- **Sections** (01)–(08):
  1. The pro
  2. Assembly
  3. Services
  4. Process
  5. Selected work
  6. Word of mouth
  7. FAQ
  8. Start a project
- **No copying.** Don't copy the reference site the owner likes, https://madegood.space (its wording, assets, layout or signature moments). Don't imitate any furniture brand's instruction manuals either. The site's own drawing-set language is fine.
- **Image names:** `tt-<thumbtackId>.webp` and `un-<unsplashId>.webp`. There is no srcset and no preload.
- **Business facts:** v2 froze them all: rating 4.8 from 29 reviews; stats 46, 4.8, 93% and 7 days a week; all review text, FAQ answers and Thumbtack links. The owner confirmed on 2026-12-05 that they are current; they are labelled "as of December 2026". v3 changes only what §2 lists.

### Decisions from v2 that are now known to be wrong
- **R15 assumed a reload opens at the top. It doesn't** (see A3).
- **R16** accepted a loader that could last 13–15 s. v3 fixes it (B3).
- **R18** accepted small drawing labels. v3 fixes them (B4).
- **R19** accepted the process-step overlap. v3 fixes it (B2).

## 2. Owner answers (2026-12-05) and what they change

The owner answered every question on 2026-12-05. Their words are quoted below, with what each answer changes. Where the owner delegated a decision or left part of a question unanswered, the decision is a numbered ruling (V1–V20) in the ledger at the end of this section.

### The owner's own Thumbtack text (also a source)

The owner wrote their Thumbtack profile, so its text counts as the owner's words. It was captured during the v2 build in December 2026:
- **About:** "Hello I'm a professional cabinet maker and installation with 5 years of experience. I build and install kitchen cabinets, repair cabinet, assembly cabinets and finish carpentry. I work clean, fast, and with high quality my goal is to make every customer happy. Available 7 days a week."
- **Pricing:** "My pricing is fair and based on the type and size of the project. I provide clear upfront estimates with no hidden fees. Discounts may be available for multiple items or larger jobs. Additional charges may apply for complex installations, same-day service, or long-distance travel." (Already the pricing FAQ answer at src 1466.)
- **Process:** "First, I discuss the project details with the customer and review any photos or instructions. Then I provide an estimate and schedule a time. On the job day, I arrive on time with the necessary tools, complete the work efficiently, and make sure everything is clean and properly installed before leaving."
- **Training:** "I have over 5 years of hands-on experience in furniture assembly and cabinet installation, working with a wide range of brands and designs."
- **Overview:** Current Top Pro; hired 46 times; background checked (the credential is in Elab's name); 3 employees; 1 year in business; residential and commercial. Services listed: Furniture Assembly, Custom Furniture Building, Play Equipment Construction and Assembly, Cabinet Installation. The profile has one public URL, the cabinet-installation page.

### The answers

| # | Question | Owner's answer | What it changes |
|---|---|---|---|
| 1 | Phone, email, texting | "+1 (707) 849-7077" | Calls and texts go to `+17078497077`, shown as (707) 849-7077. No email was given, so there is no email link or button anywhere (V5). No texting preference was stated, so text comes first (V4). |
| 2 | Prices | "Choose an answer yourself" | V1 sets the ranges in the config block below. |
| 3 | Team size | "Just have it centered an 'I' which is Elab with also a group of three mentioned etc" | Elab's first-person voice everywhere; the crew of three is mentioned once (V2). |
| 4 | Guarantee, insurance, licence | "Just say within 30 days, yes for both of the licenses" | Guarantee: "If anything I built loosens within 30 days, I come back and fix it free." Insurance and the disconnect licence: confirmed (V3). |
| 5 | Service area | "Only Columbus Ohio, new Albany, bexley just basically the Franklin county" | The service area is Franklin County (V6). Pickerington, Pataskala and Blacklick come off the FAQ list. Outside the county, the owner's own words apply: "Additional charges may apply for … long-distance travel." |
| 6 | Thumbtack links; reviews are furniture jobs? | "Yes" | The reviews are confirmed as furniture-assembly jobs. No other service URLs exist publicly, so every Thumbtack link keeps the one URL. |
| 7 | Photos | "Not right now I'll give those to you at a later time when I get them" | No new photos in v3. Keep the ~720 KB of headroom unspent, and make the headshot and before/after slots config entries that hide while empty. |
| 8 | Longer excerpts; pairing; Top Pro still current | "Yes to all" | Judy's and Cynthia's longer excerpts go in (text below). Lori R.'s review pairs with the "Fire-table sectional" work card, whose caption reads "Deck · 5-piece outdoor set". Top Pro, 46 hires and 29 reviews get "as of December 2026" (V8). |
| 9 | Hours; reply time | "I work all days of the week from 8am to 10pm" | Every day, 08:00–22:00 Reynoldsburg time. No reply time was given, so no reply-time promise anywhere (V13). |
| 10 | Card, check, invoices | "Yes to all" | Payment: cash, card, check, PayPal, Venmo, Zelle. Invoices for landlords and property managers. |
| 11 | The three copy claims | "Not true" | All three come out: "shot on site minutes before the owners moved their things back in"; "Always on the truck"; the town names in photo captions (V7). |
| 12 | 3D: finish; download; the Claude app | "Black, yes, and yes" | The finished model is black. The ~166 KB download is fine. 3D also runs inside the Claude app's desktop window (V10). |
| 13 | Hosting | "Yes idk yet" | It will be hosted; where and at what domain is unknown. Hosted-only tags wait for a domain (V11). |

### Exact values for the config block (C1)

```js
const CONTACT = { tel: '+17078497077', sms: '+17078497077', display: '(707) 849-7077', email: null };
const HOURS = { tz: 'America/New_York', open: '08:00', close: '22:00', days: [0, 1, 2, 3, 4, 5, 6] };
const PRICES = {                 // V1: chosen for the owner; approved with this spec
  piece:    [75, 150],           // one piece: dresser, bed, desk, bookcase, crib, table, chair, patio piece
  wardrobe: [120, 250],          // per wardrobe or PAX frame, doors and interior included
  cabinet:  [80, 150],           // per cabinet box: hang, level, secure
  rta:      [35, 60],            // per flat-pack (RTA) cabinet box, assembled before it is hung
  minimum:  75,                  // per visit
  label: 'Typical range. Final price after photos.',
};
const GUARANTEE = 'If anything I built loosens within 30 days, I come back and fix it free.';
const CREDENTIALS = { insured: true, licensedDisconnects: true };   // V3: confirmed by the owner 2026-12-05
const TOWNS = ['Columbus', 'Bexley', 'New Albany', 'Reynoldsburg', 'Whitehall', 'Gahanna', 'Westerville',
               'Worthington', 'Upper Arlington', 'Grandview Heights', 'Hilliard', 'Dublin', 'Grove City',
               'Groveport', 'Canal Winchester', 'Obetz'];
const FRANKLIN_ZIPS = [ /* every ZIP with any part in Franklin County, Ohio; cite the public source in a comment */ ];
const THUMBTACK = {
  cabinets: 'https://www.thumbtack.com/oh/reynoldsburg/cabinet-installation/ez-cabinet-assembly-installation/service/564187683095027717',
  furniture: null, playset: null, custom: null,   // null falls back to cabinets
};
const PHOTOS = { headshot: null, beforeAfter: [] };
const SITE = { url: null, ogImage: null };        // V11: set when the site is hosted
const AS_OF = 'December 2026';
```

"What raises the price" uses the owner's own words: complex installations, same-day service, and long-distance travel (outside Franklin County). "Discounts may be available for multiple items or larger jobs."

### Review text to use (from the owner's Thumbtack; the owner approved longer excerpts)

- **Judy C., Oct 2026, furniture assembly.** The review spells the name "Elam", so it is quoted as "[He]" (V9): "[He] arrived on time, started work immediately; finished quickly. He is very skilled in handling furniture assembly. He could just look at the pieces and instinctively knew where each one fit. Impressive!! Made it look easy. The cabinet had MANY parts which other assemblers complained about. [He] finished in less than an hour. I will hire him again." Job detail: 2 items, a chair and a cabinet.
- **Cynthia S., Sep 2026, furniture assembly:** "The gentleman that put together my desk was right on time. He did a wonderful job cleaned up the trash and was very personable. Price was extremely reasonable. I'm a senior citizen who can't do the things she used to do so he was definitely very very helpful." Job detail: 1 desk.
- **Stephanie H., Sep 2026:** keep the current excerpt. Job detail: 5 items (cabinets, a dresser, a desk, outdoor furniture).
- **Lori R., Mar 2026:** keep the current text. Pair it with the "Fire-table sectional" card (C7).
- **Constance C.:** job detail from her own words, "5 pieces of furniture". **Callie B., Eric A., Ashley C.:** job detail "Furniture assembly".

Trim only at sentence boundaries, mark cuts with "…", and change no words except the "[He]" substitution.

### Ruling ledger (V1–V20 from the owner's answers; V21–V27 from the plan; the build continues from V28)

| # | Ruling made for the owner | Cost if wrong |
|---|---|---|
| V1 | Prices, because the owner said "choose": one piece $75–$150; wardrobe or PAX $120–$250 per frame; cabinet installation $80–$150 per box, plus $35–$60 per flat-pack box assembled; $75 minimum. Grounded in public figures: Thumbtack's Columbus listing averages $80–$100 per assembly job; Homeyou's Columbus range is $80–$180; HomeGuide puts small pieces at $50–$150; Airtasker's US wardrobe range is $87–$177; TaskRabbit's cabinet installation range is $125–$500 per cabinet. Set toward the reasonable end, which the reviews praise ("Price was extremely reasonable"). | Visitors anchor on these. Too low makes quotes awkward; too high loses jobs. Each is one line in the config block. |
| V2 | Team copy: "I'm Elab" leads; "my crew of three" appears once, for bigger jobs. "Background-checked" is said of Elab only, because Thumbtack's credential is in Elab's name. | It understates the crew if they're all checked. One sentence to change. |
| V3 | "Yes for both of the licenses" was read as: insured, and licensed for plumbing and electrical disconnects. The owner confirmed that reading on 2026-12-05, so both are `true`. | Resolved by the owner. |
| V4 | Text comes before Call everywhere: the sticky bar, Box Count and the CTA. | Calls the owner would prefer come second. A one-line swap. |
| V5 | No email anywhere until one is supplied. | Visitors who won't text lose a channel; Thumbtack remains. |
| V6 | The town list is Franklin County's main cities (the `TOWNS` list) plus home base Reynoldsburg. In the ZIP check, any ZIP with any part in Franklin County counts as "in my area". Anything else gets "Outside Franklin County? Text me; a travel charge may apply." | A ZIP on the county line could get the wrong message. One constant. |
| V7 | Photo captions: the two town-name captions (src 856, 1181) become "Real EZ job", since both are Thumbtack job photos. "Always on the truck" (src 865) is dropped. The work intro (src 1328) becomes "Every photo here is a real EZ job, the same ones on my Thumbtack profile." | Low. |
| V8 | "As of December 2026" on Top Pro, 46 hires and 29 reviews. | Goes stale; one constant (`AS_OF`). |
| V9 | Judy's review is quoted with "[He]" in place of the misspelt name. | None. |
| V10 | The 3D gate allows iframes (the Claude app's desktop window) and windows down to 500 px tall, where the pins already run. It still requires a fine pointer, a real GPU and motion allowed. The finished model is black lacquer, lit so its faces read on the ink background, with brass edges kept at 0.6 opacity. | If WebGL misbehaves in the app, the watchdog falls back to the SVG. Worst case, a brief flash. |
| V11 | Hosting: the new page title goes in now. Canonical, og:url, og:image and the apple-touch icon wait for `SITE.url`. The README gets a "when you have a domain" checklist. | None until it is hosted. |
| V12 | JSON-LD `priceRange` is "$$". | Cosmetic in search results. |
| V13 | No reply-time promise anywhere, because the owner didn't give one. That removes v2's "I usually reply the same day" (src 1461) and "usually back to you the same day" (src 1501). "On the tools today" says "I'm on the tools till 10 pm" in hours and "Back on at 8 am" after hours. | If the owner does reply the same day, a selling point is lost until they say so. |
| V14 | v3 commits go on `claude/modest-faraday-lj4jtt`, the only branch this session can push to, so PR #1 grows to include v3. | v2 and v3 get reviewed together; merging PR #1 first would have kept them apart. |
| V15 | FAQ answers come only from this section: the owner's answers, the owner's Thumbtack text, and what reviews say. Questions with no source (cancellation, whether you need to be home, booking lead time, hauling away old cabinets, lockbox access) are left out until the owner answers them. | Fewer FAQs than the prompt's C5 list. |
| V16 | "Meet your installer" ships without a headshot. The slot hides while `PHOTOS.headshot` is `null`, and a drawn monogram tag stands in. The bio uses the owner's Thumbtack About and Process text. | Less personal until the photo arrives. |
| V17 | Box Count shows no time estimate, no "one visit / two visits" verdict and no day bar, because the owner gave no job durations. Its result is the lettered parts list, the price range and the "what raises the price" line. | A less rich result. Easy to add once the owner gives durations. |
| V18 | Box Count prices only what `PRICES` covers: furniture pieces, wardrobe or PAX frames, patio pieces, cabinet boxes and flat-pack assembly. Playsets, gazebos, repairs, custom work, old-cabinet removal and "Other" show "Priced from photos". | Visitors with those jobs see no number. |
| V19 | Price math: add each line's range, then apply the $75 minimum to both ends. A cabinet count band uses its ends (6–10 boxes means 6 × low to 10 × high); "21+" shows "from 21 × low". | A visitor could read the band's top as a promise. The label says "Final price after photos." |
| V20 | On phones, the sticky bar hides while the Assembly or Process pin is active. Both pins fill the screen, and the bar would sit over the process progress row and long assembly captions. The B2 and B4 phone layouts stay as prototyped. (Raised by the builder check.) | During those pins, Text and Call aren't one tap away; the menu still has the quote link. |
| V21 | The "Dead level" spirit-level vial replaces the rotating badge (D1). The Ohio swallowtail notch is used as well, only on the FIG tags, the Box Count estimate tag and a "Built in Ohio" footer tag. | If the swallowtail reads as too subtle or too regional, it is a CSS clip-path on three tags. |
| V22 | The fixed colour stage is deleted (A2). Each section paints its own background, so every boundary is a hard edge that moves with the content, and a brass seam draws across each boundary where the colour changes. | The soft colour crossfade between sections is gone; bringing it back would bring back the contrast failures. |
| V23 | The marquee stays, because it names the services, but loses its velocity skew (D9). | Low. Removing it later is one section. |
| V24 | The sticky bar carries only Text and Call, because a phone number exists. The Box Count sheet opens from the service rows, the header and hero quote buttons and the CTA, not from the bar (C2, C3). | One more tap to reach Box Count from the bar; its Text link still starts a message. |
| V25 | The other template-style devices stay: the split-letter hero type, the word-by-word intro fade, the count-up stats, the giant footer wordmark and the gallery's outline text. v3 retools the badge, loader, cursor, grain, CTA wipe, marquee skew and services hover instead (D9). | Parts of the site still read as template work. Each is a separate small change. |
| V26 | Every quote button reads "Price my job" (header, hero, CTA, work outro and menu) and goes to Box Count: as a sheet with JS, or to the `#boxcount` section without it. Thumbtack becomes a secondary text link (C4). | Fewer requests arrive through Thumbtack, which may count toward the owner's Top Pro standing. The links remain, and the wording is one string. |
| V27 | The hero line becomes "I make it look EZ.", the services title "What I build" and the marquee's label "What I put together", because the owner asked to centre the copy on "I" (C6). "We" stays where it means Elab and the customer together. | The hero loses the team "we" the crew might prefer. One line to change back. |
| V28 | The loader's hard cap stays at 10 s (`EZ_DEADLINE`) and the "late" threshold stays at 6 s; neither drops to 3 s (B3). | Measured on the built page (1.68 MB) over CDP slow 4G (1.6 Mbps, 150 ms), loader gone at 9.06 s (10 s / 6 s), 8.97 s (10 s / 3 s), 3.00 s (3 s / 6 s) and 3.00 s (3 s / 3 s). Dropping the late threshold gains about 0.1 s, because the HTML download sets the time. A 3 s cap shows content 6 s sooner on slow 4G, but on a normal connection it cuts the intro off mid-exit (loader gone at 3.0 s instead of 4.7 s, and also on 6 Mbps where the scripts land at 2.5 s). Slow-4G visitors still wait for the loader. Decoupling a 3 s static fallback from the 10 s intro cap is the option if that matters. |
| V29 | Box Count sits between the landlords block and Process, so the order is Services, landlords, Box Count, Process (C3). It follows the services it prices and the landlords line, and Process keeps its place after it. | One block moves: the section is a single element in `src/index.html`. |
| V30 | "Zero leftover screws" (D2): the hardware-bag tag counts 12 down to 0, one screw per frame flight as it lands (8), then one each as Services, Process, Work and Reviews pass mid-screen. The count only goes down, and is worked out from where the page is, so a reload or a #hash jump shows the right number. The tag is decorative (`aria-hidden`); the footer screw is a real button ("Put the last screw in the bag") and the tag then reads "All accounted for". On phones the tag sits under the brand in the header and goes with it; on desktop it is a vertical tag in the left margin, clear of all text, and steps aside during the Work pin, the menu, the Box Count sheet and on screens under 500 px tall. Without JS or the CDN it is not shown. | Low. Removing it is one element, one function and one footer button. |
| V31 | "Your turn" (D4) sits under the assembly drawing with one instruction line, "Tap the parts in the order I’d put them on." Chips A–L follow the drawing's letters, and the order is the build's (bottom and cam locks, the sides, back, top, plinth, shelf, hinges, the doors in either order, pulls). A wrong part stays put and the line says why: "Doors before hinges? That’s how they hang crooked." for a door before the hinges, otherwise "Not yet. That one goes on after the <next part>." The end reads "12 parts, <n> s. Want me to do yours?", and the link opens Box Count on Cabinet assembly (RTA). While playing, the drawing shows over the finished photo, with its letters and without its dimensions; where the screen is too short for the parts and chips (1200x609), the header steps aside. The static drawing (reduced motion, short screens) gets its photo back at the end, the end line staying where it was. Without JS or the CDN it is not shown, and scrolling back into the pin hands the parts back to the scroll build. | Low. Removing it is one section, one function and its CSS, plus a two-line optional `part` override in `js/gl.js`. |
| V32 | The site plan (D5) sits in the FAQ aside: a hand-drawn Franklin County outline (dashed), an approximate I-270 ring and I-70, and the 16 towns as callouts, labelled "Site plan · Franklin County · not to scale". Town positions come from the Census 2020 Gazetteer's internal points; the outlines are approximations. "Your ZIP?" lights a town's callout from the Census 2020 ZCTA-to-Place file (retrieved 2026-12-10): a town other than Columbus owns each ZIP holding at least 20% of its land, otherwise the place with the most land in the ZIP, if it is one of the towns (this is how Columbus gets its ZIPs). An in-county ZIP with no town (for example 43064) says "In my area." and lights nothing; any other ZIP shows V6's message. No project counts per area. Without JS the field is not shown. | A ZIP that straddles two towns shows one. The ZIP table is regenerated by `ez-cabinet/tools/zip_towns.py`. |
| V33 | The fridge sheet (D6): Box Count gets "Print" and "Share" buttons (Share only where the browser can share). Print, or Ctrl+P anywhere on the page, prints one Letter page with the business name, the phone number, the job lines, the price and the message as the visitor edited it, then the FAQ answer to "What do I need to have ready?". With no result yet it prints the name, phone and that answer. No buttons, QR or photos print. | The sheet repeats the FAQ answer verbatim, so editing the FAQ edits the sheet. A very long message could push it to a second page. |
| V34 | The match-cut (D7) lands the assembled drawing on the photo's two left cabinets, not on one. No single cabinet in the photo has the drawing's proportions (each is about 1:1, the drawing 1.83:1), and fitting one would squash the drawing; the two together (1.64:1) take it at one uniform scale, each arched door on a cabinet. The photo's object-position is unchanged, because the 4:3 shot shows the 4:3 photo uncropped (in the pin and in the static drawing), so it would move nothing. The target is the photo's `data-box`, measured once. | If the owner wants a single-cabinet match, it needs a different photo, one with a cabinet of the drawing's proportions. |
| V35 | Photo grade and brand marks (D9): every photo gets one grade (a white balance that takes 85% of each photo's own colour cast out and then adds a fixed warm offset, so it ends neutral-warm; saturation −12% overall; the black point lifted to 6% of full scale, hued walnut, with white left white). Two stock photos carry a visible brand mark and are cropped to lose it: the sketching carpenter's "KRA" shirt logo (top 18.5% cut, so the shirt goes and the hands and plan stay) and the drill's Milwaukee M18 battery badge (bottom 18% cut, so the battery's lower half goes). The small Milwaukee label on the drill body is too much of the drill to crop and stays. The sideboard's second use, the Selected work card, closes in on the right-hand cabinet (zoom 1.22, anchored 88% 72%), so it no longer repeats the assembly shot's framing. | If the owner sends their own photos for these, they replace the stock ones and the crops go. |
| V36 | Process and menu wording (D9). The four process step headings are the tick names, Send, Price, Build and Walkthrough, and "Level. Tight. Clean." opens the Walkthrough body; the old headings ("Send it over", "Straight price", "On time, tooled up") drop, because their bodies already say them. The phone menu keeps its six links, with no FAQ link, and each shows its section's number (Assembly 02, Services 03, Process 04, Work 05, Reviews 06, Contact 08). | Owner may prefer the old headings or a FAQ link: each is a one-line revert in `src/index.html` (a heading's text, one `<li>` in the menu). |

## 3. The work, in order

Each item lists where it is, what to do and how to prove it. Each fix starts with a failing check.

### Budget table (the built file must stay at or below 2,500,000 bytes)

| Item | Approximate built bytes |
|---|---|
| Today (19f83ef) | 1,919,958 |
| B1 tall-photo cap | −254,000 |
| B4 and B5 inline code and model data | +20,000 |
| C and D markup, scripts and SVGs (Box Count, site plan, motifs) | +40,000 |
| D8 four redrawn blueprints (≤12 KB each, base64) | +50,000 |
| Room left for new owner photos | about 720,000, roughly 6 photos at 90 KB |

The owner has no new photos yet (§2, answer 7), so keep the photo headroom unspent. Run `build.py` after every image change and keep a running total in the plan.

### Phase A: bugs (do these first)

**A1. HIGH: the signature line drawing never actually draws.**
- **Where:** src 1877, 1878 and 1894: `strokeDashoffset: 0` on strokes with `pathLength=1`.
- **What happens:** GSAP's CSSPlugin rounds px values (autoRound), so each stroke jumps from hidden to fully drawn at the halfway point of its tween.
- **Measured:** at tween progress .2/.4 the value is "1px", and at .6/.8 it is "0px". The stage shows empty, then whole panels at once. The same happens to the dimension lines at about 0.75.
- **Fix:** add `autoRound:false` to those three tweens, or tween `attr:{'stroke-dashoffset':0}`. Check for other dashoffset tweens too.
- **Test:** sample a stroke's computed `stroke-dashoffset` at 4 points inside its tween. Expect values strictly between 0 and 1, decreasing.

**A2. HIGH: text loses contrast at section boundaries.**
- **Where:** the sections are transparent over the fixed `.stage` (src 96), whose colour layers crossfade across 0.85→0.30 of the viewport height (src 2153). Text colour doesn't change with it.
- **Measured worst cases:**
  - 390×844: the stat numbers drop to 1.0:1 at y≈2681, and the stat labels to about 1.1:1 at y≈2532.
  - 1200×609: the service names drop to 1.05:1 at y≈6801.
  - "DONE" and the work-card titles reach 1.0:1 after their sections unpin.
  - It happens under reduced motion too.
- **Fix:** give each section its own background so each boundary is a hard edge that moves with the content. Decide whether the fixed `.stage` and its layer loop are deleted, or kept only as the hero and CTA backdrop, so the stuck-stage fix below isn't dead code. Optionally add a designed hand-off: a brass hairline across the boundary (scaleX 0→1, E.inOut, 0.8s), so it reads like a sheet turning.
- **Also fix the stuck stage (src 2148).** After one big jump (a single scrollTo from the top to Services at 1200×609), the stage stays ink until the next scroll. Keep it dirty for about 10 frames after movement stops, and on ScrollTrigger 'refresh'.
- **Test:** a contrast sweep down the whole page in steps of a fraction of the viewport, at 1200×609, 1440×900 and 390×844, motion and reduced. Body text must be ≥4.5:1 and display type ≥3:1 against the actual pixels behind it (`elementsFromPoint` or a screenshot sample). Cover the big-jump case.

**A3. MEDIUM: reload, back-navigation and `#hash` links land in arbitrary places.**
- **Where:** src 1607–1609.
- **Measured (dist, 1440×900):**
  - Scroll to y=10000 and reload: the page lands at y=7120, in a different section, and the hero intro plays off-screen.
  - `#faq` lands at y=10014, with the FAQ 8865 px further down.
  - `#work` lands 1750 px off.
- **Cause:** ScrollTrigger sets `history.scrollRestoration='auto'` about 20 ms after the page sets `'manual'`.
- **Fix (verified in a prototype):**
  1. `ScrollTrigger.config(...)`, then `ScrollTrigger.clearScrollMemory('manual')`.
  2. After `build()` on the normal path, scroll to the hash target, or to its pin start if it is pinned, with `lenis.scrollTo(…, {immediate:true})`.
- **Test:** extend `reload` to assert `scrollY === 0`. Add a `hash` check: `#faq`'s top lands at about 0, and `#work` at its pin start.

**A4. HIGH: keyboard users can't reach the booking buttons.**
- **Where:** `autoAlpha:0` reveals leave elements `visibility:hidden` until they are scrolled into view:
  - the CTA lede, actions and info (src 2061–2064);
  - the work outro (2007–2011);
  - `calmReveals` on `.service` under reduced motion (2080–2084).
- **What happens:** Tab skips "Get a free quote", "Message on Thumbtack", "Start a project", and under reduced motion all six service links.
- **Second problem:** focusing inside the pinned work strip scrolls the clipped `.work` box itself (`scrollLeft` 2924) while the pin stays at 0, which desyncs the layout.
- **Fix:**
  - Use `opacity` rather than `autoAlpha` for anything containing links.
  - In pinned work mode, add a `focusin` handler that resets `.work.scrollLeft=0` and scrolls the page to the matching pin position: `st.start + (el.offsetLeft + el.offsetWidth/2 − innerWidth/2) / dist() × (st.end − st.start)`.
- **Test:** a new `keyboard` check. Tab through every `a, button, summary` in `main`. Each must be focused once, in DOM order, inside the viewport, with `.work.scrollLeft === 0`. Run it with motion and with reduced motion, on desktop and phone.

**A5. HIGH: keyboard focus is invisible in the mobile menu.**
- **Where:** src 81 and 191–194. The brass outline sits on the brass menu (1.0:1), and `li{overflow:hidden}` clips it. The "Close" button has the same problem.
- **Fix:**
  - `.menu :focus-visible, .menu-open .header :focus-visible, [data-theme=brass] :focus-visible { outline-color: var(--ink) }`.
  - `.menu__list a:focus-visible { outline-offset:-4px }`.
  - Use `--brass-deep` for focus rings on bone bands, where brass on bone is 1.95:1.
- **Test:** for every focusable element, the outline must reach at least 3:1 against the band behind it.

**A6. MEDIUM: the header vanishes over bone sections when the CDN is blocked or JS is off.**
- **Where:** src 172–174 and 99–100. Bone text sits on bone at 1.0:1.
- **Fix:** `html:not(.js) .header{position:absolute}`, or give it an ink background.
- **Test:** extend `fallbackFailures` to cover `.header a`, judging against the pixels actually under each element.

**A7. MEDIUM: screen readers get garbled headings and an unnamed intro paragraph.**
- **Where:** SplitText builds `aria-label` from `textContent`, which drops `<br>`. So "What webuild", "From flat-packto finished.", "Real rooms.Real jobs." and "Straightanswers" become the names of the headings and landmarks (src 1677–1701; markup at 885, 1192, 1327, 1460).
- **Also:** the intro `<p>` (844) gets an `aria-label` while its words are aria-hidden. ARIA prohibits naming a paragraph, so many screen readers read nothing there.
- **Fix:** put a space before each `<br>`, or label from `innerText`. Use SplitText `aria:'none'` for the word-scrub paragraph.
- **More accessibility fixes:**
  - The SVG drawing's name is over 400 characters (`aria-labelledby="asm-t asm-d"`, src 901). Use `aria-describedby` for the description.
  - The reviews heading reads only "Rated 4.8 out of 5". Add "Reviews".
  - Under reduced motion, still stop `faqIn`, the header slide and the service hover shifts. Add them to the reduced-motion block around src 678.
- **Test:** every heading's accessible name equals its normalised `innerText` (use ariaSnapshot), and no `<p>` has `aria-label`.

**A8. MEDIUM: the desktop work pin makes Cumulative Layout Shift about 4.**
- **Where:** src 430, `.work{overflow:hidden}`.
- **Measured:** 3.98 at 1440×900 and 2.02 at 1200×609.
- **Fix (verified):** inside the ≥900px block, `.motion-ok .work{overflow:visible; clip-path:inset(0)}`. That gives CLS 0.13, and the `images` and `blueprint` checks still pass.
- **Also:** the web-font swap adds CLS 0.121 on desktop. Keep the hero and header hidden until `prepHero`, or add metric-matched fallback `@font-face` rules.
- **Test:** a perf check: summed layout shift over a scripted full scroll stays below 0.1.

**A9. MEDIUM: a slow Google Fonts stylesheet leaves the page blank.**
- **Where:** src 15. Delaying the CSS by 8 s puts first paint at 8.2 s, because the head failsafe sits after the render-blocking link.
- **Fix:** load the stylesheet without blocking: `media="print"` switched to `all` on load, plus a `<noscript>` link. Do the switch from an inline `<script>`, as the existing head script does, not with an `onload=` attribute, because the viewer's script policy for inline handlers is unknown. Keep the `fonts.ready` race.
- **Test:** a `slowfonts` check: CSS delayed 8 s, first paint under 1 s.

**A10. MEDIUM: on phones, the work carousel opens flush against the screen edge.**
- **Where:** src 431 and 433. Mandatory snap sets `scrollLeft=20`, so "REAL ROOMS." touches the edge. At 844×390 the first view is an empty panel.
- **Fix:** `scroll-padding-inline:var(--margin)` on `.work__track`, plus the layout upgrade in D9.

**A11. MEDIUM: the brass "BOOK" cursor disc covers button labels.**
- **What happens:** "GET A FR…" is unreadable. The cause is `data-cursor="Book"` on `.btn` and `.service__link` (src 720, 779, 1199–1249, 1379, 1503), with the ring sized at src 147 and scaled 2.1 by the tween at src ~2213 (the `if (labelled)` block).
- **Fix:** no cursor label on buttons or service rows, and the ring shrunk to 0.6 there. Keep labels for the work track only. This also removes the "Book" versus "Get a quote" vocabulary clash.

**A12. MEDIUM: a dead stretch of empty scroll before the CTA.**
- **What happens:** about 330 px of empty bone, then the brass floods in at once (src 2052; the circle clip starts below the screen and E.inOut jumps it from 29% to 127%).
- **Fix:** a top-down `inset(0 0 100% 0)` → `inset(0)` wipe with E.out, from 'top 100%' to 'top 35%'.

**A13. MEDIUM: the hero trust row is below the fold in the app viewer.**
- **What happens:** "4.8 · 29 reviews · Top Pro · Hired 46×" starts at 614 px at 1200×609, and at 673 px at 375×667.
- **Fix:** `@media (max-height:700px)` sets the title to about 23svh and padding-top to 4.5rem.
- **Test:** the `.hero__foot` bottom is at or above innerHeight.

**A14. Smaller bugs:**
- **Menu stuck after rotation.** If the menu is open when the screen rotates to ≥900 px, it stays open with no close button and the page is inert (src 2249–2274). Call `closeMenu()` when `(min-width:900px)` starts matching.
- **Toggling reduced motion live breaks the work section** (src 1603–1613 decide once, while the matchMedia block at 2306 re-runs). Reload when the `prefers-reduced-motion` query changes, or move the decision into the matchMedia context.
- **Without JS, every `data-dup` image stays as the 1×1 gif:** about 15 uses, including process step 4 and four work photos. For example, `tt-570487230627758091.webp` appears 6 times. The only working fix is reordering, so that each file's first use in page order is one that is visible without JS. `<noscript>` copies don't help: build.py rewrites those `<img>` tags into `data-dup` placeholders too. Also make "Back to top" (src 1538) an `<a href="#top">`, so it works without JS.
- **The badge rotation writes a style every frame forever, even off-screen** (src 2121 and 2146). Gate it on the hero being visible. D1 replaces the badge anyway.
- **`build()` is one 842 ms long task at 6× CPU throttling,** which freezes the loader counter. Yield between steps with `await new Promise(requestAnimationFrame)`.
- **The assembly timeline is hard-wired to 11 flights** (src 1863–1900): the times, marks and swaps are literals. The pulls flight already ends at 7.48, after the dimensions start at 7.4. Derive every time from the flight loop. If the `hinges` key is missing, throw, so the page falls back to static.
- **The grain layer is 2× the viewport in each direction** (src 103–111). On iPhone that could be about 47 MB of raster at 3× density. Disable it on `(pointer:coarse)`, or shrink it to the viewport plus one tile.
- **The "Back to top" arrow reads as ↗** (src 557). Rotate it −90°.
- **Tap targets in the mobile menu.**
  - The menu's only quote link (`.menu__foot`, src 735) is 18 px tall: make it a 56 px brass button.
  - The footer links are 23 px tall and the menu button is 37 px: give each a 44 px hit area.
- **build.py lets broken references through.** It accepts relative CSS `url(img/…)` and unquoted `src=` silently, and both would break in the viewer. Fail the build on either.
- **The `console` check ignores `console.warn`,** so GSAP "target not found" warnings pass. Fail on those too.

**A15. Resilience and SEO quick wins.**
- **SRI.** Add `crossorigin="anonymous"` and SRI to the five CDN scripts. These hashes were verified at 19f83ef:
  - gsap.min.js `sha384-3vCAhD+a3BOliP3QqjQINn6ZWiZxoqu0WFxX5ZQZgqekDZuSb1mJBrrLMmu94H8f`
  - ScrollTrigger.min.js `sha384-H2WL1iy/jKQQ7MTHU2hskZKNHTYWWD/KgKE1vCNnaWY8An2ESTh23KN/fTp8XS3j`
  - SplitText.min.js `sha384-e98MX/fxZrUXA/6T+aCptryLfHgR2FpEmWxDbbPloHT0Qg79dEXKdLJ/iwD2lzxs`
  - CustomEase.min.js `sha384-++5sT9DVSABtc1XZtcb93Mq1PG0sp9qyiFZKq393rPM85QHjGHCtFM3Yr2f1QOk0`
  - lenis.min.js `sha384-z+kih++H4MusvnV4RVSUxpzFn/GVoeNl+dnM4RUkmy8lIBvvB4E1q9sINYhS9Bcj`

  Re-verify them before committing. If a hash fails, the page falls back to the static version, which is safe.
- **JSON-LD** (src 24–36):
  - Remove `aggregateRating`. It aggregates another site's ratings, so Google treats it as ineligible and self-serving.
  - Add `telephone: "+1-707-849-7077"`; `openingHoursSpecification` for Monday to Sunday, 08:00–22:00; `areaServed` as an AdministrativeArea "Franklin County, Ohio" plus a City entry for each `TOWNS` name; `priceRange: "$$"` (V12); `paymentAccepted: "Cash, Credit Card, Check, PayPal, Venmo, Zelle"`; and `hasOfferCatalog` with the four Thumbtack services (Furniture Assembly, Custom Furniture Building, Play Equipment Construction and Assembly, Cabinet Installation) plus repairs and finish carpentry.
- **Share previews.** Add `og:title`, `og:description`, `og:type` and the `twitter:card` tags now. Once the site is hosted, add `url`, an image, a canonical link, `og:image` and an apple-touch icon; scrapers reject data: URIs for these.
- **Test:** the JSON-LD parses, and it contains no aggregateRating.

### Phase B: the owner's three chosen upgrades

Do these in this order. Prototypes of B1–B4 were built and measured on a copy at 19f83ef, so the designs below are proven.

**B1. Shrink the two tall Thumbtack photos.**
- **Which photos:** `tt-594572736190496772` and `tt-594572738206908417` are 956×2048. The largest box they fill is a 487×698 CSS px work card.
- **Change in `tools/images.py`:**
  - add `TT_MAX_HEIGHT=1500`;
  - add a per-photo max height to `PHOTOS`. It is a `dict[str, tuple[str,int]]` at l.44–49, so the type annotation and the `(url, width)` unpack in `fetch_all` (l.64) must change too;
  - give `encode(…, max_height=None)` a mode that fits both limits (l.51), and have `fetch_all` pass it (l.61);
  - update those images' width/height attributes to 700/1500.
- **Don't use a global cap:** it would also shrink the 1600×1747 hero.
- **Measured:** 141,992 B → 74,890 B and 318,274 B → 194,738 B. The built page goes from 1,919,958 to **1,665,774 B**. The blueprints regenerate byte-identical.
- **Test:** the unit tests, plus the `images`, `blueprint` and `size` checks.

**B2. The process steps must not cross the progress row (was R19).**
- **Where:** src 1919. The incoming step rises from `yPercent:35`.
- **Measured** by sampling `tl.progress()` 400 times: it intrudes up to 30.7 px at 5% opacity, 19.3 px above 25% opacity, and 6.4 px above 50%. That is 72–122 px of scroll per step change. At 375×667 the intrusion is 15.9 px.
- **Fix:** `yPercent:35` → `12`. That gives 0 px everywhere; 16 still intrudes 3–5 px.
- **Test:** a new `processsweep` check at desktop and phone sizes. At 400 timeline samples, no step title or body with opacity >0.05 may extend more than 2 px past the `.process__progress` top, or overlap `.process__count` or `.process__head`.

**B3. A moving loading screen, plus a hard 10 s cap on the loader (was R12 and R16).**

The problem today:
- On a slow connection the counter shows "000" from about 0.2 s until the scripts land.
- Scripts arriving at 5.3–5.7 s with slow fonts and hero image keep the loader up until **12.8–13.2 s**. Even a 3.0 s arrival gives 10.84 s.
- The engineering audit found that on slow 4G (1.6 Mbps, 150 ms) **most of the wait is downloading the 1.9 MB HTML itself** (finished at 10.3 s). The page content paints at 448 ms underneath the loader.

Design (prototyped and measured):
1. **A CSS tape animation from first paint.**
   - `@keyframes tape{to{transform:scaleX(.6)}}`, with `.js .loader__fill{animation:tape 8s var(--ease-out) both}`.
   - It is compositor-only, so it moves even while the main thread is busy.
   - Under reduced motion, use `animation-timing-function:steps(8,end)`.
2. **A tiny `<head>` script, placed after the `window.ezFallback` timer** (src ~21). It must be in the head because of the dedupe contract.
   - Each rAF, it reads the fill's computed scaleX, writes the three counter digits and stores `window.ezCount`.
   - It stops when `ezCount===false`, when `js` is removed, or when the fill is disconnected.
3. **Hand-off in the page script** (src ~2337), all in the same task, so there is no jump:
   - `fromTape = late ? 0 : ezCount`, then set `ezCount=false`;
   - `fill.style.animation='none'` and `gsap.set(fill,{scaleX:fromTape/100})`;
   - the counter starts at `fromTape`, and the first run goes to 86 with duration `max(.5, 1.6*(86-fromTape)/86)`.
   - The counter never goes backwards.
4. **A hard cap for R16** (src ~2357 and ~2381):
   - `DEADLINE=10000`, `EXIT = reduce ? 900 : 2500`, `BUILD=500`.
   - `budget = max(0, DEADLINE−EXIT−BUILD−performance.now())`.
   - The font and hero race uses `wait(min(5000, budget))`, with the minimum wait clamped to the budget.
   - The failsafe becomes `setTimeout(finish, max(0, DEADLINE−now))`.
   - Derive the head failsafe (src ~21) from the same DEADLINE value, so the loader removal and the `js` class removal don't race.
   - Re-run `slowassets` after phase C and D photos are added, because the HTML download grows again.
   - Time-scale the exit timeline if less than EXIT remains.
   - Measured result: the loader is gone at 9.31–9.33 s in every normal-path case, including reduced motion.
5. **Evaluate, and record a ruling:** should the head failsafe and the 6 s "late" threshold drop to about 3 s, since the HTML download dominates? Measure on simulated slow 4G and choose whatever gets readable content soonest without breaking the intro on normal connections.

Measured timelines with the prototype:
| Case | Result |
|---|---|
| Fast | Unchanged: counter reaches 100 by 2.4 s, loader gone at 4.2 s |
| CDN at 5.3 s, slow fonts and hero | Counter 007 at 0.4 s → 060 at 5.2 s, hand-off to 100, gone at 9.33 s |
| CDN held 20 s | Counter holds at 060, and the 10.0 s fallback hides the loader |

Tests:
- **Extend `slowcdn`.** Sample the digits, fill scaleX and loader state every 100 ms up to 11 s. Assert:
  - the counter is at least 020 by 1.5 s;
  - it never decreases;
  - it is at most 060 before the scripts arrive;
  - the loader is hidden by 10.1 s;
  - under reduced motion there are at most 8 distinct values.
- **Add a `slowassets` check.** Harness options `slowFonts` (route fonts.gstatic.com) and `slowHero` (src only). Runs: CDN at 5300 ms and at 5700 ms, each with fonts and hero held 20 s. Assert:
  - the loader is gone by 10,250 ms;
  - pins exist;
  - the h1 is visible;
  - no console errors.
- **Fast-path assertion:** the loader is gone by 4.6 s.
- **In dist:** the first body `<script>` is still the copy script.

**B4. Readable drawing labels at every desktop size (was R18).**
- **Measured today:** 8.3 px at 1024×768 and 9.7 px at 1200×800, and 8.4–8.8 px on phones. In the exploded state, callout C is crossed by the top panel's back edge at every desktop size.
- **Design:**
  1. A ResizeObserver on `.assembly__svg` sets `--tag = max(16, target / getScreenCTM().a)` in user units. The target is 11.5 px at ≥900 px wide and 8.5 px below. Don't hard-code 30 for phones: that made the 844×390 tags 19 px.
  2. CSS: `.assembly__svg[style*="--tag"] :is(.callout,.dim){font-size:var(--tag)}`. Keep the current rules at src 398/575/669 as the no-JS fallback.
  3. In the generator: `RING_EM=0.82` for the `<circle r>` (around l.461) and for the leader ends in `callout_geom` (l.412). Emit it as `ASSEMBLY_RING` and use it in `place()`. Move `CALLOUT_X["top"]` (l.209) from (−40,−40) to (−40,−60).
- **Measured with the prototype:**
  - tags are at least 11.5 px at all five desktop viewports;
  - no letter is crossed by a model line;
  - no ring/ring, ring/leader or ring/dimension collisions;
  - rings stay inside the frame;
  - on phones, the letters crossed by lines go from five (A, C, D, E, K) to one (E).
- **Tests:**
  - Run `assemblyLabels(page, tag, 11)` at every desktop viewport, not only 1200×609 (check.js ~l.640). Do it pinned at p=0.02 and in the reduced-motion static layout.
  - Add an `assemblyCollisions` helper, run at p=0.18 and at each flight start. It asserts:
    - ring gaps of at least 2 px;
    - no leader within r of another ring's centre;
    - no ring touching a dimension label;
    - every ring inside the frame;
    - no visible model line within 0.62·r of a tag centre.

**B5. A real 3D sideboard build for desktop, including the Claude app's desktop window; phones keep the line drawing.**

The investigation found:
- **Three.js 0.187.0 is ESM-only:** there is no UMD build, and `three.module.min.js` imports an unminified core.
  - Use the single bundled file `https://cdn.jsdelivr.net/npm/three@0.187.0/+esm`: 753,603 B raw, about 157 KB with Brotli.
  - Add the fat-line addons via `+esm` (`examples/jsm/lines/LineSegments2.js`, `LineMaterial.js`, `LineSegmentsGeometry.js`), about 9 KB with Brotli. They share the single Three instance.
  - jsDelivr serves them with CORS and immutable caching. `+esm` is generated on the fly, so SRI isn't possible: pin the exact version.
  - The prototype loaded them through a dynamic `import()` in about 0.25 s.
- **Headless Chromium here supports WebGL2 through SwiftShader,** so tests can run the 3D path when forced. But it renders at about 89 ms per frame, so production must reject software renderers.
- **The generator is already 3D.** `assembly_drawing.py` models everything in inches with `box()` (l.55) and `cylinder()` (l.72) and projects with `proj()`. It has 36 primitives, 30 polylines, `INCH_EXPLODE` (l.187), `FLIGHTS` (l.194) and callout anchors in inches.
  - The prototype exported these to JSON (about 3 KB if arches and holes are emitted as parameters).
  - It rebuilt the scene in Three.js with a "parity camera": the SVG's oblique projection as a custom projectionMatrix. The result matched the SVG within 1 px for 100% of line pixels, in both directions. Depth testing reproduced the hidden-line removal exactly.
  - **Gotcha:** the generator's axes are left-handed. Map z→−z, or the model renders mirrored.
- **Camera hand-off:** lerp oblique→perspective clip matrices only after scaling the perspective matrix so w=1 at the model's centre. Otherwise the motion is front-loaded.

Design:
- **Gate: load 3D only when every one of these holds.**
  - No iframe check. The owner wants 3D inside the Claude app's desktop window too (V10); that frame is about 1200×609.
  - `(min-width:1024px) and (min-height:500px) and (hover:hover) and (pointer:fine)`. 500 px matches where the pins already run, since `max-height:499px` gets no pins.
  - Motion is allowed, and neither `saveData` nor 2g is set.
  - `deviceMemory ≥ 4` where reported, and `hardwareConcurrency ≥ 4`.
  - A WebGL2 context with `failIfMajorPerformanceCaveat` succeeds, and the unmasked renderer doesn't match `/swiftshader|llvmpipe|software|basic render/i`.
- **Overrides:** `?3d=off`, `?3d=force` and `window.EZ_FORCE_3D`, for the owner and for tests.
- **Failure handling:** a failed import or context, or a `webglcontextlost` event, keeps the SVG and logs `console.warn`, never an error.
- **Load path:**
  - After the intro, `import()` three plus the addons.
  - The SVG stays as the base layer. The canvas `.assembly__gl` is aria-hidden and sits inside `.assembly__frame`.
  - Swap to it only while the pin is inactive, by fading the canvas in and setting `.assembly--gl .part{opacity:0}`.
- **One timeline.**
  - `assembly()` keeps its single ScrollTrigger (pin, scrub 1, refreshPriority 3, same end).
  - Add tweens of a plain object `G` (`draw`, per-flight `left`, `solid`, `cam`, `dims`, `hinge`) at the same timeline positions. `onUpdate` calls `gl?.render(G)`.
  - Nothing is rebuilt or refreshed when 3D arrives.
  - Callout and dimension labels stay SVG text, positioned by projecting the inch anchors each render (reuse `place()`).
- **Choreography,** keeping the counter marks at 1.85, 6.05 and 8.3:
  - **PARTS, 0–1.85.** Start in the parity camera, identical to the SVG. Brass edges draw in using LineMaterial dashes, in the generator's `pen_tour` order. From 1.0 the camera lifts into a three-quarter perspective.
  - **FRAME, 1.95–6.05.** The flights keep their current times and eases (0.42 long, 0.48 apart, E.inOut). Each part solidifies as it lands (`solid = 1 − left`), and the hidden-line ghosts (depth Greater, 24% opacity) fade out. Cam discs turn 180° as they lock. The camera orbits about −30° to −18° in yaw and dollies in 8%.
  - **DOORS, 6.1–7.48.** Today the hinges fly at 6.1, the doors at 6.58 and the pulls at 7.06, ending at 7.48 after the dimensions start at 7.4; A14 fixes that overlap. The hinges arrive, the doors fly home, swing open about 25° on their hinge lines to show the hinge cups, then close. The pulls arrive.
  - **DONE, 7.4–9.4.** The 3D dimensions draw. The camera settles on a frontal pose that matches the photo. The existing clip wipe brings the photo in, and the canvas fades to 0.12.
- **Materials:** no textures and no post-processing.
  - black lacquer MeshStandard: base colour about #141210, roughness about 0.35, metalness 0, with per-part opacity. The owner chose black to match the photographed sideboard (V10). The assembly section is ink (#0D0C0A), so a warm key light from the upper left and a faint rim light must make the top and left faces read clearly against it;
  - the brass edges stay at 0.6 opacity in the finished state, so the black model's silhouette always reads on ink;
  - brass hardware with metalness about 0.5;
  - brass LineMaterial edges at 1.5 CSS px;
  - a transparent canvas, so the CSS grid shows through;
  - an optional contact shadow from a CanvasTexture.
- **Budgets:**
  - at most 60 draw calls (merging per part gives about 36) and at most 20k triangles;
  - DPR capped at 1.5;
  - render on demand only, with no idle loop and nothing rendered outside the pin;
  - a watchdog on the first 30 frames: median over 16 ms drops DPR to 1, and over 22 ms disposes the scene and falls back to the SVG;
  - dispose everything on matchMedia teardown.
- **Accessibility:** the SVG keeps `role="img"`, its title and its description.
- **Files to change:**
  - `tools/assembly_drawing.py`: `box()` and `cylinder()` record their parameters, and the arch and circle lines carry parametric specs. A new `model_data()` writes `ASSEMBLY_MODEL` (prims, lines, inch explode, flights, anchors, dims, pen order) and `ASSEMBLY_PROJ` between new `// assembly-model:start/end` markers.
  - `src/index.html`: the CSS, `want3D()`, the `G` tweens, and a new `assemblyGL()` exposing `render`, `project`, `dispose` and `window.__ez3d`.
  - The tests, and the README (document the query flags).
- **Tests:**
  - **Python:** the projected per-part bounding boxes equal the SVG part paths within 0.15 units, and a "model block is current" test.
  - **A new `assembly3d` check,** at 1440×900 and 1024×768, forced via an init script, at DPR 1:
    - a canvas exists and the SVG model is hidden, while its title and description remain;
    - at p=0.02, `__ez3d.project(anchor)` matches the SVG anchors within 1 unit;
    - the overlap and one-caption assertions hold at p=0.15, 0.5 and 0.85;
    - at p=0.999, the photo is visible, canvas opacity is at most 0.2 and the counter reads 04/04;
    - there are zero renders during 1 s idle or with `#work` in view;
    - only allowed hosts are contacted, and there are no console errors;
    - the same page inside a 1200×609 iframe with `?3d=force` also runs 3D, which proves the Claude app path;
    - at p=0.999, brass edge pixels along the model's silhouette reach at least 3:1 against the ink behind them.
  - **A new `assembly3dfallback` check,** which must stay on the SVG path in each of these cases:
    - default headless, where SwiftShader is rejected;
    - the page inside a 1200×609 iframe without a force flag (SwiftShader is rejected there too);
    - 390×844;
    - reduced motion;
    - forced 3D with three blocked.
- **Alternatives considered and rejected:** hand-written WebGL2 (about 15 KB more code to own); OGL or twgl (no fat lines); CSS 3D panels (fragile in Safari); video or image sequences (blocked by the budget and the CSP); Spline or model-viewer (they need hosts outside the allow-list).
- **Risk:** desktop Safari is untested, and so is the Claude app's desktop window: this sandbox has no GPU, and a dynamic `import()` from inside the app's frame can't be verified here. A failed import is an ordinary fallback (`console.warn`, the SVG stays). The owner checks the app on their own computer.

### Phase C: turn visitors into booked jobs

Build in this order. Values come from the config block in §2. Anything whose value is `null` stays hidden, and no UI may show a placeholder for it.

**C1. A single config block at the top of the page script,** exactly as in §2 ("Exact values for the config block").
- Everything that shows a phone number, hours, prices, towns, the guarantee, credentials or a Thumbtack link reads it from there.
- The no-JS fallback text lives in the markup. A unit test compares that markup against the config values, so the two can't drift.
- Document the block in the README.

**C2. Direct contact and a sticky mobile bar.**
- On phones (≤899 px), a fixed bottom bar: "Text photos" (sms) first, then "Call" (tel) (V4). It is 52 px tall, inset 12 px, and in thumb reach.
- It appears once the hero's call to action leaves the screen: opacity plus y, E.out, 0.6 s, or opacity only under reduced motion. It hides over the CTA section and footer, while the menu is open, and while the Assembly or Process pin is active (V20), so it never sits over the two signature sections. Elsewhere, content scrolls past under it, as with any sticky bar.
- Desktop: show "(707) 849-7077" as a link in the header beside "Get a quote", and in the CTA section. Put tel and sms links in the CTA and the footer. No email (V5).
- Fix the dead promises:
  - The FAQ aside (src 1461) says "Send it over on Thumbtack — I usually reply the same day." It becomes "Text it to (707) 849-7077", with the sms link, and Thumbtack as the secondary link. The same-day promise comes out (V13).
  - Process step 01 (src 1276) says "Snap a photo…" with no number. Add the number as an sms link.
- tel: and sms: links may be blocked inside the Claude app's frame. The C3 "Didn't open?" panel covers the bar as well as Box Count.
- **Test:** at 390×844 and 375×667, with motion and with reduced motion: the bar shows in the intro, Services, Box Count, Work, Reviews and FAQ; it is hidden while either pin is active (motion only, since reduced motion has no pins), over the CTA and footer, and while the menu is open; the last FAQ item can be scrolled fully clear of it; and its links have the right href.

**C3. "Box Count": the job builder.** This one feature serves both uniqueness and conversion.
- **Placement:** a new section between Services and Process. It also opens as a sheet from the sticky bar and from each service row, with `data-service` preselected. Today all six rows just link to #contact, so the choice is lost.
- **Fields:**
  1. **Service chips:** Furniture assembly, Cabinet installation, Cabinet assembly (RTA), Outdoor & playset, Repair, Custom/trim, Other.
  2. **Details, per service:**
     - **Furniture:** item steppers (Dresser, Bed, Wardrobe/PAX frame, Desk, Bookcase, Crib, Table, Chair, Other); the store (IKEA, Wayfair, Amazon, Target, Costco, Other); an optional model or link; and "Anchor to wall?" (Yes / No / Not sure).
     - **Cabinets:** count band (1–5, 6–10, 11–15, 16–20, 21+); type (wall, base, both or tall); boxed flat-pack (RTA) or already assembled; room; and "remove old cabinets?".
     - **Outdoor & playset:** steppers for patio pieces, gazebo, and swing set or playset.
     - **Repair:** what is broken, and how many.
  3. **ZIP:** checked against `FRANKLIN_ZIPS`. Outside it: "Outside Franklin County? Text me; a travel charge may apply." (V6).
  4. **When:** ASAP / this week / next week / flexible, plus weekday or weekend, plus morning, afternoon or evening (the owner works 8 am–10 pm every day).
  5. **Name** (optional) and preferred reply: text or call. Email appears only if `CONTACT.email` is set.
  6. **Notes.**
- **The result is laid out in the site's own drawing-set style:** a parts list with lettered lines, the price range, and the "what raises the price" line in the owner's words (§2). No time estimate, visit count or day bar (V17).
  - Prices follow V18 and V19, labelled with `PRICES.label`: "Typical range. Final price after photos."
  - Lines that `PRICES` doesn't cover read "Priced from photos". If any line is priced from photos, the total reads "$X–$Y + items priced from photos".
  - Worked examples, also the test fixtures: 2 dressers + 1 bed = $225–$450. 1 PAX frame = $120–$250. 1 bookcase = $75–$150. Cabinets 6–10, boxed flat-pack = $690–$2,100 (6 × $115 to 10 × $210). Cabinets 21+, assembled = "from $1,680". Cabinet assembly (RTA) only, 1–5 boxes = $75–$300, because 1 × $35 is under the $75 minimum.
- **It composes an editable message.** Example:
  ```
  Hi Elab, quote request from your website.
  Job: Furniture assembly
  Items: 1 × wardrobe (IKEA PAX), 2 × nightstand
  Anchor to wall: yes
  ZIP: 43068 · When: this week, weekend morning
  Name: Dana · Reply by text
  I'll attach photos of the boxes/instructions here.
  ```
- **Buttons:**
  - "Text it to Elab": `sms:+17078497077` with `&body=` on iOS and `?body=` on Android, `encodeURIComponent`. Must be tested on a real phone by the owner.
  - "Call (707) 849-7077": `tel:+17078497077`.
  - "Copy message": `navigator.clipboard`, falling back to `select()`.
  - "Prefer Thumbtack? ↗": the per-service URL, falling back to `THUMBTACK.cabinets`.
  - No email button while `CONTACT.email` is `null` (V5).
- **Fallbacks:**
  - If the page doesn't lose focus within about 1.2 s of tapping Text or Call, show a "Didn't open?" panel with the number and the message as selectable text. Scheme links and the clipboard may be blocked inside the Claude app's frame.
  - On desktop (`pointer:fine`), hide "Text" and show a QR code of the sms link, so the visitor can send it from their phone. Generate it inline, or with a small QR library from cdn.jsdelivr.net.
  - Without JS, plain tel and sms links remain.
  - Once the site is hosted, offer `navigator.share({files,text})` so visitors can attach photos.
- **Accessibility:** stepper `<button>`s of at least 44 px, an `<output aria-live="polite">`, and full keyboard use.
- **Tests:**
  - each worked example above gives that range and the matching message text;
  - a keyboard-only pass;
  - no requests to outside hosts;
  - no overflow at 375 px;
  - reduced motion;
  - no email UI anywhere while `CONTACT.email` is `null`, and no price text anywhere if `PRICES` is set to `null` in a test.

**C4. One primary action in the CTA section.**
- Today both buttons go to the same Thumbtack URL (src 1503–1504).
- Make "Price my job" the main 64 px button (it opens C3). Under it: "or text (707) 849-7077" as an sms link, and "Request on Thumbtack ↗" as a text link.
- The header and hero "Get a quote" buttons open C3 too. Fix the vocabulary to match.

**C5. FAQ expansion. Every answer comes from §2 (V15).**
- **How do you price?** The owner's pricing text (already at src 1466), followed by the `PRICES` ranges with `PRICES.label`.
- **How does it work?** The owner's process text.
- **Is there a guarantee?** `GUARANTEE`.
- **What are your hours?** "Every day, 8 am to 10 pm."
- **Where do you work?** Franklin County, the `TOWNS` list, and V6's travel wording. Replaces the town list at src 1486.
- **How can I pay?** "Cash, card, check, PayPal, Venmo or Zelle. Landlords and property managers can get an invoice."
- **Do you assemble flat-pack cabinets?** Yes: the owner's About lists cabinet assembly.
- **What if a part arrived damaged?** Only what a review supports: Stephanie H. says he "caught parts that were damaged". For example: "I check parts as I go and tell you if anything arrived damaged, before it goes in."
- **Are you insured? Can you handle plumbing or electrical disconnects?** "Yes, I'm insured. I'm also licensed for plumbing and electrical disconnects." (V3, confirmed.)
- Left out until the owner answers them: cancellation, whether you need to be home, booking lead time, hauling away old cabinets.

**C6. Proof and trust.**
- **"Meet your installer"** goes in the intro section, without a headshot for now (V16). Two lines from the owner's About and Process text: five years of hands-on furniture assembly and cabinet installation; arrives on time with the tools, and leaves it clean and properly installed.
- **The guarantee line** (`GUARANTEE`) goes near the CTA and at the foot of the hero.
- **Credentials:** "Background-checked", "Insured" and "Licensed for plumbing and electrical disconnects" (V3, confirmed), in one line near the guarantee.
- **A "Landlords & property managers" block** goes after Services: turnovers, multiple units, invoices, residential and commercial (the Thumbtack profile lists both). Lockbox access is left out (V15).
- **Reviews block:**
  - a job-detail line per review (§2);
  - Judy's and Cynthia's longer excerpts (§2);
  - "as of December 2026" on Top Pro, 46 hires and 29 reviews (V8).
- **Team copy (V2).** The intro paragraph at src 869 becomes: "I'm Elab. I build and hang kitchen cabinets, bring tired ones back to life, assemble anything that ships in a box, and handle the finish carpentry that makes it all look intentional. Bigger jobs, I bring my crew of three. Based in Reynoldsburg, background-checked, five years on the tools." Elsewhere, "we" becomes "I" wherever it means Elab.

**C7. "Their words, their room."**
- Pin Lori R.'s review onto the "Fire-table sectional" work card ("Deck · 5-piece outdoor set"): a `<blockquote>` in the figcaption (src 1332–1375). It shows after the wipe ends on desktop, and under the card on phones. The owner confirmed this pair; there are no others yet.
- Gallery and testimony are usually separate sections, so pairing them is rare.
- **Test:** a fixture of confirmed pairs (one, for now), checked against each card's text.

**C8. Copy fixes.** All are approved by §2.

| src line | Today | v3 |
|---|---|---|
| 6 (title) | "EZ Cabinet Assembly & Installation — Reynoldsburg, Ohio" | "Cabinet Installation & Furniture Assembly in Reynoldsburg & Columbus, OH \| EZ Cabinet" (V11) |
| 7 (meta description) | "…in Reynoldsburg and greater Columbus, Ohio…" | "…in Reynoldsburg, Columbus and all of Franklin County, Ohio…" |
| 737, 1508 | "7 days a week" / "7 days a week, by appointment" | "Every day, 8 am–10 pm" |
| 757 | "Reynoldsburg, Ohio & greater Columbus" | "Reynoldsburg, Ohio & all of Franklin County" |
| 786 | "Top Pro on Thumbtack" | "Top Pro on Thumbtack, as of December 2026" (V8) |
| 856 | caption meta "Columbus, OH" | "Real EZ job" (V7) |
| 865 | caption meta "Always on the truck" | dropped (V7) |
| 869 | "EZ is a small, background-checked crew of three…" | the V2 paragraph (C6) |
| 1181 | caption meta "Reynoldsburg, OH" | "Real EZ job" (V7) |
| 1193 | "…Pick a service and I'll quote it straight." | "Tap a service, send a couple of photos, and I'll text back a straight price." |
| 1328 | "…shot on site minutes before the owners moved their things back in." | "Every photo here is a real EZ job, the same ones on my Thumbtack profile." (V7) |
| 1379 | "Start a project" | "Price my job" |
| 1461 | "Send it over on Thumbtack — I usually reply the same day." | C2's text (V13) |
| 1486 | the greater-Columbus town list and the old payment list | C5's "Where do you work?" and "How can I pay?" answers |
| 1501 | "…Free estimate, usually back to you the same day." | "Tell me what you've got: boxes, blueprints, or a drawer that won't close. Send 2–3 photos and your ZIP for a free estimate." (V13) |
| 1507, 1535 | "Reynoldsburg & greater Columbus" / "Serving greater Columbus" | "Franklin County, Ohio" / "Serving all of Franklin County" |
| 1509 | "Cash · PayPal · Venmo · Zelle" | "Cash · Card · Check · PayPal · Venmo · Zelle" |

### Phase D: make it one of a kind, and make it look better

**Research finding.** The site's own assets are what's distinctive:
- the exploded sideboard with lettered parts, cam locks and dimensions, which ends on a real photo;
- the tape-measure loader in inches ("Measure twice / Build once");
- the specific, funny first-person voice ("bag of mystery screws", "ride out an Ohio winter", "every door closes like it means it");
- real phone photos beside real reviews;
- the brass-on-walnut palette.

Much of the rest is now sold as ready-made template components:
- the skewing velocity marquee;
- the 000→100 counter loader;
- the ring cursor with labels and magnetic buttons;
- animated grain;
- the rotating "Precision · Quality · Craftsmanship" badge (boilerplate words any trade could use);
- split-letter giant hero type;
- the word-by-word fade with an inline image pill;
- count-up stats;
- the circle-clip CTA;
- the giant footer wordmark;
- the hover-follow services list;
- the horizontal gallery with outline ghost text;
- even the blueprint-to-photo wipe, now a paid Framer component and template.

The goal is to make the site say *this* business: replace or retool the generic devices, and amplify the distinctive ones. Ideas, roughly by value:

**D1. Replace the rotating badge with a signature tool motif.**
- **"Dead level":** a brass spirit-level vial next to the logo. The bubble drifts with scroll speed, read from the existing frame ticker (src 2128–2146), and settles dead centre when you stop. Hovering the quote button centres it too.
  - It echoes the hero's promise "Cabinets hung dead level" (src 777).
  - A roughly 1 KB SVG, aria-hidden, static under reduced motion.
- **Alternatively, or as well: Ohio swallowtail tags.** Ohio's flag is the only non-rectangular US state flag. Use its swallowtail notch, via a WebKit-safe `clip-path` polygon, for the FIG. tags, the estimate tags and a "Built in Ohio" tag.
- **Test:** after 1 s idle the bubble's translateX is about 0, and it is non-zero while scrolling.

**D2. "Zero leftover screws."** The universal flat-pack joke as a page-long motif.
- A small hardware-bag tag reads "LEFT OVER: 12". It empties as each part flies home in the assembly section, and as the sections pass.
- It reaches "0 left over" at the CTA. One lone screw in the footer can be tapped back into the bag.
- Place it in the header on phones and bottom-left on desktop. Watch for clutter at 1200×609.
- It is aria-hidden and static under reduced motion.
- **Test:** the tag reads 0 at #contact.

**D3. "On the tools today."**
- A live line in Reynoldsburg time: `Intl.DateTimeFormat` with `timeZone: HOURS.tz`.
- From 08:00 to 21:59: "Saturday 4:12 pm in Reynoldsburg. I'm on the tools till 10 pm." From 22:00 to 07:59: "11:30 pm in Reynoldsburg. Back on at 8 am." No reply-time promise (V13).
- It goes in the hero foot, replacing the "Scroll" cue, and in the CTA hours line (src 1508). Without JS it shows plain static text: "Every day, 8 am–10 pm".
- Wording must stay "I work today", never "free today".
- **Test:** `page.clock.setFixedTime` for Sunday 16:00 ET, 23:30 ET, 07:59 and 08:00 ET, and a date that crosses daylight saving.

**D4. "Your turn": the visitor assembles it.**
- After the scroll build ends, a "Your turn" button explodes the drawing again.
- Visitors tap lettered part chips A–L (≥44 px) in build order. The right part flies home. A wrong part gets a dry hint ("Doors before hinges? That's how they hang crooked.") and stays put.
- The end screen reads "12 parts, 41 s. Want me to do yours?", followed by Box Count.
- Reuse `ASSEMBLY_FLIGHTS`, `ASSEMBLY_EXPLODE` and the parts (src 1787–1793). Place it after the pin, so taps don't fight the scroll. One state machine can drive both the SVG and the B5 3D version.
- **Test:** the correct order finishes; a wrong click shows the hint; under reduced motion parts move instantly.

**D5. The Franklin County site plan.**
- The service area as a drawing: the Franklin County outline as a dashed property line, the I-270 ring, and I-70 through Reynoldsburg. The `TOWNS` names are lettered callouts that draw in. A "Your ZIP?" field highlights the match, reusing `FRANKLIN_ZIPS` and V6's outside-the-county message.
- Google Maps is blocked by the CSP anyway.
- A hand-drawn SVG of 6 KB or less, with `role="img"` and a `<desc>` listing the towns, marked "Site plan · Franklin County · not to scale". Put it in the FAQ aside or the CTA.
- Don't show project counts per area; that is the reference site's signature.

**D6. "The fridge sheet."**
- An `@media print` layout that prints the Box Count result, plus "what to have ready" (src 1482), as one sheet in the site's drawing-set style.
- `navigator.share({text})` where available; hide the Share button otherwise.
- **Test:** `emulateMedia({media:'print'})` produces exactly one page.

**D7. Match-cut from the drawing to the photo.**
- Today a single axonometric cabinet gives way to a three-piece perspective photo, so "the drawing becomes the photo" doesn't read.
- Land the drawing (SVG or 3D) on the photo's position, scale and angle before the wipe (E.inOut, 1.1 units), and set the photo's object-position so one sideboard sits under it.

**D8. Unify the blueprints.**
- Three are clean polylines: dresser, patio set, sectional. Four are wobbly edge-detection fragments: the hero kitchen, the hutches, the sideboard and the hammer.
- Redraw those four in the clean style: one 1.25 px stroke, closed contours, a few dimension ticks. Today's twins are 1.6–4.4 KB, so aim for about 12 KB or less each; the hard limit is 45 KB.
- The hero blueprint matters most, because it is the first drawing anyone sees.

**D9. Visual polish.**
- **Photo grade and crop.** The phone photos have yellow lamp casts. Apply one treatment to all: neutral-warm white balance, saturation −12%, blacks lifted toward walnut. Crop out the "KRA" shirt logo and the Milwaukee M18 badge. The sideboard photo appears 4 times, twice in one view at 1200×609 y≈9597: keep the repeat but vary the crop. Better still, use the owner's new photos.
- **Mobile work layout.** At section entry no photo is visible. Move the intro above the track; cards 82vw with a 9vw peek of the next one; an "01 / 05" counter with a progress hairline. Do the same at 844×390.
- **One counter per pinned section.**
  - Drop `.assembly__no`, `.process__no` and the process photo captions.
  - The process step number currently shows 4 times in one view, in three vocabularies: titles, ticks ("Send / Price / Build / Walkthrough") and captions ("Plan / Quote / Build / Done"). Pick one.
  - Make the mobile menu numbers match the section numbers: today they are 01–06 against (02)–(08).
  - Crossfade the assembly step text, which leaves an empty gap at timeline 5.75–6.15.
- **Display type scale in three tiers.**
  | Tier | Used for | Size |
  |---|---|---|
  | XL | Hero, CTA | as now |
  | L | Services, work, FAQ | `clamp(4rem,9vw,9.5rem)` |
  | Pinned | Assembly, process | 0.6 × L, at least 56 px on desktop |

  Today the titles run 50 px, 156–187 px, and 372 px for the score.
- **Services hover.** The floating preview covers the name you are hovering. Offset it +48 px in x, cap its rotation at ±4° (now ±9°), and remove the cursor label.
- **Hero-to-header hand-off.** Between 0.4 and 0.8 of a viewport, the header sits over the half-faded hero buttons. Fade the aside and buttons out fully by hero progress 0.35 (E.in).
- **Tone down the generic devices** listed above. Keep the marquee only if it earns its place. Disable grain on touch devices. Keep the custom cursor subtle (A11).

### Phase E: test-harness gaps and finishing

- **Add checks for:**
  - keyboard focus order and visibility (A4, A5);
  - accessible names (A7);
  - header legibility in the fallback (A6);
  - scroll position after reload and hash links (A3);
  - live reduced-motion toggling and the menu across the breakpoint (A14);
  - CLS and long-task budgets (A8, A14);
  - JSON-LD and meta tags (A15);
  - "dist equals a fresh build";
  - `console.warn` treated as failure;
  - the new features' checks above.
- **Keep every existing check green on src and dist.** Never weaken an assertion to get green.
- **Check how the result looks in the Claude app viewer at 1200×609,** using the artifact-emulator skill if it's available: no console errors, every visible image loaded, and screenshots looked at.
- **Ask the owner to test on their iPhone,** in the Claude app and in Safari. Give them a short checklist: the loader, the assembly drawing, the sticky bar, Box Count's "Text it" button, and focus rings.

## 4. Definition of done

- Every item in Phase A is fixed, each with a failing-then-passing check.
- B1–B4 are done as designed. B5 is done, or fully gated behind its fallback if the owner declines.
- C and D items are done as this document describes. Anything waiting on owner content (photos, an email address, a domain) is hidden behind `null` config.
- The built page is under 2,500,000 bytes, and dist equals a fresh build.
- The full suite passes on src and dist. Report the counts.
- Every commit is pushed to your branch.
- **The final message includes:**
  - what changed;
  - what the owner still needs to supply;
  - the iPhone checklist;
  - every ruling you made, each with what it costs if wrong;
  - the remaining risks.
