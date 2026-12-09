"""Extract the compact per-variant data the browser reads.

The archive Parquet is 46-61 MB because it also carries every diagnostic channel. The viewer needs
the detector's 3D keypoints (for the 3D skeleton), plus a handful of channels the time charts can
plot. This writes them as one self-describing file:

    <detector>/variants/<variant>.parquet
      frame_number (int32), timestamp_s (float64),
      then per marker three float32 columns: <marker>.x, <marker>.y, <marker>.z  (KEYPOINTS_3D)
      then SEGMENT_ORIGINS/<segment>/<x|y|z>                                      (mm)
      then DERIVED_POINTS/<point>/<x|y|z>                                         (mm)
      then JOINT_ANGLES/<joint>                                                   (rad)
      schema metadata "skellyshowcase.variant" = JSON with markers, connections and a `channels`
      block that tells the browser how to group and chart each channel.

The marker list and bone pairs come from the recording itself, so Mediapipe (247 markers, 213
connections) and RTMW (169, 136) describe themselves differently in the same format.

Trajectory channels are passed through a plausibility filter: points more than a couple of metres
from the frame's body center are triangulation failures and are written as NaN (see
``IMPLAUSIBLE_DISTANCE_MM``). The count per channel is recorded in the variant metadata.

Usage:
    python tools/build_variants.py <capture_dir> [--channel KEYPOINTS_3D]
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

sys.path.insert(0, str(Path(__file__).resolve().parent))

from reorganize import sha256, variant_key  # noqa: E402

VARIANT_METADATA_KEY = "skellyshowcase.variant"

# FreeMoCap's triangulation occasionally collapses a marker hundreds of metres away from the body
# (Treadmill_6cam_1200p_90fps rtmw_high_res: 89 frames with toes at 60-341 m). Such values are
# individually finite, so an isfinite() check keeps them, and the 3D viewer then auto-frames the
# scene around a multi-hundred-metre box, which renders the subject as a speck far from the grid.
# Across every capture built so far real markers stay within ~1.6 m of the frame's body median, so
# anything past this radius is a triangulation failure rather than a limb. Points are dropped here
# instead of in the archive so the FreeMoCap output stays untouched.
IMPLAUSIBLE_DISTANCE_MM = 2500.0

# A derived point (centre of mass) is a weighted average of body segments, so it can never drift far
# from the body itself: across every capture so far it stays within ~0.9 m of the marker median. The
# tighter bound catches the frames where the upstream model inherited blown-up markers (RTMW COM
# reaches 2.3 m there) while leaving real motion alone.
IMPLAUSIBLE_DERIVED_DISTANCE_MM = 1500.0

# Far past any limb: only a broken triangulation reaches this. Frames that carry such a marker are
# flagged so the centre of mass they were averaged into is not published (see build()).
GROSS_DISTANCE_MM = 10_000.0


def frame_centers(grid: np.ndarray) -> np.ndarray:
    """Per-frame median of the measured points, shape (frames, 3); NaN where a frame has none."""
    with warnings.catch_warnings():
        # All-NaN frames are expected (e.g. no triangulation at all); they simply stay NaN.
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmedian(grid, axis=1)


def body_distances(grid: np.ndarray, centers: np.ndarray) -> np.ndarray:
    """Distance of every point from its own frame's body center (NaN where either is missing)."""
    return np.linalg.norm(grid - centers[:, None, :], axis=2)

# Channels bundled into each variant file, in the order they are written. Each one declares how it
# is charted: trajectory channels have x/y/z components per name, angle channels are a single
# scalar per name. `column` is the parquet column name template; `source` narrows the archive to the
# human skeleton so model:charuco_board rows (calibration artefacts) are not mixed in.
# `max_distance_mm` is the plausibility bound used by reject_implausible_points (see the constants
# above); it is measured from the frame's marker median, so the value follows how far that channel's
# points can legitimately sit from the body.
CHANNEL_SPECS = [
    {
        "channel": "KEYPOINTS_3D",
        "kind": "trajectory",
        "label": "Markers",
        "units": "mm",
        "column": "{name}.{component}",
        "source": None,
        "max_distance_mm": IMPLAUSIBLE_DISTANCE_MM,
    },
    {
        "channel": "SEGMENT_ORIGINS",
        "kind": "trajectory",
        "label": "Segments",
        "units": "mm",
        "column": "SEGMENT_ORIGINS/{name}/{component}",
        "source": "model:standard_human",
        "max_distance_mm": IMPLAUSIBLE_DISTANCE_MM,
    },
    {
        "channel": "DERIVED_POINTS",
        "kind": "trajectory",
        "label": "Center of mass",
        "units": "mm",
        "column": "DERIVED_POINTS/{name}/{component}",
        "source": "model:standard_human",
        "max_distance_mm": IMPLAUSIBLE_DERIVED_DISTANCE_MM,
    },
    {
        "channel": "JOINT_ANGLES",
        "kind": "angle",
        "label": "Joint angles",
        "units": "rad",
        "column": "JOINT_ANGLES/{name}",
        "source": "model:standard_human",
    },
]


