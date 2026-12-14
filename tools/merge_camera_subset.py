"""Merge single-detector camera-subset or rejection variants into an existing capture bundle.

A recording must use cameras from the capture (matched by ``camera_id``) and the same detector
settings as an existing detector (so its ``detector_key`` matches). It may narrow the camera set
and/or change triangulation settings such as outlier rejection. For each input recording this:

  * builds a compact variant Parquet under ``<detector>/variants/<variant_key>.parquet`` using the
    capture's camera ordinals in the variant key (not the recording's own 0..n-1),
  * copies the recording's archive Parquet + recording_info into
    ``<detector>/archive-<set>-<rejection>/`` for provenance,
  * appends the variant entry to the detector and records it under ``camera_sets``, keyed by the
    rejection state (``oroff`` / ``oron``).

Annotated media is **shared** with the full-camera variants: the per-camera 2D annotations depend
only on the detector, so no video is duplicated (see docs/data-format.md §5.3).

Usage:
    python tools/merge_camera_subset.py <capture_dir> <label> <recording_dir> [<recording_dir> ...]

Example:
    python tools/merge_camera_subset.py data/Basic_5cam_1080p_60fps "3 cameras" \\
        data/Basic_3cam_1080p_60fps_MediapipeHeavy \\
        data/Basic_3cam_1080p_60fps_RTMWHighRes
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parent))

from reorganize import (  # noqa: E402
    detector_digest,
    detector_slug,
    normalize_variant_map,
    read_recording,
    rejection_state,
    sha256,
    variant_key,
)
from build_variants import (  # noqa: E402
    CHANNEL_SPECS,
    GROSS_DISTANCE_MM,
    IMPLAUSIBLE_DISTANCE_MM,
    VARIANT_METADATA_KEY,
    body_distances,
    frame_centers,
    marker_connections,
    merge_variant_entries,
    read_channel,
)


def build_variant_parquet(
    parquet: Path,
    output: Path,
    *,
    detector_key: str,
    detector_label: str,
    variant: str,
    fps: float,
    channel: str = "KEYPOINTS_3D",
) -> dict:
    """Write one compact variant file. Mirrors tools/build_variants.py for a subset recording."""
    metadata_bytes = pq.ParquetFile(parquet).metadata.metadata
    if b"freemocap.recording" not in metadata_bytes:
        raise SystemExit(f"{parquet.name}: no freemocap.recording metadata")
    recording = json.loads(metadata_bytes[b"freemocap.recording"].decode("utf-8"))

    columns: dict[str, pa.Array] = {}
    channels_meta: dict[str, dict] = {}
    base_frames: list[int] | None = None
    marker_names: list[str] = []
    connections_out: list[list[str]] = []
    centers: np.ndarray | None = None
    contaminated_frames: np.ndarray | None = None

    for spec in CHANNEL_SPECS:
        grid, frames, timestamps, names, components = read_channel(
            parquet, spec["channel"], spec["source"]
        )
        if base_frames is None:
            base_frames = frames
            columns["frame_number"] = pa.array(np.asarray(frames, dtype=np.int32), type=pa.int32())
            columns["timestamp_s"] = pa.array(
                np.asarray(timestamps, dtype=np.float64), type=pa.float64()
            )
        elif frames != base_frames:
            raise SystemExit(
                f"{parquet.name}: {spec['channel']} is not aligned with KEYPOINTS_3D "
                f"({len(frames)} vs {len(base_frames)} frames)"
            )

        if spec["kind"] == "trajectory":
            if [component.lower() for component in components] != ["x", "y", "z"]:
                raise SystemExit(
                    f"{parquet.name}: {spec['channel']} has unexpected components {components}"
                )
            # Same plausibility filter as build_variants.build: keypoints define the per-frame body
            # center, every other trajectory channel is validated against it.
            if centers is None:
                centers = frame_centers(grid)
                contaminated_frames = np.zeros(len(grid), dtype=bool)
            distances = body_distances(grid, centers)
            if spec["channel"] == "DERIVED_POINTS":
                grid[contaminated_frames] = np.nan
            rejected_points = np.isfinite(distances) & (
                distances > spec.get("max_distance_mm", IMPLAUSIBLE_DISTANCE_MM)
            )
            grid[rejected_points] = np.nan
            if spec["channel"] == "KEYPOINTS_3D":
                contaminated_frames = (np.isfinite(distances) & (distances > GROSS_DISTANCE_MM)).any(
                    axis=1
                )
            for position, name in enumerate(names):
                for axis, component in enumerate(components):
                    column = spec["column"].format(name=name, component=component)
                    columns[column] = pa.array(grid[:, position, axis], type=pa.float32())
            meta_components = ["x", "y", "z"]
        else:
            for position, name in enumerate(names):
                column = spec["column"].format(name=name)
                columns[column] = pa.array(grid[:, position, 0], type=pa.float32())
            meta_components = ["value"]

        channels_meta[spec["channel"]] = {
            "kind": spec["kind"],
            "label": spec["label"],
            "units": spec["units"],
            "names": names,
            "components": meta_components,
            "column": spec["column"],
        }

        if spec["channel"] == "KEYPOINTS_3D":
            marker_names = names
            connections_out = marker_connections(recording, names)

    table = pa.table(columns)
    metadata = {
        "detector_key": detector_key,
        "detector_label": detector_label,
        "variant": variant,
        "channel": channel,
        "units": "mm",
        "reference_frame": "calibrated_world",
        "basis": "blender_x_right_y_forward_z_up",
        "fps_nominal": fps,
        "frame_count": len(base_frames or []),
        "markers": marker_names,
        "connections": connections_out,
        "channels": channels_meta,
    }
    table = table.replace_schema_metadata(
        {VARIANT_METADATA_KEY: json.dumps(metadata, separators=(",", ":"))}
    )

    output.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, output, compression="snappy", row_group_size=256)

    return {
        "variant": variant,
        "parquet": str(output.relative_to(output.parents[2])).replace("\\", "/"),
        "bytes": output.stat().st_size,
        "sha256": sha256(output),
        "channel": channel,
        "markers": len(marker_names),
        "connections": len(connections_out),
        "frame_count": len(base_frames or []),
    }


def merge(capture: Path, label: str, recording_dirs: list[Path], *, dry_run: bool) -> int:
    index_path = capture / "index.json"
    if not index_path.is_file():
        raise SystemExit(f"{capture}: missing index.json")
    index = json.loads(index_path.read_text(encoding="utf-8"))

    detectors = {detector["detector_key"]: detector for detector in index["detectors"]}
    camera_by_id = {camera["camera_id"]: camera for camera in index["cameras"]}
    ordinal_to_id = {camera["ordinal"]: camera["camera_id"] for camera in index["cameras"]}
    fps = index["timing"]["fps_nominal"]

    camera_sets: dict[str, dict] = {}

    for recording_dir in recording_dirs:
        parquet = next(recording_dir.glob("*_data.parquet"), None)
        if parquet is None:
            raise SystemExit(f"{recording_dir}: no *_data.parquet")
        info = read_recording(parquet)
        detector_key = f"{detector_slug(info)}-{detector_digest(info['effective_settings'])[:8]}"
        detector = detectors.get(detector_key)
        if detector is None:
            raise SystemExit(
                f"{recording_dir.name}: detector {detector_key} not present in bundle. "
                f"Available: {', '.join(detectors)}"
            )

        ordinals: list[int] = []
        for camera in info["cameras"]:
            existing = camera_by_id.get(camera["camera_id"])
            if existing is None:
                raise SystemExit(
                    f"{recording_dir.name}: camera {camera['camera_id']} is not in the capture"
                )
            ordinals.append(existing["ordinal"])
        ordinals = sorted(set(ordinals))
        camera_set = "-".join(str(ordinal) for ordinal in ordinals)
        camera_ids = [ordinal_to_id[ordinal] for ordinal in ordinals]

        variant = variant_key(
            {
                "cameras": [{"ordinal": ordinal} for ordinal in ordinals],
                "triangulation": info["triangulation"],
            }
        )
        rejection = rejection_state(info["triangulation"])
        detector_dir = capture / detector["dir"]
        output = detector_dir / "variants" / f"{variant}.parquet"

        print(
            f"{recording_dir.name}: {detector_key} -> cameras {camera_set} "
            f"({len(camera_ids)}), {rejection}, variant {variant}"
        )

        if dry_run:
            continue

        entry = build_variant_parquet(
            parquet,
            output,
            detector_key=detector_key,
            detector_label=detector["label"],
            variant=variant,
            fps=fps,
        )

        detector["variants"] = merge_variant_entries(detector.get("variants", []), entry)

        archive_dir = detector_dir / f"archive-{camera_set}-{rejection}"
        archive_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(parquet, archive_dir / parquet.name)
        for inventory in recording_dir.glob("*_recording_info.json"):
            shutil.copy2(inventory, archive_dir / inventory.name)

        bucket = camera_sets.setdefault(
            camera_set,
            {"camera_set": camera_set, "label": label, "camera_ids": camera_ids, "variants": {}},
        )
        bucket["variants"].setdefault(detector_key, {})[rejection] = variant

    if dry_run:
        print("dry run: nothing written")
        return 0

    existing = {entry["camera_set"]: entry for entry in index.get("camera_sets", [])}
    for camera_set, bucket in camera_sets.items():
        if camera_set in existing:
            entry = existing[camera_set]
            entry["label"] = bucket["label"]
            entry["camera_ids"] = bucket["camera_ids"]
            variants = entry.setdefault("variants", {})
            for detector_key, mapping in bucket["variants"].items():
                merged = normalize_variant_map(variants.get(detector_key))
                merged.update(mapping)
                variants[detector_key] = merged
            entry["variants"] = {
                detector_key: normalize_variant_map(mapping)
                for detector_key, mapping in variants.items()
            }
        else:
            index.setdefault("camera_sets", []).append(bucket)

    index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    print(f"updated {index_path.name}: camera sets now {[e['camera_set'] for e in index['camera_sets']]}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge camera-subset recordings into a capture bundle")
    parser.add_argument("capture", type=Path)
    parser.add_argument("label", help='Camera-set label, e.g. "3 cameras"')
    parser.add_argument("recordings", type=Path, nargs="+")
    parser.add_argument("--dry-run", action="store_true")
    arguments = parser.parse_args()
    capture = arguments.capture.expanduser().resolve()
    if not capture.is_dir():
        raise SystemExit(f"not a directory: {capture}")
    recordings = [path.expanduser().resolve() for path in arguments.recordings]
    return merge(capture, arguments.label, recordings, dry_run=arguments.dry_run)


if __name__ == "__main__":
    sys.exit(main())
