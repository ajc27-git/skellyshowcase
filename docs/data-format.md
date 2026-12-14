# SkellyShowcase data format

Status: **proposed, not implemented.** Version `1`. Everything measured below comes from
the reference capture `20261202_5cam_1080p_60fps` (5 cameras, 1080×1920, 60 fps,
1275 frames, 21.25 s).

---

## 1. Why a derived format instead of the FreeMoCap folder

A processed FreeMoCap recording is the right thing to *produce* and the wrong thing to
*serve*. Measured on the reference capture:

| Artifact | Size | Problem for a web viewer |
| --- | ---: | --- |
| `*_data.parquet` | 61.1 MB, 15 408 375 rows, 43 channels | The v1 viewer draws from 6 of those 43 channels; identity is repeated on every row |
| `exports/csv/` | 97 MB | Text; 743 columns per 2D table; **verified duplicate** of the Parquet (§2) |
| `exports/npy/` + `.npz` | 67 MB / 29.8 MB | Needs a zip/inflate layer; **verified duplicate** of the Parquet (§2) |
| `*.blend` + `*.blend1` | 56.8 MB | Blender scene generated from the recording; `.blend1` is a backup |
| `synchronized_videos/` | 190 MB | Redundant with the annotated videos; not shipped |
| `annotated_videos/` | 117 MB | ~9 Mbps, `moov` atom at _end_ of file (no faststart) |

Whole folder: 618.8 MB. Actual payload: **177.7 MB** (Parquet + annotated videos + two small
metadata files).

Three things also need to be true that the folder does not give us:

1. **Server-side filtering.** The viewer needs the whole trajectory for charts, so byte
   ranges inside a 15 M-row table are the wrong unit. It needs a handful of 1–5 MB files it
   can fetch whole and decode in a worker.
2. **Explicit variant identity.** The detector *is* recorded, but only inside
   `runs.<n>.processing.<group>.stage_provenance.stages.observations.effective_settings`
   (`detector_type`, `mediapipe_model_complexity`, `rtmpose_model_name`, full `tracker_config`).
   It is **not** in any filename and **not** in the channel identity — the source id
   `keypoint_model:mediapipe_wholebody` is identical for the Heavy, Full and Lite
   complexities. Comparing two runs therefore requires a key derived from the provenance.
3. **Deduplication across variants.** Annotated videos depend only on the detector
   (`annotator.annotate(image, observation)` draws 2D observations only), so 6 detectors ×
   5 cameras = 30 media files serve every camera-subset variant. Storing a complete FreeMoCap
   folder per variant would repeat a 618.8 MB folder 24 times (~15 GB); the derived layer below
   is ~1.3 GB.

The format below is therefore a **derived layer**: FreeMoCap stays the producer, one Parquet per
detector is kept as the archive, and everything the browser reads is generated.

---

## 2. Evidence: the Parquet is the single source

Everything in `exports/` was compared against the Parquet by rebuilding each table from the
Parquet's `(channel, source, reference_frame)` rows and diffing value by value.

| Table | Parquet vs. export | Result |
| --- | --- | --- |
| `KEYPOINTS_3D` vs `3d_keypoints_filtered--mediapipe_wholebody.csv` | 1275 × 247 × 3 | **bit-identical**, NaN masks identical, same name order |
| `RAW_KEYPOINTS_3D` vs `3d_keypoints_raw--mediapipe_wholebody.csv` | 1275 × 247 × 3 | **bit-identical** |
| `LANDMARKS_3D` vs `3d_landmarks--standard_human.csv` | 1275 × 124 × 3 | **bit-identical** |
| `SEGMENT_ORIGINS` + `ROTATIONS_WORLD` vs `3d_segment_poses--standard_human.csv` | 1275 × 61 × (3+4) | **bit-identical** |
| `OVERLAY_2D` vs `2d_overlay--…--cam{0..4}.csv` | 1275 × 247 × 3, ×5 | **bit-identical** (per camera) |
| all 16 NPY/NPZ channels vs the Parquet | – | **bit-identical**, declared axis order matches |
| timestamps | 1275 × 6 sources | identical; uniform `frame / 60` |

The Parquet additionally contains things the exports do **not**:

