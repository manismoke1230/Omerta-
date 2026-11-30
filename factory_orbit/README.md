# Factory Orbit — the mannequin clip, moved into the real factory

Two versions of the same shot live here:

| Version | Output | Command |
|---|---|---|
| **Studio White** (latest) | `review/factory_orbit/studio_white.mp4`, 1080 × 1920, 7 s, with room tone | `python -m factory_orbit studio` |
| Factory | `review/factory_orbit/factory_orbit.mp4`, 1080 × 1440, 7 s | `python -m factory_orbit render` |

## Studio White

Made to the client's reference video: a phone clip of a mannequin turning in front of a plain white wall. Same look:

- **Format:** 9:16.
- **Backdrop:** seamless and properly white, 247 at the top easing to about 229 at the floor. Like the reference wall, it is lit from above-left, with a touch of warmth low down and faint shading behind the pair.
- **Camera:** a phone on a stand, with barely-there drift. It sharpens and smooths noise the way phones do, with a gentle contrast curve.
- **Sound:** quiet room tone at the reference's level, about −60 dBFS. It is synthesized, not copied.
- **Length:** shorter than the reference: 7 s, the whole source clip at its own speed.

The motion is the source camera's slow orbit (about 25°). On a featureless backdrop it reads as what it is: an arc around two mannequins whose feet stay put, with the back one sliding a little against the front one. The source camera's wobble is smoothed out, and the pair is held centred and at a constant average size (`camera_path` in `studio.py`). The mannequins themselves go through the same steps as below: matte, figure split, plate removal, edge unmixing, beanie shading. They get soft contact shadows on the white floor and light wrap from the white room.

What it can't do: the reference turns a full 360°. The source only ever shows the front of these mannequins (about 25° of turn), so a full turn would mean inventing their backs, and this pipeline doesn't invent picture content.

## Factory

The supplied clip (`assets/factory/orbit_source.mp4`, 7 s, 1080 × 1440, 30 fps) was AI-generated: two mannequins in an invented knitting hall, with the giveaways that come with it. The background is too perfect and warps as the camera orbits, the beanies look like flat stickers, the edges are cut-out, the lighting is flat and nothing casts a shadow.

This package puts the same two mannequins into the client's real print hall (`assets/factory/factory_photo.webp`) and makes the result behave like one camera filmed it.

| Output (`review/factory_orbit/`) | |
|---|---|
| `factory_orbit.mp4` | the shot: 1080 × 1440, 30 fps, 7.0 s, H.264 High, Rec.709 |
| `before_after.mp4` | source and new side by side |
| `contact.jpg`, `before_after_*.jpg`, `still_*.jpg` | every 15th frame; source vs new at frames 0 / 105 / 209; full-resolution stills |

## Run it

```bash
pip install numpy opencv-python-headless scipy onnxruntime pymatting pillow   # FFmpeg on PATH
python -m factory_orbit prepare     # frames, mattes, depth, x4 photo (resumable; mattes ~25 s/frame on 4 cores)
python -m factory_orbit render      # the shot (~12 min on 4 cores)
python -m factory_orbit review      # contact sheet, before/after, stills
python -m factory_orbit.qc review/factory_orbit/factory_orbit.mp4 --work .cache/factory_orbit/work   # foot-slide check
```

Model weights download once from Hugging Face into `.cache/factory_orbit/models/` (about 1.6 GB). Everything after `prepare` is deterministic.

## What it does

