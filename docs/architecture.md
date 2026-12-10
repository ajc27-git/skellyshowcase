# SkellyShowcase architecture

Status: **implemented and deployed** (see the repository README). Companion document: `data-format.md`.

A static web application that plays motion-capture results produced by FreeMoCap: the annotated
camera videos, a 3D view of the reconstructed markers, and small charts, all driven by one frame
clock — plus side-by-side comparison of two reconstruction variants of the same capture.

---

## 1. Goals and non-goals

**Goals**

* Open a capture by name (`20261202_5cam_1080p_60fps`), pick one of its datasets
  (`Mediapipe Heavy · all 5 cameras`), and watch it.
* One transport that owns *the current frame*; every video, the 3D view and every chart derive
  from that number. No independent clocks.
* Compare two datasets of the same capture: overlaid in one 3D viewport, and superimposed in one
  chart.
* Per-dataset camera-set selection that actually changes the displayed 3D data.
* Hosted for free: a GitHub Pages SPA, media and data on Hugging Face.

**Non-goals (v1)**

* Processing. Nothing is triangulated, filtered, fitted or detected in the browser.
* Streaming live recordings.
* Arbitrary camera subsets. The dataset list is what the builder precomputed (see
  `data-format.md` §6). The camera selector enumerates declared sets; it does not offer free
  checkboxes, because a checkbox that silently cannot recompute anything would be a lie.
* Browsing the raw videos. Only annotated media ships.

---

## 2. System overview

```
 FreeMoCap run (local)                    Hugging Face dataset              GitHub Pages
 ─────────────────────                    ─────────────────────             ─────────────
 PosthocMocapPipeline   ──┐
   detector × N           │   skellyshowcase-build
   camera subset × M      ├──▶  index.json, variant.json        ──▶  media/ + variants/
   triangulation config   │     <CHANNEL>.parquet, diagnostics        (resolve/main/…)
   filtering              │     annotated mp4 (faststart, GOP 12)
 ─────────────────────    │
 Parquet (source of truth)┘     catalog.json  ──────────────────────▶  committed in the repo
                                                                       (curated, reviewed)
```

Three deployment rules:

1. **The catalog is in git.** `public/catalog.json` lists captures and their variants. It is small,
   reviewed, and lets the landing page render without touching Hugging Face.
2. **Everything heavy is on HF and addressed by path.** The app composes
   `${dataBaseUrl}/captures/${captureId}/…`; `dataBaseUrl` is one constant, so development can point
   at a local `file://`-served copy or `http://localhost:….`
3. **No Hugging Face API at runtime.** Only `resolve/main/...` URLs.

### Verified hosting facts

| Requirement | Verified |
| --- | --- |
| CORS from a `*.github.io` origin | `Access-Control-Allow-Origin` echoes the request origin on `resolve/main` |
| HTTP Range through the redirect | `302 → CDN`, then `206 Partial Content` with `Content-Range` |
| `<video>` seeking | works, because Range is honoured |
| Parquet range reads (`hyparquet`) | works, but the 302 must be followed (`fetch` does) |

Consequence: no proxy, no server, no HF token. If a URL ever needs to bypass the redirect, resolve
it once with `fetch(url, {method:'HEAD'})` and use `response.url`.

---

## 3. The frame clock

Modelled directly on the FreeMoCap playback implementation, which is known to work with five
synchronised 60 fps videos:

| Concern | Reference |
| --- | --- |
| Transport UI, control groups, scrubber | `freemocap-ui/src/components/playback/PlaybackControls.tsx` |
| Clock, seeking, rate, loop, measured fps | `freemocap-ui/src/components/playback/usePlaybackController.ts` |
| Tiles (zoom/pan per video) | `freemocap-ui/src/components/playback/ZoomableVideoTile.tsx` |
| Buffered-range scrubber | `freemocap-ui/src/components/playback/CachedTimeline.tsx` |

### Rules

* `state = { frame, isPlaying, rate, isLooping }`, where `frame ∈ [0, frameCount)`.
* **One leader video.** `videos[0]` of pane A. `requestVideoFrameCallback` computes
  `frame = round(metadata.mediaTime * fps)` and writes it to the store. Everything else is a
  follower.
* **Followers seek, they do not play.** On a frame change originating from the transport
  (scrub, step, jump), every video calls `currentTime = frame / fps` and `pause()`. When playing,
  followers are set to `play()` once and then nudged only when
  `|video.currentTime - leader.currentTime| > 2/fps`.