* `REPROJECTION_ERROR`, `TRIANGULATION_WEIGHTS`, `RECONSTRUCTION_COVERAGE` — 6.3 M measurements,
  absent from every CSV and from the NPY/NPZ set.
* `camera_geometry` (intrinsics, extrinsics, world poses) and the full detector
  `effective_settings` — in the key-value metadata.
* The skeleton graph: `models.<model>.tracker_connections` (213 pairs),
  `models.<model>.skeleton.segments` (61) and `reference_frames['<model>:segment_parents']` (61).
* The scale fit: `runs.<n>.scale_fits[].fit` (fitted scale, per-segment scales and lengths).

So the Parquet is a strict superset of the exports for every 2D and 3D product. `exports/`,
the two `.blend` files (56.8 MB, an optional Blender scene generated *from* the recording) and
the generated `.ipynb` are reproducible artefacts, not sources. Of the 618.8 MB folder,
**177.7 MB is the actual payload** (61.1 MB Parquet + 116.5 MB annotated videos + 0.2 MB JSON/TOML).

---

## 3. Identity model

All of these are plain strings; none contains a filesystem path.

| Name | Example | Derived from |
| --- | --- | --- |
| `capture_id` | `20261202_5cam_1080p_60fps` | Curator-chosen slug, unique in the catalog |
| `camera_id` | `20261202_1080p_60_Mask_cam0.mp4` | The recording's camera id, verbatim (never renumbered) |
| `detector_key` | `mp-wholebody-heavy-4f2a1c` | Slug of the detector + 8-hex digest of its effective settings |
| `variant_key` | `mp-wholebody-heavy-4f2a1c__cams-0-1-2-3-4__tri-min3-oroff` | `detector_key` + camera ordinal set + triangulation flags |
| `camera_set` | `0-1-2-3-4` | Ordinals of the cameras **within the capture's declared order** |

### `detector_key`

```
detector_key = <slug>-<sha256(canonical_effective_settings)[:8]>
```

`canonical_effective_settings` is the JSON object at
`runs.<run>.processing.<sensor_group>.stage_provenance.stages.observations.effective_settings`,
serialised with sorted keys, `separators=(',', ':')` and no insignificant whitespace. Newer
FreeMoCap versions add observation-stage fields with inert default values (`color_markers: []`,
`color_tracking_enabled: false`, `color_tracking_use_morphological_ops: true`); those defaults are
dropped before hashing so the same detector keeps its key across FreeMoCap upgrades.

The slug is cosmetic; **the digest is the identity.** Two runs of the same detector with a
different confidence threshold get different keys, which is the behaviour we want. Suggested
slugs: `mp-wholebody-{heavy,full,lite}`, `rtmw-{x-l-256x192,h-256x192,…}` — the
`rtmpose_model_name` value already is the model name and should be used verbatim.

### `variant_key`

```
variant_key = {detector_key}__cams-{ord.}-{ord.}-…__tri-min{minimum_cameras_for_triangulation}-{or|oroff}
```

* Camera ordinals are zero-padded indices into `index.json → cameras`, always ascending.
* `-oroff` / `-oron` abbreviates `use_outlier_rejection`.
* If `maximum_cameras_to_drop` is non-zero and rejection is on, append `-drop{k}`.
* Do **not** encode filter or body-alignment settings unless more than one value is used for
  the capture; if they are, append `__filt-<hash8>` from the `filtering` stage settings.

`variant.json` always carries a human `label` (`"Mediapipe Heavy · all 5 cameras"`), so the
generated key never has to be legible.

---

## 4. Hosting layout

One Hugging Face **dataset** repository holds every capture. The catalog lives in the GitHub
repository (see `architecture.md`), because it is small, curated and changes under review.

```
hf://datasets/<owner>/freemocap-showcase/
captures/
  <capture_id>/
    index.json                       # implemented: tools/reorganize.py writes this
    raw/                             # optional; not shipped. One copy per camera.
      cam0.mp4  cam1.mp4  ...
    <detector_dir>/                  # e.g. mediapipe_heavy, rtmw_high_res
      archive/                       # FreeMoCap output, never read by the app
        <recording>_data.parquet
        <recording>_recording_info.json
        annotated_videos/            # as produced by FreeMoCap
      media/
        annotated/cam0.annotated.mp4 # derived: faststart, GOP 12, CRF 26
      variants/                      # derived from archive/ by tools/build_variants.py
        cams-0-1-2-3-4__tri-min3-oroff.parquet
```