| Step | Where | How |
|---|---|---|
| Cut out the mannequins | `models.py`, `foreground.py` | BiRefNet matte per source frame, smoothed over 3 frames so edges don't boil; split into the two figures (watershed between the touching arms); the source's metal plates removed from around the shoes; edge colours unmixed from the old background (pymatting multilevel estimate); 1 px choke |
| Lift the photo to 3D | `models.py`, `scene.py` | Depth Anything V2 disparity, given a metric scale by geometry: the floor and the ceiling are both planes, and their disparity lines cross at the horizon (row 516, so the phone was tilted up 4.2°). Camera height 1.5 m, focal 1150 px. The ink-tank clusters, whose cream bottles the depth model merges into the white wall, are roto-corrected to the depth of their cabinets (`DEPTH_FIXES`). Strongly coloured pixels (the red stool) are kept off the floor |
| A set the camera can move through | `background.py` | The photo (Swin2SR x4, blended 50/50 with bicubic so it doesn't look painted) is split into 44 planes facing the camera plus floor bands lying on the true floor plane. Soft depth ramps at depth breaks are snapped to clean steps (colour decides the ambiguous middle), so nothing is sliced into drifting copies; slanted surfaces share pixels between neighbouring planes, so they don't crack. What the move uncovers behind a machine comes from a LaMa clean plate of the far background; hair-thin cracks are filled per frame. Every plane is blurred once by its own circle of confusion |
| Camera | `camera.py`, `render.py` | 4.5° arc to the left around the pair at 1.5 m height, level, 3080 px lens with lens shift for framing, faint handheld drift (≤0.05°) |
| Timing | `render.py` | The source camera swings ~30° and the figures turn with it; a single photo can't support that. The figures come from source frames 95 → 70, reversed and slowed to fill 7 s, with in-betweens warped along optical flow. Over that span they turn 3–4° (measured on the face), which the 4.5° arc matches, and both shoes stay on their floor points |
| Staging | `render.py` | Each figure stands on a fixed point of open floor in the photo, anchored midway between its two shoe contacts and projected through the same camera every frame. Height 1.86 m, which reads correctly next to the printers |
| Contact and light | `foreground.py`, `render.py` | Shadows fall off with distance from each shoe outline on a foreshortened floor, plus a faint pool from the ceiling panels; overhead light gradient on the figures; volume shading on the beanies and a soft shadow under their cuffs; light wrap |
| One camera for everything | `post.py` | Slight lens softness, lateral chromatic aberration, bloom and warm halation on the ceiling lights, a mild vignette, a filmic tone curve, light desaturation and luminance-shaped grain, all over both layers together |

## How it was checked

**Foot-slide check (`qc.py`).** In an orbit the floor in front of the pivot moves opposite to the floor behind it, so each sole is compared with the projection of its own floor contact, frame by frame. On the final render every sole stays within 1.4–2.2 px (95th percentile), and the rendered floor follows the floor-plane motion with a 0.45 px median residual. **PASS** (bar: 3 px).

**Independent review.** A separate reviewer agent, briefed as a harsh compositing supervisor, judged each full render frame by frame at 100–200%. It measured sliding, edge stability, flicker, grain and grade itself. Four rounds:

| Round | Verdict | Main findings, then fixed |
|---|---|---|
| 1 | FAIL | grey figure slid ~47 px; figures swivelled 6× faster than the room; plate scraps under shoes; weak contact; see-through doubles between depth planes; dark edge on the grey neck; grade read as a filter |
| 2 | FAIL | streaks behind the grey head where the move uncovered the wall; red smear under the stool; figures turned only half as far as the room |
| 3 | FAIL | one new defect: a dark strip on the near floor, from a fill leaking under the floor |
| 4 | **PASS** | "Nothing in the render would read as AI or composite to a phone viewer, and it holds up to a frame-by-frame look at 100–200%." Polish notes only: a slightly soft patch left of the grey head at the end, and a pale speck on the red panel visible at 300% |

## What it doesn't do

- **New picture content is limited to uncovered slivers.** The mannequins are the source's own pixels and the room is the client's photo. The only new pixels are the slivers the camera move uncovers behind machines, from a LaMa clean plate. At the end of the move the widest is under a hundred pixels, and all of them are out of focus.
- **The source's full 30° orbit isn't simulated.** The arc is 4.5°, and the figures were retimed so what they show matches it.
- **The beanie artwork is unchanged.** In the source it is pasted over the mannequins' eyes, and that design choice remains.

## Changing things

| To change | Edit |
|---|---|
| Where the figures stand | `FEET_PHOTO` in `render.py` (pixels of the original photo, on open floor) |
| Framing, lens | `F1`, `CY1`, `YAW_MID` in `render.py` |
| Size of the move | `ARC` in `render.py`. A wider arc uncovers more behind the machines; re-run `qc.py` |
| Which part of the source plays | `SRC_FROM`, `SRC_TO` in `render.py` (mattes must exist for those frames; `prepare` makes 69–96) |
| Depth of field | `APERTURE` in `render.py` |
| Depth mistakes in the photo | `DEPTH_FIXES` in `scene.py` (boxes that take the depth just below them) |
| Grade, grain, bloom | `Look` in `post.py` |
| A different background photo | replace `assets/factory/factory_photo.webp`, then redo `FLOOR_BOXES` / `CEILING_BOXES` (calibration), `DEPTH_FIXES` and `FEET_PHOTO` |