* **UI updates are throttled.** The clock updates the store at most every 100 ms; the canvases
  subscribe at their own cadence and read `frame` from a ref, never from React state, so 60 fps
  playback does not re-render the tree 60 times a second.
* **Stepping** is `frame ± 1` and always pauses first.
* **Rate** applies `video.playbackRate` to every video (0.1 … 8×), exactly as the reference does.
* **Loop** re-seeks to 0 on `ended` when enabled, otherwise parks on the last frame.
* **Frame-accurate seeking needs an intra-frame-dense encode.** With `-g 12` a seek lands on or
  within 12 frames; the follower then waits for its own `seeked` event before the frame is
  considered settled. Without it, single-frame stepping is visibly wrong.

### Gaps and absences

FreeMoCap separates *presence* from *validity*: a frame may have no reconstruction at all, and a
point may be `NaN` while its row exists. The viewer must show this rather than draw a line through
it:

* 3D markers with any `NaN` component are not drawn for that frame;
* charts break the line at `NaN`;
* the transport shows a small "no 3D data at this frame" badge when the selected variant has no
  finite points at the current frame;
* a variant with fewer than 2 cameras is rejected by the builder, so "no 3D at all" cannot occur
  for a shipped variant.

---

## 4. Screen layout

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ catalog ▾   capture ▾   dataset A ▾   camera set A ▾            compare with ▾ dataset B  │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ video row A   portrait tiles, in a row, horizontally scrollable, per-tile zoom             │
│ video row B   only when B resolves to a different detector                                 │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ ⏮ ⏪ ▶/⏸ ⏩ ⏭   loop  rate  ────────── scrubber ──────────  frame 412/1275 · 6.87 s · 59.9 fps │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ viewport 3D   [A] [A+B] [A|B]              frusta ☐   trails ☐   ground ☑                   │
│               selected marker: A 1312.4 mm   B 1315.1 mm   Δ 2.7 mm                        │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ charts   + add series   marker ▾   property x|y|z|error|weight   value ▾                    │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

Fixed proportions: the video row is one tile-height tall (`min(42vh, tileWidth*16/9)`), the
viewport takes the remaining height above the chart strip, and the chart strip is 160–220 px.
Everything below the header is a CSS grid so the transport never scrolls out of view.

Portrait source (1080×1920) means a 5-camera row at 420 px tall is ≈ 1180 px wide. On narrower
windows the row scrolls horizontally rather than shrinking the tiles below usable size.

---

## 5. Component map

| Component | Responsibility | Reads | Writes |
| --- | --- | --- | --- |
| `FrameClockProvider` | Owns `frame`, transport state, leader/follower video registry | – | `frame`, play state |
| `CatalogProvider` | `catalog.json` → capture list | – | – |
| `CaptureProvider` | `index.json` → cameras, camera sets, variant list, geometry | catalog | – |
| `VariantProvider` | Loads a `variant.json` + its `core` channel files; caches by `variant_key` | capture | per-pane variant |
| `VideoRow` | Mounts `<video>` for the pane's camera set, registers followers | clock, variant, detector | – |
| `Transport` | The single slider, play/pause, ±1 frame, first/last, loop, rate | clock | clock |
| `Viewport3D` | r3f canvas: segments, markers, frusta | clock, pane variants, capture | – |
| `ChartStrip` | Series list, superposed A/B lines, click-to-seek | clock, pane variants | clock (`frame`) |
| `CameraSetSelector` | Picks from `capture.camera_sets` → swaps the variant | capture | per-pane variant |
| `DatasetSelector` | Picks from `capture.variants` ⇒ detector + camera set | capture | per-pane variant |

State lives in two small stores (a zustand-style store or two React contexts): `clock` (hot,
read by ref) and `selection` (cold, drives loading). Do **not** put `frame` in the same store as
`selection`, or every seek invalidates the loaders.

---

## 6. Comparison model

A and B are two independent `(variant, camera set)` selections over the **same capture**, sharing
one frame clock. Cross-capture comparison is out of scope for v1 because frame counts and
timelines differ, and every derived series would need resampling.

### Video rows

Decision: when A and B resolve to different detectors, **both rows are shown**.

| A detector | B detector | Video rows |
| --- | --- | --- |
| same | same, same camera set | one row |
| same | same, different camera set | one row, tiles labelled with the sets that use them |
| different | different | **two rows**, labelled A and B |