`raw/` holds exactly one copy of the synchronized videos for the capture — the two recordings
share the footage, so storing it per detector would duplicate it. It is kept out of the browser
bundle; delete it once no further detectors are planned.

There is no `synchronized_videos/` inside a detector directory, and no `exports/csv/` anywhere:
the CSV/NPY exports are verified duplicates of the archive Parquet (§2).

---

## 5. File specifications

All JSON files are UTF-8, no BOM, and carry `"schema_version": 1`. Unknown fields must be
ignored by readers and preserved by tools.

### 5.1 `index.json`

The implemented shape (written by `tools/reorganize.py`, checked by `tools/verify_bundle.py`).
`index.json` is the only file that says which recordings belong to one capture.

```jsonc
{
  "schema_version": 1,
  "capture_id": "Basic_5cam_1080p_60fps",
  "generated_at": "2026-12-05T22:41:07Z",
  "generator": "skellyshowcase tools/reorganize.py",

  "source": {
    "note": "one FreeMoCap recording per detector, same footage and calibration",
    "recording_count": 2,
    "camera_geometry_sha256": "617860421a344ecf…",   // identical for every detector, or the
    "shared_calibration": true,                       // bundle is rejected
    "models": ["charuco_board", "standard_human"]
  },

  "timing": { "fps_nominal": 60.0, "frame_count": 1275, "duration_s": 21.25,
              "first_timestamp_s": 0.0, "last_timestamp_s": 21.233333333333334 },

  "sensor_group": "camera_group:064878",
  "reference_frame": { "name": "calibrated_world", "units": "mm",
                       "basis": "blender_x_right_y_forward_z_up" },
  "camera_count": 5,

  "cameras": [
    { "ordinal": 0, "camera_id": "Basic_5cam_1080p_60fps_cam0.mp4", "label": "cam0",
      "width": 1080, "height": 1920,
      "calibration_id": "20261202_1080p_60_Cal_cam0.mp4",
      "raw": "raw/cam0.mp4", "raw_bytes": 35883729, "raw_sha256": "c6028690…",
      "intrinsics": { "fx": 841.513, "fy": 841.513, "cx": 539.5, "cy": 959.5,
                      "k1": 0.1207, "k2": 0.0, "p1": 0.0, "p2": 0.0 },
      "extrinsics": { "quaternion_wxyz": [0.5744, 0.7475, 0.2615, -0.2070],
                      "translation": [215.04, 697.78, 2941.67] },
      "media": { "mp-wholebody-heavy-a5824c2f":
                   "mediapipe_heavy/media/annotated/cam0.annotated.mp4",
                 "rtmw-x-l-384x288-325ffe79":
                   "rtmw_high_res/media/annotated/cam0.annotated.mp4" } }
  ],

  "camera_sets": [
    { "camera_set": "0-1-2-3-4", "label": "All 5 cameras",
      "camera_ids": ["Basic_5cam_1080p_60fps_cam0.mp4", "…"],
      "variants": {
        "mp-wholebody-heavy-a5824c2f": {
          "oroff": "cams-0-1-2-3-4__tri-min3-oroff",
          "oron":  "cams-0-1-2-3-4__tri-min3-oron-drop1-t0.020" },
        "rtmw-x-l-384x288-325ffe79": {
          "oroff": "cams-0-1-2-3-4__tri-min3-oroff" } } }
  ],

  "detectors": [
    { "detector_key": "mp-wholebody-heavy-a5824c2f",
      "label": "Mediapipe Heavy",
      "dir": "mediapipe_heavy",
      "detector_type": "mediapipe",
      "detector": { "detector_type": "mediapipe_pose", "session_backend": "mediapipe",
                    "model_complexity": "heavy", "num_poses": 1,
                    "min_pose_detection_confidence": 0.5,
                    "min_pose_presence_confidence": 0.5,
                    "min_pose_tracking_confidence": 0.5 },
      "effective_settings_sha256": "a5824c2f…",
      "channels": ["DERIVED_POINTS", "JOINT_ANGLES", "KEYPOINTS_3D", "LANDMARKS_3D",
                   "MAPPED_KEYPOINTS_3D", "OVERLAY_2D", "RAW_KEYPOINTS_3D",
                   "RECONSTRUCTION_COVERAGE", "REPROJECTION_ERROR", "RIGID_BODY_RESIDUALS",
                   "ROTATIONS_LOCAL", "ROTATIONS_WORLD", "SEGMENT_ORIGINS", "TIMESTAMPS",
                   "TRIANGULATION_WEIGHTS"],
      "archive": {
        "parquet": "mediapipe_heavy/archive/…_MediapipeHeavy_data.parquet",
        "bytes": 64055586, "sha256": "…",
        "recording_info": "mediapipe_heavy/archive/…_recording_info.json",
        "recording_id": "Basic_5cam_1080p_60fps_MediapipeHeavy",
        "runs": [ { "run_id": 0, "variant": "cams-0-1-2-3-4__tri-min3-oroff",
                    "camera_set": "0-1-2-3-4", "camera_count": 5, "frame_count": 1275,
                    "triangulation": { "use_outlier_rejection": false,
                                       "minimum_cameras_for_triangulation": 3,
                                       "maximum_cameras_to_drop": 1,
                                       "target_reprojection_error": 0.02 },
                    "filtering": { "enabled": true, "method": "butter_low_pass",
                                   "cutoff": 7.0, "order": 4 } } ]
      },
      "media": {
        "annotated_dir": "mediapipe_heavy/media/annotated",
        "encoding": { "codec": "h264", "crf": 26, "gop": 12, "faststart": true, "audio": false },
        "files": [ { "camera_ordinal": 0,
                     "path": "mediapipe_heavy/media/annotated/cam0.annotated.mp4",
                     "bytes": 8105032, "duration_s": 21.25, "frame_count": 1275,
                     "faststart": true, "max_keyframe_gap": 12, "sha256": "…" } ]
      } }
  ]
}
```

