# Factory Orbit — the mannequin clip, moved into the real factory

The supplied clip (`assets/factory/orbit_source.mp4`, 7 s, 1080 × 1440, 30 fps) was AI-generated: two mannequins in an invented knitting hall, with the giveaways that come with it. The background is too perfect and warps as the camera orbits, the beanies look like flat stickers, the edges are cut-out, the lighting is flat and nothing casts a shadow.

This package puts the same two mannequins into the client's real print hall (`assets/factory/factory_photo.webp`) and makes the result behave like one camera filmed it.

Output: `review/factory_orbit/factory_orbit.mp4` (1080 × 1440, 30 fps, 7.0 s, H.264 Rec.709), plus `contact.jpg`, before/after frames and full-resolution stills in the same folder.

## Run it

```bash
pip install numpy opencv-python-headless scipy onnxruntime pymatting pillow   # FFmpeg on PATH
python -m factory_orbit prepare     # frames, mattes, depth, x4 photo (resumable; mattes ~25 s/frame on 4 cores)
python -m factory_orbit render      # the shot
python -m factory_orbit review      # contact sheet, before/after, stills
python -m factory_orbit.qc review/factory_orbit/factory_orbit.mp4 --work .cache/factory_orbit/work   # foot-slide check
```

Model weights download once from Hugging Face into `.cache/factory_orbit/models/` (about 1.4 GB). Everything after `prepare` is deterministic.

## What it does

| Step | Where | How |
|---|---|---|
| Cut out the mannequins | `models.py`, `foreground.py` | BiRefNet matte per source frame, smoothed over 3 frames so edges don't boil; split into the two figures (watershed between the touching arms); the source's metal plates removed from around the shoes; edge colours unmixed from the old background (pymatting multilevel estimate); 1 px choke |
| Lift the photo to 3D | `models.py`, `scene.py` | Depth Anything V2 disparity, given a metric scale by geometry: the floor and the ceiling are both planes, and their disparity lines cross at the horizon (row 516, so the phone was tilted up 4.2°). Camera height 1.5 m, focal 1150 px |
| A set the camera can move through | `background.py` | The photo (Swin2SR x4, blended 50/50 with bicubic so it doesn't look painted) is split into 44 planes facing the camera plus floor bands lying on the true floor plane. Hard cuts at depth breaks (no see-through doubles), smooth sharing on slanted surfaces (no cracks). Each plane continues a little way underneath the nearer ones, filled from the farthest adjacent surface, and any leftover sliver is filled per frame. Every plane is blurred once by its own circle of confusion |
| Camera | `camera.py`, `render.py` | 7.5° arc to the left around the pair at 1.5 m height, level, with lens shift for framing and faint handheld drift (≤0.05°) |
| Timing | `render.py` | The source camera swings ~30° and the figures turn with it; a single photo can't support that. The figures come from source frames 95 → 70, reversed and slowed to fill 7 s with in-betweens warped along optical flow. That span and the 7.5° arc were solved together so both shoes of each figure stay within ~2 px of the floor they stand on |
| Staging | `render.py` | Each figure stands on a fixed point of open floor in the photo, projected through the same camera every frame, so the feet stay planted. Height 1.86 m, which reads correctly next to the printers |
| Contact and light | `foreground.py`, `render.py` | Shadows fall off with distance from each shoe outline on a foreshortened floor, plus a faint pool from the ceiling panels; overhead light gradient on the figures; volume shading on the beanies and a soft shadow under their cuffs; light wrap |
| One camera for everything | `post.py` | Slight lens softness, lateral chromatic aberration, bloom and warm halation on the ceiling lights, a mild vignette, a filmic tone curve, light desaturation and luminance-shaped grain, all over both layers together |

## What it doesn't do

- It doesn't invent picture content. The mannequins are the source's own pixels and the room is the client's photo. Hidden areas uncovered by the camera move are only a few pixels wide and are filled from their neighbours.
- It doesn't simulate the source's full 30° orbit. The arc is 7.5°, and the figures were retimed so that what they show matches it.
- The beanie artwork itself is unchanged. In the source it is pasted over the mannequins' eyes, and that design choice remains.

## Changing things

| To change | Edit |
|---|---|
| Where the figures stand | `FEET_PHOTO` in `render.py` (pixels of the original photo, on open floor) |
| Framing, lens | `F1`, `CY1`, `YAW_MID` in `render.py` |
| Size of the move | `ARC` in `render.py`; widen it and the hidden areas it uncovers grow |
| Depth of field | `APERTURE` in `render.py` |
| Which part of the source plays | `SRC_FROM`, `SRC_TO` in `render.py` (mattes must exist for those frames) |
| Grade, grain, bloom | `Look` in `post.py` |