Rows are chrome-light: a 24 px label, tiles of equal height, one shared horizontal scroll when the
"link scroll" toggle is on. Zoom is per tile and never linked — the whole point of comparing two
detectors on the same camera is to look at the same pixels, and per-tile zoom is how you get there.
A "sync zoom" toggle is a nice later addition; it is not required for v1.

Because annotated media is per detector and shared, switching A's detector swaps at most one row's
`src` attributes; nothing is re-downloaded if the file was already fetched (browser HTTP cache plus
`Cache-Control` from the CDN).

### 3D

One canvas, three display modes:

* **A** — only A's segments.
* **A+B** — both skeletons, A in the accent colour, B in the secondary colour. When the two
  coincide you see one skeleton, and that is the honest result: **no artificial screen-space offsets**
  to keep both visible. Trails and the per-frame Δ readout carry the difference.
* **A|B** — two synchronised viewports side by side with the camera transform mirrored.

A readout under the viewport gives, for the selected marker and current frame, A's position, B's
position, and `‖A − B‖` in mm. This is the number people actually want from a comparison.

### Charts

Each series is `{ pane: A|B, channel, point, component }`. Adding a series adds one line; A's
series and B's series share the x axis (frame, or seconds via a toggle) so they superimpose
directly. A vertical playhead marks the current frame and clicking the chart seeks.

---

## 7. 3D viewport specification

* `@react-three/fiber` + `@react-three/drei`, no post-processing, one `<Canvas>`.
* **Coordinate conversion.** FreeMoCap's `calibrated_world` basis is
  `blender_x_right_y_forward_z_up`, in millimetres. Three.js is Y-up. Convert once per point:

  ```
  three.x = world.x
  three.y = world.z
  three.z = -world.y
  ```

  Scale millimetres to metres (`/1000`) so default camera near/far and grid units behave.
  Do the conversion in the frame-reader, not per draw call.
* **What is drawn**
  * bones: `SEGMENT_ORIGINS` joined by `segment_parents` (61 segments, 60 bones), as line segments
    with a cap radius; this is the readable skeleton;
  * joints: small instanced spheres at `SEGMENT_ORIGINS` — optional, on by default;
  * markers: `KEYPOINTS_3D` points, off by default (247 points includes the whole face and both
    hands and is visual noise until someone zooms);
  * camera frusta: from `index.json → cameras`, drawn as wireframe pyramids with the camera's
    label. Toggle "show only contributing cameras" colours a frustum by whether that camera has
    `weight > 0` / `observed = 1` for the selected marker at the current frame — this is how the
    camera-set comparison becomes legible.
* **Camera** is fitted once to the capture's bounding volume (from a coarse pass over
  `SEGMENT_ORIGINS`), then left alone; `OrbitControls` with damping. "Reset view" and a top/front/side
  preset row.
* **Colour** is per pane, not per segment. Per-segment colouring is a later feature; a stable
  left/right convention plus an optional depth cue is enough for v1.
* **Trails** draw the last N frames of a selected marker (polyline), which is what makes a
  difference between two variants visible in motion.

Performance target: 60 segments + optional 247 points + 5 frusta, one update per displayed frame —
well inside a single instanced draw call per primitive. No per-frame allocation.

---

## 8. Loading, caching, budgets

| Moment | Fetches |
| --- | --- |
| app boot | `catalog.json` (repo, ~KB) |
| capture selected | `index.json` (HF, ~10 KB) |
| dataset/camera set selected | `variant.json`, then the `core` channels: `KEYPOINTS_3D`, `SEGMENT_ORIGINS`, `ROTATIONS_WORLD` (**7.6 MB**) |
| video tiles mount | `<video preload="metadata">`, then progressive buffering |
| chart needs a `lazy` channel | that Parquet file (2–5 MB) |
| diagnostics chart opened | `diagnostics.parquet` (11 MB) — or prefetched when idle |

Rules:

* A loader per `variant_key` with an `AbortController`; superseded loads are aborted, not queued.
* An LRU of 4 decoded variants, so A/B toggling and camera-set switching never re-decode.
* `positions` files are decoded in a Web Worker into `Float32Array`s indexed `[frame][point][comp]`
  and transferred, not copied.