Two properties matter more than the exact field list:

* **`channels` is per detector and differs.** RTMW records `BOXES_2D`; Mediapipe does not. A reader
  must not assume the two detectors expose the same channel set or the same point names.
* **`detector_key` is verifiable.** It is `slug + '-' + sha256(canonical effective_settings)[:8]`,
  so the verifier recomputes it from the Parquet and fails if the folder name and the data disagree.

`cameras[].intrinsics/extrinsics` are copied verbatim from
`runs.<n>.camera_geometry.<sensor_group>[]` in the Parquet key-value metadata. They are needed
for the camera frusta in the 3D view and are the only thing a future client-side
re-triangulation mode would require.

### 5.2 `variants/<variant_key>/variant.json`

```jsonc
{
  "schema_version": 1,
  "variant_key": "mp-wholebody-heavy-4f2a1c__cams-0-1-2-3-4__tri-min3-oroff",
  "label": "Mediapipe Heavy · all 5 cameras",
  "detector_key": "mp-wholebody-heavy-4f2a1c",
  "camera_set": "0-1-2-3-4",
  "camera_ids": ["20261202_1080p_60_Mask_cam0.mp4", "…"],
  "timing": { "fps_nominal": 60.0, "frame_count": 1275 },

  "triangulation": { "use_outlier_rejection": false,
                     "minimum_cameras_for_triangulation": 3,
                     "maximum_cameras_to_drop": 1,
                     "target_reprojection_error": 0.02 },
  "filtering": { "enabled": true, "method": "butter_low_pass", "cutoff": 7.0, "order": 4 },

  "channels": {
    "KEYPOINTS_3D": { "names": ["body.nose", "…"], "components": ["x","y","z"],
                      "units": ["mm","mm","mm"], "file": "KEYPOINTS_3D.parquet",
                      "load": "core" }
  },
  "diagnostics": { "file": "diagnostics.parquet", "load": "lazy",
                   "channels": ["REPROJECTION_ERROR", "TRIANGULATION_WEIGHTS",
                                "RECONSTRUCTION_COVERAGE"] },

  "provenance": { "source_recording_id": "20261202_1080p_60_Mask",
                  "source_run_id": 3, "parquet_sha256": "ac4ef7…",
                  "generated_by": "skellyshowcase-build 0.1.0",
                  "generated_at": "2026-12-05T22:00:00Z" }
}
```

`channels[*].load` is `"core"` (fetch for first paint) or `"lazy"` (fetch on demand).
`channels` is authoritative: a reader must not assume a fixed channel set.