def read_channel(
    parquet: Path, channel: str, source: str | None = None
) -> tuple[np.ndarray, list[int], list[float], list[str], list[str]]:
    """Return (grid[frame, name, component], frame numbers, timestamps, names, components)."""
    filters = [("channel", "=", channel)]
    if source is not None:
        filters.append(("source", "=", source))
    table = pq.read_table(
        parquet,
        columns=["frame_number", "timestamp_s", "source", "name", "component", "value"],
        filters=filters,
    )
    if table.num_rows == 0:
        raise SystemExit(f"{parquet.name}: channel {channel} is empty")

    def codes(column: pa.ChunkedArray) -> tuple[list, np.ndarray]:
        encoded = column.dictionary_encode().combine_chunks()
        return encoded.dictionary.to_pylist(), np.asarray(encoded.indices)

    frame_codes, frame_index = codes(table.column("frame_number"))
    names, name_index = codes(table.column("name"))
    components, component_index = codes(table.column("component"))

    values = table.column("value").to_numpy(zero_copy_only=False).astype(np.float32)
    times = table.column("timestamp_s").to_numpy(zero_copy_only=False).astype(np.float64)

    # Sort all parallel arrays together; sorting only some of them silently misaligns timestamps.
    order = np.lexsort((component_index, name_index, frame_index))
    frame_index = frame_index[order]
    name_index = name_index[order]
    component_index = component_index[order]
    values = values[order]
    times = times[order]

    unique_codes = np.unique(frame_index)
    if len(unique_codes) and unique_codes.max() + 1 != len(unique_codes):
        raise SystemExit(f"{parquet.name}: frame indices are not contiguous")

    grid = np.full((len(unique_codes), len(names), len(components)), np.nan, dtype=np.float32)
    grid[frame_index, name_index, component_index] = values

    # Every row of a frame carries the same timestamp; take the first.
    first_row = np.searchsorted(frame_index, unique_codes)
    timestamps = times[first_row]
    frames = [int(frame_codes[code]) for code in unique_codes]
    return (
        grid,
        frames,
        timestamps.tolist(),
        [str(name) for name in names],
        [str(component) for component in components],
    )


def marker_connections(recording: dict, names: list[str]) -> list[list[str]]:
    """The bone pairs the recording itself declares, filtered to markers it actually measured."""
    run = recording["runs"][str(recording["selected_run_id"])]
    known = set(names)
    for model in run["models"].values():
        pairs = [
            [pair[0], pair[1]]
            for pair in (model.get("tracker_connections") or [])
            if len(pair) == 2 and pair[0] in known and pair[1] in known
        ]
        if pairs:
            return pairs
    return []


def merge_variant_entries(existing: list[dict], entry: dict) -> list[dict]:
    """Add or replace one variant entry, keeping the variants other tools wrote.

    Camera-subset variants (tools/merge_camera_subset.py) share this list. Replacing the whole
    list would silently unpublish them from index.json while their Parquet files stayed on disk,
    so entries are merged by variant key instead. Sorted so the order does not depend on which
    tool ran last.
    """
    kept = [item for item in existing if item.get("variant") != entry["variant"]]
    kept.append(entry)
    return sorted(kept, key=lambda item: str(item.get("variant")))


def camera_ordinals(recording: dict) -> list[dict]:
    run = recording["runs"][str(recording["selected_run_id"])]
    cameras = sorted(name for name, source in run["sources"].items() if source["kind"] == "camera")
    return [{"ordinal": ordinal} for ordinal in range(len(cameras))]


def triangulation_config(recording: dict) -> dict | None:
    run = recording["runs"][str(recording["selected_run_id"])]
    group = next(iter(run["processing"]))
    stages = run["processing"][group]["stage_provenance"]["stages"]
    return (
        stages.get("triangulation", {})
        .get("effective_settings", {})
        .get("triangulation_config")
    )


