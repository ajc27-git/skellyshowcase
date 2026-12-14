"""Verify a SkellyShowcase capture bundle against the contract in docs/data-format.md.

Checks, in order:
  * layout: index.json present, no leftover FreeMoCap recording folders or synchronized_videos/
  * index structure: contiguous camera ordinals, one entry per detector directory
  * checksums: every file referenced by index.json exists and hashes to the recorded sha256
  * archive truth: each parquet's own metadata reproduces the index (frame count, fps, camera ids,
    detector digest, camera geometry)
  * derived media: faststart, duration matches the frame grid, keyframe interval <= declared GOP
  * duplication: no two files over 1 MB share a sha256

Usage:
    python tools/verify_bundle.py <capture_dir> [--expect-gop 12]
Exit code 0 when every check passes, 1 otherwise.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from reorganize import (  # noqa: E402
    detector_digest,
    detector_slug,
    mp4_info,
    normalize_variant_map,
    read_recording,
    sha256,
)

DURATION_TOLERANCE_S = 0.05
FPS_TOLERANCE = 1e-6
VARIANT_METADATA_KEY = b"skellyshowcase.variant"


def read_variant_metadata(path: Path) -> dict | None:
    """Metadata embedded by tools/build_variants.py, or None when the file was not produced by it."""
    import pyarrow.parquet as pq  # noqa: PLC0415

    metadata = pq.ParquetFile(path).metadata.metadata or {}
    if VARIANT_METADATA_KEY not in metadata:
        return None
    return json.loads(metadata[VARIANT_METADATA_KEY].decode("utf-8"))


class Report:
    def __init__(self) -> None:
        self.failures: list[str] = []
        self.warnings: list[str] = []
        self.checks = 0
        self.sizes: dict[str, int] = defaultdict(int)

    def check(self, condition: bool, message: str) -> bool:
        self.checks += 1
        if not condition:
            self.failures.append(message)
        return condition

    def warn(self, condition: bool, message: str) -> None:
        if not condition:
            self.warnings.append(message)

    def summary(self) -> str:
        lines = [
            f"checks run : {self.checks}",
            f"failures   : {len(self.failures)}",
            f"warnings   : {len(self.warnings)}",
        ]
        for failure in self.failures:
            lines.append(f"  FAIL  {failure}")
        for warning in self.warnings:
            lines.append(f"  WARN  {warning}")
        return "\n".join(lines)


def verify(capture: Path, expect_gop: int | None) -> int:
    report = Report()
    index_path = capture / "index.json"
    if not report.check(index_path.is_file(), f"missing {index_path.name}"):
        print(report.summary())
        return 1
    try:
        index = json.loads(index_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        report.check(False, f"index.json is not valid JSON: {error}")
        print(report.summary())
        return 1

    # ---- layout
    for path in capture.iterdir():
        if path.is_dir() and path.name not in {"raw", "variants", *[d["dir"] for d in index.get("detectors", [])]}:
            report.check(False, f"unexpected directory left in capture root: {path.name}")
    for stale in capture.rglob("synchronized_videos"):
        report.check(False, f"leftover synchronized_videos: {stale}")

    report.check(index.get("schema_version") == 1, f"unexpected schema_version: {index.get('schema_version')}")

    # ---- cameras
    cameras = index.get("cameras", [])
    report.check(bool(cameras), "index has no cameras")
    report.check(index.get("camera_count") == len(cameras), "camera_count does not match cameras length")
    report.check(
        [c.get("ordinal") for c in cameras] == list(range(len(cameras))),
        f"camera ordinals are not contiguous from 0: {[c.get('ordinal') for c in cameras]}",
    )

    timing = index.get("timing", {})
    frame_count = timing.get("frame_count")
    fps = timing.get("fps_nominal")
    report.check(isinstance(frame_count, int) and frame_count > 0, f"bad frame_count: {frame_count}")
    report.check(isinstance(fps, (int, float)) and fps > 0, f"bad fps_nominal: {fps}")
    report.check(
        index.get("sensor_group", "").startswith("camera_group:"),
        f"bad sensor_group: {index.get('sensor_group')}",
    )

    # ---- shared files
    hashes: dict[str, list[str]] = defaultdict(list)

    def verify_file(relative: str, expected_sha: str | None, expected_bytes: int | None, label: str) -> Path | None:
        path = capture / relative
        if not report.check(path.is_file(), f"{label}: missing {relative}"):
            return None
        size = path.stat().st_size
        report.check(
            expected_bytes is None or size == expected_bytes,
            f"{label}: size {size} != recorded {expected_bytes} ({relative})",
        )
        report.sizes[label.split("/")[0]] += size
        if expected_sha:
            actual = sha256(path)
            report.check(actual == expected_sha, f"{label}: sha256 mismatch for {relative}")
            hashes[actual].append(relative)
        else:
            hashes[sha256(path)].append(relative)
        return path

    for camera in cameras:
        if not camera.get("raw"):
            continue
        raw_path = capture / camera["raw"]
        if not raw_path.exists():
            # raw/ is explicitly optional (not shipped). Re-running reorganize.py drops the reference.
            report.warn(
                False,
                f"raw/cam{camera['ordinal']}: referenced but absent (optional; re-run reorganize.py to drop it)",
            )
            continue
        verify_file(camera["raw"], camera.get("raw_sha256"), camera.get("raw_bytes"), f"raw/cam{camera['ordinal']}")

    # ---- detectors
    detectors = index.get("detectors", [])
    report.check(len(detectors) >= 1, "index has no detectors")
    seen_keys = set()
    for detector in detectors:
        key = detector["detector_key"]
        label = detector["label"]
        directory = capture / detector["dir"]
        report.check(key not in seen_keys, f"duplicate detector_key: {key}")
        seen_keys.add(key)
        report.check(directory.is_dir(), f"{label}: missing directory {detector['dir']}")

        archive = detector.get("archive", {})
        parquet = verify_file(archive.get("parquet", ""), archive.get("sha256"), archive.get("bytes"), f"{label}/archive")
        if archive.get("recording_info"):
            verify_file(archive["recording_info"], None, None, f"{label}/recording_info")

        # The parquet is the source of truth: recompute the identity from it.
        if parquet is not None:
            info = read_recording(parquet)
            recomputed = f"{detector_slug(info)}-{detector_digest(info['effective_settings'])[:8]}"
            report.check(recomputed == key, f"{label}: detector_key is {key} but parquet says {recomputed}")
            report.check(
                info["frame_count"] == frame_count,
                f"{label}: parquet frame_count {info['frame_count']} != timing.frame_count {frame_count}",
            )
            report.check(
                abs(info["fps"] - fps) <= FPS_TOLERANCE,
                f"{label}: parquet fps {info['fps']} != timing.fps_nominal {fps}",
            )
            report.check(
                [c["camera_id"] for c in info["cameras"]] == [c["camera_id"] for c in cameras],
                f"{label}: camera ids differ from index",
            )
            report.check(
                info["camera_geometry_digest"] == index["source"]["camera_geometry_sha256"],
                f"{label}: camera geometry differs from the capture reference",
            )
            for run in archive.get("runs", []):
                report.check(
                    run.get("frame_count") == info["frame_count"],
                    f"{label}: run {run.get('run_id')} frame_count disagrees with the parquet",
                )
                report.check(
                    bool(run.get("variant")),
                    f"{label}: run {run.get('run_id')} has no variant key",
                )

        media = detector.get("media", {})
        encoding = media.get("encoding", {})
        declared_gop = encoding.get("gop", expect_gop)
        files = media.get("files", [])
        report.check(len(files) == len(cameras), f"{label}: {len(files)} annotated files for {len(cameras)} cameras")
        seen_ordinals = set()
        for entry in files:
            relative = entry["path"]
            path = verify_file(relative, entry.get("sha256"), entry.get("bytes"), f"{label}/media")
            seen_ordinals.add(entry.get("camera_ordinal"))
            if path is None:
                continue
            details = mp4_info(path)
            name = Path(relative).name
            report.check(details.get("faststart") is True, f"{label}/{name}: moov is not before mdat (no faststart)")
            report.check(
                details.get("frame_count") == frame_count,
                f"{label}/{name}: {details.get('frame_count')} decoded frames != {frame_count}",
            )
            duration = details.get("duration_s")
            expected_duration = frame_count / fps if frame_count and fps else None
            if duration is not None and expected_duration is not None:
                report.check(
                    abs(duration - expected_duration) <= DURATION_TOLERANCE_S,
                    f"{label}/{name}: duration {duration:.3f}s != {expected_duration:.3f}s",
                )
            gap = details.get("max_keyframe_gap")
            if declared_gop and gap is not None:
                report.check(
                    gap <= declared_gop,
                    f"{label}/{name}: keyframe gap {gap} > declared GOP {declared_gop}",
                )
            if entry.get("max_keyframe_gap") is not None and gap is not None:
                report.check(
                    entry["max_keyframe_gap"] == gap,
                    f"{label}/{name}: index records keyframe gap {entry['max_keyframe_gap']} but file has {gap}",
                )
            report.warn(
                declared_gop is not None and (gap or 0) <= declared_gop,
                f"{label}/{name}: keyframe interval not verified (stss missing)",
            )
        report.check(
            seen_ordinals == set(range(len(cameras))),
            f"{label}: annotated media does not cover every camera ordinal: {sorted(seen_ordinals)}",
        )

        # Compact marker files referenced by index.json, and their self-describing metadata.
        for variant in detector.get("variants", []):
            variant_path = verify_file(
                variant.get("parquet", ""),
                variant.get("sha256"),
                variant.get("bytes"),
                f"{label}/variant",
            )
            if variant_path is None:
                continue
            spec = read_variant_metadata(variant_path)
            if not report.check(spec is not None, f"{label}: {variant.get('parquet')} has no variant metadata"):
                continue
            report.check(spec.get("detector_key") == key, f"{label}: variant metadata names another detector")
            report.check(spec.get("variant") == variant.get("variant"), f"{label}: variant key mismatch")
            report.check(len(spec.get("markers", [])) == variant.get("markers"), f"{label}: marker count mismatch")
            report.check(
                len(spec.get("connections", [])) == variant.get("connections"),
                f"{label}: connection count mismatch",
            )
            report.check(
                spec.get("frame_count") == frame_count,
                f"{label}: variant frame_count {spec.get('frame_count')} != {frame_count}",
            )

    # ---- camera-set variant mapping
    variants_by_detector = {
        detector["detector_key"]: {
            variant.get("variant") for variant in detector.get("variants", [])
        }
        for detector in detectors
    }
    for camera_set in index.get("camera_sets", []):
        camera_set_key = camera_set.get("camera_set", "?")
        for detector_key, mapping in (camera_set.get("variants") or {}).items():
            if not report.check(
                detector_key in variants_by_detector,
                f"camera_set {camera_set_key}: unknown detector_key {detector_key}",
            ):
                continue
            for rejection, variant_name in normalize_variant_map(mapping).items():
                report.check(
                    variant_name in variants_by_detector[detector_key],
                    f"camera_set {camera_set_key}: {detector_key} {rejection} names missing variant "
                    f"{variant_name}",
                )

    # ---- duplication
    for digest, paths in hashes.items():
        report.check(len(paths) == 1, f"duplicate content across files: {paths}")

    print(report.summary())
    print()
    total = sum(report.sizes.values())
    for label, size in sorted(report.sizes.items(), key=lambda item: -item[1]):
        print(f"  {label:24} {size / 1e6:9.2f} MB")
    print(f"  {'referenced total':24} {total / 1e6:9.2f} MB")
    on_disk = sum(path.stat().st_size for path in capture.rglob("*") if path.is_file())
    print(f"  {'capture on disk':24} {on_disk / 1e6:9.2f} MB")
    return 0 if not report.failures else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify a SkellyShowcase capture bundle")
    parser.add_argument("capture", type=Path)
    parser.add_argument("--expect-gop", type=int, default=None)
    arguments = parser.parse_args()
    capture = arguments.capture.expanduser().resolve()
    if not capture.is_dir():
        raise SystemExit(f"not a directory: {capture}")
    return verify(capture, arguments.expect_gop)


if __name__ == "__main__":
    sys.exit(main())