### 5.3 Annotated media

* Path: `media/annotated/<detector_key>/<camera_id>.mp4`.
* Encoding, applied once per file:
  `ffmpeg -i in.mp4 -c:v libx264 -crf 26 -preset slow -pix_fmt yuv420p -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart -an out.mp4`
* `-g 12` matters: frame-accurate stepping in a browser seeks to `frame / fps`, and a long GOP
  makes single-frame stepping visibly wrong and slow.
* `+faststart` matters: the source files put `moov` after `mdat`, so the browser must fetch the
  tail before it can render the first frame.
* No audio track is shipped.
* Media is **shared** across every variant of the same detector. A camera that is not in a
  variant's `camera_ids` still has a file; the UI decides whether to show it.

### 5.4 `variants/<variant_key>/<CHANNEL>.parquet`

Wide, one row per frame, float32 values, zstd.

| Column | Type | Notes |
| --- | --- | --- |
| `frame_number` | int32 | Ascending, exactly `timing.frame_count` rows |
| `timestamp_s` | float64 | The variant's own timeline; authoritative |
| `<CHANNEL_KIND>/<point_name>/<component>` | float32 | One column per point component |

Examples of column names:

```
frame_number
timestamp_s
KEYPOINTS_3D/body.nose/x
KEYPOINTS_3D/body.nose/y
KEYPOINTS_3D/body.nose/z
SEGMENT_ORIGINS/pelvis/x
DERIVED_POINTS/center_of_mass/x
ROTATIONS_WORLD/pelvis/qw
```

Rules:

* `NaN` means **not reconstructed / absent**. Never write `0` for a missing value, and never
  interpolate. Presence and validity stay distinguishable through `diagnostics.parquet`.
* The source stores a missing marker as a **null `value`**, not as a float `NaN`. In the reference
  capture `KEYPOINTS_3D` has 139 086 nulls out of 944 775 rows (14.7 %) and **zero** explicit
  `NaN` values, so mapping null → `NaN` is lossless here. A builder must do that mapping
  deliberately: it must not turn a null into `0`, and it must not drop the row (which would
  silently shorten the frame axis).
* Column order follows the declared `names` then `components` order in `variant.json`.
  **Readers must look columns up by name, never by position.**
* One file per channel kind, not one file with every channel. Measured reason: the Parquet
  footer is 10–12 % of a wide file (508 KB for 742 columns), so a single 3 000-column file
  would cost ~2 MB of metadata before the first value is readable.
* Timestamps advance strictly; a reader must not assume `timestamp_s == frame_number / fps`.

Channel→source mapping (from the FreeMoCap Parquet):

| Bundle channel | Source channel kind | Entity | Typical count |
| --- | --- | --- | ---: |
| `KEYPOINTS_3D` | `KEYPOINTS_3D` (filtered) | tracker keypoints | 247 |
| `RAW_KEYPOINTS_3D` | `RAW_KEYPOINTS_3D` | tracker keypoints | 247 |
| `LANDMARKS_3D` | `LANDMARKS_3D`, `source = model:standard_human` | model landmarks | 124 |
| `SEGMENT_ORIGINS` | `SEGMENT_ORIGINS`, `source = model:standard_human` | segments | 61 |
| `DERIVED_POINTS` | `DERIVED_POINTS`, `source = model:standard_human` | derived points (`center_of_mass`) | 1 |
| `ROTATIONS_WORLD` | `ROTATIONS_WORLD`, `source = model:standard_human` | segments (WXYZ) | 61 |
| `JOINT_ANGLES` | `JOINT_ANGLES`, `source = model:standard_human` | joints | 180 |

`charuco_board` channels are calibration artifacts and stay in `source/` only.

The skeleton's bone graph is **not** in the bundle: `SEGMENT_ORIGINS` names and their parents
are declared once per capture in the FreeMoCap model definition
(`models.standard_human.segment_parents`), and the tracker connection list is
`models.standard_human.tracker_connections` (213 pairs for this detector). Both are stable, so
they are committed to the app as generated TypeScript, not fetched.

### 5.5 `variants/<variant_key>/diagnostics.parquet`

Long, narrow, zstd. This keeps FreeMoCap's own schema so the values mean exactly what
FreeMoCap's diagnostics document says they mean.