* `NaN` handling happens while decoding, so the renderer never sees a hole.
* Show a determinate progress bar per file being fetched. A 7.6 MB first paint on a 20 Mbit link is
  ≈ 3 s; state that plainly instead of showing a spinner.
* Hard budget: cold first paint of one variant under 4 s on 20 Mbit, and a frame-step under 16 ms.
  If a capture exceeds it, the answer is fewer `core` channels, not a spinner.

---

## 9. URL state

Every view is shareable and reloadable:

```
/#c=20261202_5cam_1080p_60fps&a=mp-wholebody-heavy-4f2a1c__cams-0-1-2-3-4__tri-min3-oroff&b=…&f=412&ch=KEYPOINTS_3D&pt=body.left_wrist&cmp=x
```

`f` is restored on load; the clock pauses on the restored frame. This makes a bug report or a
"look at frame 412" message actionable.

---

## 10. Build and publish pipeline

Two repositories, two responsibilities.

**`freemocap`** — produces runs. For each `(detector, camera set, triangulation config)`, it writes
a run. It does not know SkellyShowcase exists.

**`skellyshowcase`** — owns the format, the builder and the site.

```
tools/
  generate_variant.py    # drives FreeMoCap to produce a run for one variant  (see data-format.md section 6 caveat)
  build_bundle.py        # FreeMoCap run → index.json, variant.json, *.parquet, media/
  verify_bundle.py       # enforces the invariants in data-format.md section 7
  transcode.py           # -movflags +faststart -g 12 -crf 26  (idempotent, skips existing outputs)
  publish_catalog.py     # regenerates public/catalog.json from the local bundle tree
```

Builder order per capture: archive the base run → transcode annotated media once per detector →
derive every variant → verify → `hf upload-large-folder`.

Publishing is deliberately manual: the catalog is committed, so a broken upload never changes what
the site shows until the catalog commit lands.

GitHub Pages serves `dist/` from the default branch via a workflow: `npm ci && npm run build`. No
secrets, no server.

---

## 11. Milestones

| # | Deliverable | Proves |
| --- | --- | --- |
| 0 | `build_bundle.py` + `verify_bundle.py` on the reference capture, one detector, one camera set | the format is correct and reproducible |
| 1 | Transport + one video row + capture/dataset selectors | the frame clock works with 5 × 60 fps portrait videos |
| 2 | 3D viewport, bones + joints + frusta | the derived positions are right |
| 3 | Charts (one series, click-to-seek) | the frame coupling holds both ways |
| 4 | Camera-set selector end to end (two precomputed variants) | the comparison premise is real |
| 5 | Pane B: second video row, overlaid 3D, superposed charts | the actual product goal |
| 6 | Second detector, cross-detector comparison | the media dedupe holds |
| 7 | Diagnostics charts (reprojection error, weights, coverage) | camera contribution is visible |
| 8 | Catalog page, HF publish, Pages deploy | it is a showcase |

Milestone 0 comes first because everything downstream depends on the format being right; milestone
4 is the one that validates the whole premise and should not be deferred to the end.

---

## 12. Risks and open questions

* **Camera-subset generation is not proven.** `camera_group_name()` derives the sensor group from
  the sorted camera set, so a subset is a different group and saved observations are filed under the
  original one. This is the single biggest unknown; it is a FreeMoCap-side spike and it gates
  milestone 4. If it turns out expensive, the fallback is standalone re-triangulation via
  `Triangulator.subset(...)`.
* **Variant count vs. storage.** 24 variants ≈ 1.3 GB per capture including the archive. That is
  fine for a handful of captures and not fine for hundreds. Before the catalog grows, decide whether
  the archive layer stays per-capture or moves to a separate "full dumps" repository.
* **60 fps portrait video in a browser.** Five simultaneous 1080×1920 decoders is at the edge of what
  desktop GPUs do comfortably and past what most phones do. Mitigation order: pause off-screen
  tiles, decode only the active camera set, then add 720p renditions. Measure before optimising.
* **`NaN` semantics.** The temptation to `0`-fill or interpolate to make the viewport look complete
  must be resisted; the export README is explicit that missing stays missing.
* **Frame stepping accuracy.** Verify against FreeMoCap's own player on the same file. If a seek
  lands ±1 frame, it is a keyframe-interval problem, not an application bug.
* **Comparison of different camera sets.** A and B may be 5 cameras vs. 2 cameras. Showing the
  camera count prominently next to each dataset is not decoration — the reader has to know that
  "better" may just mean "more cameras".