def build(capture: Path, channel: str) -> int:
    index_path = capture / "index.json"
    if not index_path.is_file():
        raise SystemExit(f"{capture}: missing index.json; run reorganize.py first")
    index = json.loads(index_path.read_text(encoding="utf-8"))

    for detector in index["detectors"]:
        directory = capture / detector["dir"]
        parquet = next((directory / "archive").glob("*_data.parquet"), None)
        if parquet is None:
            raise SystemExit(f"{detector['dir']}: no archive parquet")
        print(f"{detector['dir']}")

        recording = json.loads(
            pq.ParquetFile(parquet).metadata.metadata[b"freemocap.recording"].decode("utf-8")
        )

        effective = (
            recording["runs"][str(recording["selected_run_id"])]["processing"]
        )
        group = next(iter(effective))
        detector_settings = effective[group]["stage_provenance"]["stages"]["observations"][
            "effective_settings"
        ]["tracker_config"]["stages"][0]["keypoint_detectors"][0]

        variant = variant_key(
            {
                "detector": detector_settings,
                "detector_type": detector["detector_type"],
                "cameras": camera_ordinals(recording),
                "triangulation": triangulation_config(recording),
            }
        )

        columns: dict[str, pa.Array] = {}
        channels_meta: dict[str, dict] = {}
        base_frames: list[int] | None = None
        base_timestamps: list[float] | None = None
        marker_names: list[str] = []
        connections_out: list[list[str]] = []
        markers_grid: np.ndarray | None = None
        centers: np.ndarray | None = None
        contaminated_frames: np.ndarray | None = None
        rejected: dict[str, int] = {}

        for spec in CHANNEL_SPECS:
            grid, frames, timestamps, names, components = read_channel(
                parquet, spec["channel"], spec["source"]
            )
            if base_frames is None:
                base_frames = frames
                base_timestamps = timestamps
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
                # KEYPOINTS_3D comes first and defines the per-frame body center every trajectory
                # channel is validated against (a centre-of-mass channel would validate against
                # itself, which never rejects anything).
                if centers is None:
                    centers = frame_centers(grid)
                    contaminated_frames = np.zeros(len(grid), dtype=bool)
                distances = body_distances(grid, centers)
                propagated = 0
                if spec["channel"] == "DERIVED_POINTS":
                    # The centre of mass is a weighted average of *every* measured marker, so on a
                    # frame that carried a blown-up marker the stored value is untrustworthy even
                    # when it looks tame (a single 300 m toe drags it ~2 m). Charting a gap is
                    # honest; charting that number is not.
                    propagated = int(np.isfinite(grid[contaminated_frames]).sum())
                    grid[contaminated_frames] = np.nan
                rejected_points = np.isfinite(distances) & (
                    distances > spec.get("max_distance_mm", IMPLAUSIBLE_DISTANCE_MM)
                )
                grid[rejected_points] = np.nan
                rejected[spec["channel"]] = int(rejected_points.sum()) + propagated
                if spec["channel"] == "KEYPOINTS_3D":
                    contaminated_frames = (np.isfinite(distances) & (distances > GROSS_DISTANCE_MM)).any(
                        axis=1
                    )
                for name_position, name in enumerate(names):
                    for axis, component in enumerate(components):
                        column = spec["column"].format(name=name, component=component)
                        columns[column] = pa.array(grid[:, name_position, axis], type=pa.float32())
                meta_components = ["x", "y", "z"]
            else:
                # Angle channels are one scalar per name (the component is a units label, not x/y/z).
                for name_position, name in enumerate(names):
                    column = spec["column"].format(name=name)
                    columns[column] = pa.array(grid[:, name_position, 0], type=pa.float32())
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
                markers_grid = grid
                connections_out = marker_connections(recording, names)

        table = pa.table(columns)

        metadata = {
            "detector_key": detector["detector_key"],
            "detector_label": detector["label"],
            "variant": variant,
            "channel": channel,
            "units": "mm",
            "reference_frame": "calibrated_world",
            "basis": "blender_x_right_y_forward_z_up",
            "fps_nominal": index["timing"]["fps_nominal"],
            "frame_count": len(base_frames or []),
            "markers": marker_names,
            "connections": connections_out,
            "channels": channels_meta,
            "rejected_outliers": rejected,
        }
        table = table.replace_schema_metadata(
            {VARIANT_METADATA_KEY: json.dumps(metadata, separators=(",", ":"))}
        )

        destination = directory / "variants" / f"{variant}.parquet"
        destination.parent.mkdir(parents=True, exist_ok=True)
        # Snappy, not zstd: float32 coordinates barely compress (zstd saves 6%), and zstd would force
        # the browser to load a decompressor. Snappy is built into hyparquet, so the viewer stays small.
        pq.write_table(table, destination, compression="snappy", row_group_size=256)

        finite = float(np.isfinite(markers_grid).mean()) if markers_grid is not None else 0.0
        print(
            f"  {destination.name}: {table.num_rows} frames x {len(marker_names)} markers "
            f"({len(connections_out)} connections), {destination.stat().st_size / 1e6:.2f} MB, "
            f"{100 * finite:.1f}% finite, channels: {', '.join(channels_meta)}"
        )
        dropped = sum(rejected.values())
        if dropped:
            detail = ", ".join(f"{channel}={count}" for channel, count in rejected.items() if count)
            print(f"  rejected {dropped} implausible points far from the body ({detail})")

        detector["variants"] = merge_variant_entries(
            detector.get("variants", []),
            {
                "variant": variant,
                "parquet": str(destination.relative_to(capture)).replace("\\", "/"),
                "bytes": destination.stat().st_size,
                "sha256": sha256(destination),
                "channel": channel,
                "markers": len(marker_names),
                "connections": len(connections_out),
                "frame_count": len(base_frames or []),
            },
        )

    index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    print(f"updated {index_path.name}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract compact per-variant marker Parquet files")
    parser.add_argument("capture", type=Path)
    parser.add_argument("--channel", default="KEYPOINTS_3D")
    arguments = parser.parse_args()
    capture = arguments.capture.expanduser().resolve()
    if not capture.is_dir():
        raise SystemExit(f"not a directory: {capture}")
    return build(capture, arguments.channel)


if __name__ == "__main__":
    sys.exit(main())