| Column | Type | Notes |
| --- | --- | --- |
| `frame_number` | int32 | |
| `timestamp_s` | float64 | |
| `camera_id` | string | The camera the measurement belongs to |
| `channel` | string | `REPROJECTION_ERROR` \| `TRIANGULATION_WEIGHTS` \| `RECONSTRUCTION_COVERAGE` |
| `name` | string | Qualified point name, e.g. `body.nose` |
| `component` | string | `error` \| `weight` \| `observed` \| `reconstructed` |
| `value` | float32 | |
| `units` | string | `px` for error, `1` for the rest |

Semantics, unchanged from FreeMoCap:

* `error` is in pixels, and is **not** a distance in the world frame.
* `weight` is the normalised solver weight (sums to 1 across the variant's cameras). It is not
  a detector confidence.
* `observed` / `reconstructed` are 0/1 flags. A point can be reconstructed without being
  observed in a given camera, and a present row can still hold `NaN`.

Use **few row groups** (≥ 65 536 rows each) for this narrow table: row-group statistics
dominated the footer at 97 groups (0.93 MB on 11.2 MB).

---

## 6. Variant generation rules

The set of variants for a capture is an **explicit declared list**, never a cross product.
`index.json → variants` is the source of truth; the builder refuses to write a variant that
is not listed and refuses to publish a listed variant whose files are missing.

Constraints the builder enforces:

1. `len(camera_ids) >= 2`. A single camera cannot be triangulated; a one-camera variant is
   rejected with an actionable message. If a capture genuinely needs to show single-camera
   behaviour, it is a *2D-only* view, not a variant.
2. `len(camera_ids) >= triangulation.minimum_cameras_for_triangulation`. The reference capture
   used `3`, so a `1-3` subset requires that run to declare `2`.
3. `camera_ids` is a permutation-free subset of `index.json → cameras`, in ascending ordinal order.
4. Two variants of the same capture must have different `variant_key`, and two variants with the
   same `detector_key` and `camera_set` must differ in a triangulation or filtering field that
   the key encodes.

Generation itself is a FreeMoCap-side operation. Two mechanisms exist in the codebase; which one
the builder uses is an implementation detail the format does not depend on:

* **Re-run from saved observations.** `PosthocMocapPipelineConfig(start_stage='triangulation', …)`
  reuses `load_saved_observations` instead of re-detecting, and `run_save_mode='new_run'` +
  `base_run_id` writes the result as a new run. Detection is not repeated.
* **Standalone re-triangulation.** `Triangulator.subset(camera_ids)` builds a triangulator over a
  camera subset; the 2D observations and `camera_geometry` are already in the source Parquet.

> ⚠️ **Verified caveat before the builder is written.** `camera_group_name(camera_ids)` derives
> the sensor group as `camera_group:{sha256(sorted ids)[:6]}` — the group *is* the camera set. A
> subset therefore names a **different** sensor group, so saved observations published under the
> full group cannot be loaded under the subset's group without an explicit re-association step.
> This is a FreeMoCap-side spike, not a format decision. Until it is resolved, only the full-camera
> variant can be produced by the pipeline path.

---

## 7. Builder invariants and validation

`skellyshowcase-build verify <bundle>` must fail on any of:

* a declared variant, channel or media file that does not exist;
* a `frame_number` sequence that is not `0 … frame_count-1` in a positions file;
* a non-monotonic `timestamp_s`;
* a `NaN`-free column in a channel whose source had absent entries (silent zero-filling);
* a `detector_key` whose digest does not match its source `effective_settings`;
* a camera in `camera_ids` that has no `cameras[]` entry or no annotated video;
* a `parquet_sha256` that does not match the archive.

The verifier reports file sizes and total bundle size, so a capture that grows past the budget
is caught at build time rather than in a user's browser.

---

## 8. Archive layer

`source/` holds one FreeMoCap run per detector, minimally:

```
source/<recording_id>/
  <recording_id>_data.parquet      # the single source: everything is derivable from it
  <recording_id>_recording_info.json   # 80 KB: export inventory + hashes, convenience only
  <calibration_id>_camera_calibration.toml  # 10 KB: origin of camera_geometry
  SHA256SUMS
```

**The NPY/NPZ/CSV exports are deliberately not archived.** §2 shows they are bit-identical copies
of channels already in the Parquet, so archiving them would add ~164 MB per detector
(97 MB of CSV plus 67 MB of NPY) to preserve nothing that is not already there —
and the Parquet is strictly richer, because it also carries the diagnostics, the camera geometry
and the detector settings.

The two `.blend` files are not archived either. They are an optional Blender scene generated
*from* the recording (`export_to_blender`, `route='parquet_segments'`,
`trajectory_channel='LANDMARKS_3D'`) and can be regenerated; `.blend1` is Blender's own backup.

Videos are not archived: the annotated ones live in `media/` in a web-appropriate encoding, and
the raw originals stay in the capture store.

This layer exists so that (a) every derived number can be re-derived, (b) the bundle can be
rebuilt after a FreeMoCap format change without touching the source recordings, and (c) a
researcher who distrusts the derived format has the real thing.

Archive only the **base run per detector**, not per variant: 61 MB each, and the camera-subset
runs are reproducible from it.

### Does one Parquet carry every variant?

**Yes — and it should.** A FreeMoCap Parquet holds multiple *runs*, and a variant that differs only
in camera set or triangulation configuration is exactly what `MocapTaskConfig(start_stage='triangulation',
base_run_id=<run>, run_save_mode='new_run')` produces: a new run appended to the same
`{recording}_data.parquet`. The reader already handles this — `playback_manifest()` iterates
`view.metadata.runs.items()` and every channel is keyed by `run_id`.

So the archive is **one Parquet per detector**, containing one run per variant, not one Parquet per
variant. Per-variant files under `variants/` are derived from that archive for the browser; they are
not the source of truth.

That also removes a failure mode: two Parquets for the same detector cannot drift, whereas two
independently-written archives can.

---

## 9. Measured sizes (reference capture)

| Part | Per unit | Count | Subtotal |
| --- | ---: | ---: | ---: |
| `KEYPOINTS_3D.parquet` | 4.55 MB | 24 | 109 MB |
| `RAW_KEYPOINTS_3D.parquet` (lazy) | 4.12 MB | 24 | 99 MB |
| `LANDMARKS_3D.parquet` (lazy) | 2.62 MB | 24 | 63 MB |
| `SEGMENT_ORIGINS.parquet` | 1.31 MB | 24 | 31 MB |
| `ROTATIONS_WORLD.parquet` | 1.77 MB | 24 | 42 MB |
| `JOINT_ANGLES.parquet` (lazy) | ~0.9 MB | 24 | 22 MB |
| `diagnostics.parquet` (lazy) | 11.2 MB | 24 | 268 MB |
| annotated media, re-encoded | ~10 MB | 30 | 300 MB |
| archive (base run per detector) | 61 MB | 6 | 366 MB |
| **total** | | | **≈ 1.3 GB** |

First paint for one variant needs only `KEYPOINTS_3D` + `SEGMENT_ORIGINS` + `ROTATIONS_WORLD`
= **7.6 MB**. If a capture needs to be much smaller, drop `RAW_KEYPOINTS_3D`, `LANDMARKS_3D` and
`diagnostics.parquet` — those are ~68 % of the derived data (430 MB of 634 MB).

Measured with `pyarrow 26`, zstd, float32, 256-frame row groups.

---

## 10. Open items

* **Outlier rejection as an axis.** Implemented for the reference capture's Mediapipe Heavy ×
  all-5-cameras pair (`oroff` and `oron`); the selector is disabled when a detector × camera-set
  pair has only one rejection state. Only the most interesting pairs should carry both states —
  doubling the whole matrix is not necessary.
* **`OVERLAY_REPROJECTIONS`.** This channel is 3D-derived, so it *is* variant-dependent. Never bake
  it into shared annotated media. If it is wanted, draw it client-side from
  `KEYPOINTS_3D` + `index.json → cameras`.
* **Per-camera 2D series.** Optional `detectors/<detector_key>/OVERLAY_2D/<camera_id>.parquet`
  (743 columns, 3.8 MB per camera) would enable 2D charts and self-drawn overlays. Not in v1
  because the annotated videos already show 2D.
* **Camera geometry basis.** `extrinsics` are copied verbatim in the `blender_x_right_y_forward_z_up`
  basis; no conversion happens at build time. Conversion belongs in the viewer (see
  `architecture.md`).

---

## 11. Tools

Both scripts live in `tools/` and need `pyarrow`; transcoding additionally needs an ffmpeg binary,
which `pip install imageio-ffmpeg` provides without touching `PATH`.

### `tools/reorganize.py`

Turns a directory of FreeMoCap recording folders into the bundle above. Idempotent: a second run
moves nothing, re-encodes nothing and only regenerates `index.json`.

```
python tools/reorganize.py <capture_dir> [--dry-run] [--crf 26] [--gop 12] [--force-reencode]
```

What it does, in order:

1. reads each `*/_data.parquet` (or `*/archive/*_data.parquet`) and refuses to continue unless all
   recordings agree on frame count, fps, camera ids and camera geometry;
2. moves one copy of the synchronized videos to `raw/cam<N>.mp4`, then deletes byte-identical
   duplicates from the other recording;
3. moves the parquet, inventory and annotated originals into `<detector>/archive/`;
4. transcodes `<detector>/archive/annotated_videos/*` to `<detector>/media/annotated/cam<N>.annotated.mp4`
   with `-crf 26 -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart -an`;
5. writes `index.json` with a SHA-256 for every file it references.

It never modifies a Parquet and never overwrites an `archive/` file, so the archive stays
byte-identical to what FreeMoCap wrote. Re-running it preserves the `variants` section that
`build_variants.py` writes.

### `tools/build_variants.py`

```
python tools/build_variants.py <capture_dir> [--channel KEYPOINTS_3D]
```

Writes the compact per-variant marker file the 3D viewer reads, and records it in `index.json`.
One row per frame, `frame_number` and `timestamp_s`, then three float32 columns per marker
(`<marker>.x/y/z`), with the marker definition embedded as schema metadata under
`skellyshowcase.variant`:

```jsonc
{ "detector_key": "mp-wholebody-heavy-a5824c2f", "variant": "cams-0-1-2-3-4__tri-min3-oroff",
  "channel": "KEYPOINTS_3D", "units": "mm", "basis": "blender_x_right_y_forward_z_up",
  "frame_count": 1275,
  "markers": ["nose", "left_eye_inner", "…"],
  "connections": [["nose","left_eye_inner"], ["left_eye_inner","left_eye"], "…"] }
```

The marker list and the bone pairs come from the recording, so the file is self-describing: Mediapipe
yields 247 markers and 213 connections, RTMW 169 and 136, with different names. Nothing in the viewer
hard-codes a skeleton.

Measured: 4.83 MB (Mediapipe) and 3.09 MB (RTMW) instead of the 61.1/46.1 MB archives. Compression is
**snappy, not zstd**: float32 coordinates barely compress (zstd saves 6%), and zstd would force the
browser to load a decompressor — snappy is built into `hyparquet`, keeping the app 300 kB gzipped
smaller.

### `tools/verify_bundle.py`

```
python tools/verify_bundle.py <capture_dir>
```

155 assertions on the reference capture, covering: leftover `synchronized_videos/` or stray
directories, contiguous camera ordinals, every referenced SHA-256, and — reading the Parquet rather
than the index — frame count, fps, camera ids and camera geometry, plus a recomputed `detector_key`.
For each derived video it parses the MP4 itself: `moov` before `mdat`, decoded frame count equal to
the frame grid, duration equal to `frames / fps`, and maximum keyframe gap ≤ the declared GOP. For
each marker file it compares the embedded metadata against the index (detector, variant, marker and
connection counts, frame count). A missing `raw/` is a warning, not a failure: it is optional and is
not shipped.

Exit code is 0 only when every check passes.

### Reference result

```
Basic_5cam_1080p_60fps   checks 155   failures 0   warnings 0
  mediapipe_heavy      112.51 MB      (47.9 media + 4.8 markers + 64.1 archive)
  rtmw_high_res         96.95 MB      (45.4 media + 3.1 markers + 46.1 archive)
  referenced total     209.46 MB      (raw/ deleted after the backup kept it out of the bundle)
```

Transcoding reduced the annotated media from 116.5 MB + 127.2 MB to 41.5 MB + 45.4 MB. SSIM against
the archive originals is 0.993 for both detectors, so CRF 26 is not visibly lossy for overlay video.
