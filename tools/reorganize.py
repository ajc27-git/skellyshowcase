"""Reorganize a directory of FreeMoCap recordings into one SkellyShowcase capture bundle.

Input: a capture directory holding one complete FreeMoCap recording folder per detector,
e.g. ``Basic_5cam_1080p_60fps/Basic_5cam_1080p_60fps_MediapipeHeavy``.

Output (see docs/data-format.md):

    <capture>/
      index.json
      raw/cam0.mp4 ...                     one deduplicated copy of the synchronized videos
      <detector_dir>/
        archive/<recording>_data.parquet   untouched FreeMoCap output
        archive/<recording>_recording_info.json
        archive/annotated_videos/          untouched FreeMoCap output
        media/annotated/cam0.annotated.mp4 derived: faststart, closed GOP

The operation is idempotent: a capture that already has ``index.json`` and the expected layout is
left alone apart from re-verifying checksums and regenerating ``index.json``.

Usage:
    python tools/reorganize.py <capture_dir> [--dry-run] [--crf 26] [--gop 12] [--force-reencode]
                                  [--scale 640x480]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

SCHEMA_VERSION = 1

# Presentation names. Identity is always the detector digest computed from the recording itself;
# these only decide the folder a human reads. Unknown detectors fall back to a generated slug.
PREFERRED_DIRS = {
    "mediapipe": {"heavy": "mediapipe_heavy", "full": "mediapipe_full", "lite": "mediapipe_lite"},
    "rtmpose": {"rtmw-x-l_384x288": "rtmw_high_res"},
}
PREFERRED_LABELS = {
    "mediapipe_heavy": "Mediapipe Heavy",
    "mediapipe_full": "Mediapipe Full",
    "mediapipe_lite": "Mediapipe Lite",
    "rtmw_high_res": "RTMW High Res",
}


# --------------------------------------------------------------------------- helpers


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def canonical_digest(payload: object) -> str:
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# FreeMoCap upgrades have added observation-stage settings with inert default values. They change the
# canonical JSON without changing what the detector does, so they are dropped at their defaults
# before hashing. Otherwise the same detector gets a new key on every FreeMoCap update and cannot
# be compared with earlier recordings of the same capture.
_INERT_EFFECTIVE_DEFAULTS: dict[str, object] = {
    "color_markers": [],
    "color_tracking_enabled": False,
    "color_tracking_use_morphological_ops": True,
}


def normalize_effective_settings(effective_settings: dict) -> dict:
    return {
        key: value
        for key, value in effective_settings.items()
        if key not in _INERT_EFFECTIVE_DEFAULTS or value != _INERT_EFFECTIVE_DEFAULTS[key]
    }


def detector_digest(effective_settings: dict) -> str:
    return canonical_digest(normalize_effective_settings(effective_settings))


def log(message: str) -> None:
    print(message, flush=True)


def camera_geometry_digest(run: dict) -> str:
    """Order-independent digest of a run's camera geometry.

    FreeMoCap does not promise a stable order for ``camera_geometry.<group>``: the Mediapipe run
    lists cam2, cam3 while the RTMW run on the same calibration lists cam3, cam2. Entries are
    identical per camera id, so sorting by id before hashing keeps the "shared calibration" check
    meaningful instead of failing on list order alone.
    """
    canonical = {
        group: sorted(entries, key=lambda camera: str(camera.get("id")))
        for group, entries in run["camera_geometry"].items()
    }
    return canonical_digest(canonical)


def mp4_top_level_boxes(path: Path) -> list[tuple[str, int, int]]:
    size = path.stat().st_size
    boxes: list[tuple[str, int, int]] = []
    with path.open("rb") as handle:
        offset = 0
        while offset < size:
            handle.seek(offset)
            header = handle.read(8)
            if len(header) < 8:
                break
            box_size, kind = struct.unpack(">I4s", header)
            kind = kind.decode("latin-1")
            if box_size == 1:
                box_size = struct.unpack(">Q", handle.read(8))[0]
            elif box_size == 0:
                box_size = size - offset
            boxes.append((kind, offset, box_size))
            offset += box_size
    return boxes


def child_boxes(path: Path, offset: int, size: int) -> list[tuple[str, int, int]]:
    boxes: list[tuple[str, int, int]] = []
    end = offset + size
    position = offset
    with path.open("rb") as handle:
        while position < end:
            handle.seek(position)
            header = handle.read(8)
            if len(header) < 8:
                break
            box_size, kind = struct.unpack(">I4s", header)
            kind = kind.decode("latin-1")
            if box_size == 1:
                box_size = struct.unpack(">Q", handle.read(8))[0]
            elif box_size == 0:
                box_size = end - position
            boxes.append((kind, position, box_size))
            position += box_size
    return boxes


def mp4_info(path: Path) -> dict:
    """Duration, faststart flag, frame count and keyframe interval of the first video track."""
    boxes = mp4_top_level_boxes(path)
    kinds = [box[0] for box in boxes]
    info: dict = {
        "bytes": path.stat().st_size,
        "faststart": ("moov" in kinds and "mdat" in kinds and kinds.index("moov") < kinds.index("mdat")),
    }
    moov = next((box for box in boxes if box[0] == "moov"), None)
    if moov is None:
        return info
    moov_children = child_boxes(path, moov[1] + 8, moov[2] - 8)
    mvhd = next((box for box in moov_children if box[0] == "mvhd"), None)
    if mvhd is not None:
        with path.open("rb") as handle:
            handle.seek(mvhd[1] + 8)
            version = handle.read(4)[0]
            if version == 0:
                handle.read(8)
                timescale = struct.unpack(">I", handle.read(4))[0]
                duration = struct.unpack(">I", handle.read(4))[0]
            else:
                handle.read(16)
                timescale = struct.unpack(">I", handle.read(4))[0]
                duration = struct.unpack(">Q", handle.read(8))[0]
        if timescale:
            info["duration_s"] = duration / timescale
    trak = next((box for box in moov_children if box[0] == "trak"), None)
    if trak is None:
        return info
    mdia = next((box for box in child_boxes(path, trak[1] + 8, trak[2] - 8) if box[0] == "mdia"), None)
    if mdia is None:
        return info
    minf = next((box for box in child_boxes(path, mdia[1] + 8, mdia[2] - 8) if box[0] == "minf"), None)
    if minf is None:
        return info
    stbl = next((box for box in child_boxes(path, minf[1] + 8, minf[2] - 8) if box[0] == "stbl"), None)
    if stbl is None:
        return info
    for kind, offset, size in child_boxes(path, stbl[1] + 8, stbl[2] - 8):
        if kind == "stsz":
            # layout: box header (8) | version+flags (4) | sample_size (4) | sample_count (4)
            with path.open("rb") as handle:
                handle.seek(offset + 16)
                info["frame_count"] = struct.unpack(">I", handle.read(4))[0]
        elif kind == "stss":
            with path.open("rb") as handle:
                handle.seek(offset + 12)
                count = struct.unpack(">I", handle.read(4))[0]
                samples = list(struct.unpack(f">{count}I", handle.read(4 * count)))
            info["keyframe_count"] = len(samples)
            if len(samples) > 1:
                info["max_keyframe_gap"] = max(b - a for a, b in zip(samples, samples[1:]))
    return info


# --------------------------------------------------------------------------- analysis


def read_recording(parquet: Path) -> dict:
    import pyarrow.compute as pc  # noqa: PLC0415
    import pyarrow.parquet as pq  # noqa: PLC0415

    metadata = pq.ParquetFile(parquet).metadata.metadata
    if b"freemocap.recording" not in metadata:
        raise SystemExit(f"{parquet.name}: no freemocap.recording metadata")
    recording = json.loads(metadata[b"freemocap.recording"].decode("utf-8"))
    run_id = str(recording["selected_run_id"])
    run = recording["runs"][run_id]
    group = next(iter(run["processing"]))
    stages = run["processing"][group]["stage_provenance"]["stages"]
    effective = stages["observations"]["effective_settings"]
    detector = effective["tracker_config"]["stages"][0]["keypoint_detectors"][0]

    timestamps = pq.read_table(
        parquet,
        columns=["frame_number", "timestamp_s", "source"],
        filters=[("channel", "=", "TIMESTAMPS")],
    )
    camera_sources = sorted(name for name, source in run["sources"].items() if source["kind"] == "camera")
    fps_values = {run["sources"][name]["definition"]["nominal_fps"] for name in camera_sources}
    if len(fps_values) != 1:
        raise SystemExit(f"{parquet.name}: cameras disagree on nominal fps: {fps_values}")
    fps = float(fps_values.pop())

    leader = timestamps.filter(pc.equal(timestamps.column("source"), camera_sources[0]))
    frames = leader.column("frame_number").to_numpy()
    timestamps_s = leader.column("timestamp_s").to_numpy()
    frame_count = int(len(frames))

    geometry = {camera["id"]: camera for camera in run["camera_geometry"][group]}
    cameras = []
    for ordinal, source_name in enumerate(camera_sources):
        camera_id = source_name.split(":", 1)[1]
        reference = run["reference_frames"].get(f"camera:{camera_id}:image", {})
        calibration_id = reference.get("calibration_camera_id")
        entry = geometry.get(calibration_id, {})
        cameras.append(
            {
                "ordinal": ordinal,
                "camera_id": camera_id,
                "label": f"cam{ordinal}",
                "width": reference.get("width"),
                "height": reference.get("height"),
                "calibration_id": calibration_id,
                "intrinsics": entry.get("intrinsics", {}),
                "extrinsics": entry.get("extrinsics", {}),
            }
        )

    triangulation = stages.get("triangulation", {}).get("effective_settings", {}).get("triangulation_config")
    filtering = stages.get("filtering", {}).get("effective_settings")

    return {
        "recording": recording,
        "run_id": int(run_id),
        "sensor_group": group,
        "effective_settings": effective,
        "detector": detector,
        "detector_type": effective["detector_type"],
        "fps": fps,
        "frame_count": frame_count,
        "first_timestamp_s": float(timestamps_s.min()),
        "last_timestamp_s": float(timestamps_s.max()),
        "cameras": cameras,
        "triangulation": triangulation,
        "filtering": filtering,
        "channels": sorted({channel["kind"] for channel in run["channels"]}),
        "reference_frame": run["reference_frames"].get("calibrated_world", {}),
        "models": sorted(run["models"].keys()),
        "camera_geometry_digest": camera_geometry_digest(run),
    }


def detector_dir_name(info: dict) -> str:
    detector = info["detector"]
    kind = info["detector_type"]
    if kind == "mediapipe":
        name = PREFERRED_DIRS["mediapipe"].get(detector.get("model_complexity"))
        if name:
            return name
    elif kind == "rtmpose":
        name = PREFERRED_DIRS["rtmpose"].get(detector.get("model_name"))
        if name:
            return name
    raw = detector.get("model_name") or detector.get("model_complexity") or info["detector_type"]
    return "".join(character if character.isalnum() else "_" for character in str(raw)).strip("_").lower()


def detector_slug(info: dict) -> str:
    detector = info["detector"]
    if info["detector_type"] == "mediapipe":
        return f"mp-wholebody-{detector.get('model_complexity', 'unknown')}"
    if info["detector_type"] == "rtmpose":
        return str(detector.get("model_name", "rtmpose")).replace("_", "-")
    return info["detector_type"]


def detector_label(info: dict) -> str:
    preferred = PREFERRED_LABELS.get(info["dir"])
    if preferred:
        return preferred
    detector = info["detector"]
    if info["detector_type"] == "mediapipe":
        return f"Mediapipe {str(detector.get('model_complexity', '')).title()}".strip()
    if info["detector_type"] == "rtmpose":
        return f"RTMW {detector.get('model_name', '')}".strip()
    return info["detector_type"]


def variant_key(info: dict) -> str:
    ordinals = "-".join(str(camera["ordinal"]) for camera in info["cameras"])
    triangulation = info["triangulation"] or {}
    rejection = bool(triangulation.get("use_outlier_rejection", False))
    minimum = triangulation.get("minimum_cameras_for_triangulation")
    key = f"cams-{ordinals}__tri-min{minimum}-{'oron' if rejection else 'oroff'}"
    if rejection:
        drop = triangulation.get("maximum_cameras_to_drop")
        target = triangulation.get("target_reprojection_error")
        if drop is not None:
            key += f"-drop{drop}"
        if isinstance(target, float):
            key += f"-t{target:.3f}"
    return key


def rejection_state(triangulation: dict | None) -> str:
    """The outlier-rejection axis value used inside camera_sets[].variants."""
    return "oron" if bool((triangulation or {}).get("use_outlier_rejection", False)) else "oroff"


def rejection_state_from_variant(variant: str) -> str:
    """Recover oron/oroff from a variant stem such as cams-0-1-2-3-4__tri-min3-oroff."""
    match = re.search(r"(?:^|-)or(on|off)(?:-|$)", variant)
    return f"or{match.group(1)}" if match else "oroff"


def normalize_variant_map(value: object) -> dict[str, str]:
    """Accept both the legacy string mapping and the current rejection-state object."""
    if isinstance(value, dict):
        return {str(state): str(stem) for state, stem in value.items() if isinstance(stem, str)}
    if isinstance(value, str):
        return {rejection_state_from_variant(value): value}
    return {}


# --------------------------------------------------------------------------- steps


def transcode(
    source: Path,
    destination: Path,
    *,
    ffmpeg: str,
    crf: int,
    gop: int,
    force: bool,
    scale: str | None = None,
) -> dict:
    if destination.exists() and not force and destination.stat().st_mtime >= source.stat().st_mtime:
        log(f"    keep existing {destination.name}")
        return mp4_info(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(destination.stem + ".partial.mp4")
    command = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(source),
        "-c:v", "libx264", "-crf", str(crf), "-preset", "slow", "-pix_fmt", "yuv420p",
        "-g", str(gop), "-keyint_min", str(gop), "-sc_threshold", "0",
    ]
    if scale:
        # Fit inside WxH without distorting: 1920x1200 into 640x480 becomes 640x400. The player
        # only shows ~300x200, so the smaller proxies cut decode cost without visible loss.
        command += [
            "-vf",
            f"scale={scale}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
        ]
    command += ["-movflags", "+faststart", "-an", str(temporary)]
    log(
        f"    transcode {source.name} -> {destination.name} "
        f"(crf {crf}, gop {gop}{f', scale {scale}' if scale else ''})"
    )
    completed = subprocess.run(command, capture_output=True, text=True)
    if completed.returncode != 0:
        temporary.unlink(missing_ok=True)
        raise SystemExit(f"ffmpeg failed for {source.name}:\n{completed.stderr[-2000:]}")
    temporary.replace(destination)
    return mp4_info(destination)


def reorganize(
    capture: Path,
    *,
    crf: int,
    gop: int,
    force_reencode: bool,
    dry_run: bool,
    scale: str | None = None,
) -> dict:
    from imageio_ffmpeg import get_ffmpeg_exe  # noqa: PLC0415

    ffmpeg = get_ffmpeg_exe()
    log(f"capture: {capture}")
    log(f"ffmpeg : {ffmpeg}")

    # Preserve derived sections written by other tools (build_variants.py) instead of dropping them.
    index_path = capture / "index.json"
    previous = json.loads(index_path.read_text(encoding="utf-8")) if index_path.is_file() else {}
    previous_variants = {
        detector.get("detector_key"): detector["variants"]
        for detector in previous.get("detectors", [])
        if detector.get("variants")
    }

    recordings = []
    for child in sorted(capture.iterdir()):
        if not child.is_dir() or child.name in {"raw", "variants"}:
            continue
        parquet = next(child.glob("*_data.parquet"), None)
        if parquet is None:
            parquet = next(child.glob("archive/*_data.parquet"), None)
        if parquet is not None:
            recordings.append((child, parquet))
    if not recordings:
        raise SystemExit(f"{capture}: no */_data.parquet found")
    log(f"recordings: {len(recordings)}")

    infos = []
    for folder, parquet in recordings:
        info = read_recording(parquet)
        info["source_folder"] = folder
        info["parquet"] = parquet
        info["dir"] = detector_dir_name(info)
        info["detector_key"] = f"{detector_slug(info)}-{detector_digest(info['effective_settings'])[:8]}"
        infos.append(info)
        log(
            f"  {folder.name}: {info['detector_key']} | {len(info['cameras'])} cams | "
            f"{info['frame_count']} frames @ {info['fps']:g} fps | {len(info['channels'])} channels"
        )

    dirs = [info["dir"] for info in infos]
    if len(set(dirs)) != len(dirs):
        raise SystemExit(f"detector folder collision: {dirs}")

    reference = infos[0]
    for info in infos[1:]:
        if info["frame_count"] != reference["frame_count"]:
            raise SystemExit(
                f"frame count differs: {info['dir']}={info['frame_count']} vs reference={reference['frame_count']}"
            )
        if abs(info["fps"] - reference["fps"]) > 1e-9:
            raise SystemExit(f"fps differs: {info['dir']}={info['fps']} vs reference={reference['fps']}")
        if [c["camera_id"] for c in info["cameras"]] != [c["camera_id"] for c in reference["cameras"]]:
            raise SystemExit(f"camera ids differ in {info['dir']}")
        if info["camera_geometry_digest"] != reference["camera_geometry_digest"]:
            raise SystemExit(f"camera geometry differs in {info['dir']} - variants would not be comparable")

    raw_dir = capture / "raw"
    for camera in reference["cameras"]:
        ordinal = camera["ordinal"]
        destination = raw_dir / f"cam{ordinal}.mp4"
        if destination.exists():
            log(f"raw/cam{ordinal}.mp4: already present ({destination.stat().st_size / 1e6:.1f} MB)")
            camera["raw"] = f"raw/cam{ordinal}.mp4"
            continue
        source = next(reference["source_folder"].glob(f"synchronized_videos/*cam{ordinal}.mp4"), None)
        if source is None:
            source = next(reference["source_folder"].glob(f"*synchronized_videos/*cam{ordinal}.mp4"), None)
        if source is None:
            log(f"raw/cam{ordinal}.mp4: no synchronized video found; skipped")
            camera["raw"] = None
            continue
        if dry_run:
            log(f"raw/cam{ordinal}.mp4: would move {source.name}")
            camera["raw"] = f"raw/cam{ordinal}.mp4"
            continue
        raw_dir.mkdir(parents=True, exist_ok=True)
        shutil.move(str(source), destination)
        camera["raw"] = f"raw/cam{ordinal}.mp4"
        log(f"raw/cam{ordinal}.mp4: moved {source.name}")

    for info in infos:
        folder: Path = info["source_folder"]
        target: Path = capture / info["dir"]
        archive = target / "archive"
        originals = archive / "annotated_videos"
        # `media/annotated` holds whatever the viewer loads by default (scaled when --scale is
        # given). The original-resolution derived videos live beside it in
        # `media/annotated-highres`, preserving both so a higher-res mode can be added later.
        media_name = "annotated"
        media_dir = target / "media" / media_name
        highres_dir = target / "media" / "annotated-highres"
        log(f"{info['dir']}/")

        if not dry_run:
            archive.mkdir(parents=True, exist_ok=True)
            media_dir.mkdir(parents=True, exist_ok=True)

        parquet_destination = archive / info["parquet"].name
        if info["parquet"].resolve() != parquet_destination.resolve():
            if parquet_destination.exists():
                info["parquet"].unlink()
                log(f"  archive: {info['parquet'].name} already archived; removed duplicate")
            elif dry_run:
                log(f"  archive: would move {info['parquet'].name}")
            else:
                shutil.move(str(info["parquet"]), parquet_destination)
                log(f"  archive: moved {info['parquet'].name}")
        info["archive_parquet"] = parquet_destination

        for inventory in sorted(folder.glob("*_recording_info.json")):
            destination = archive / inventory.name
            if destination.exists():
                inventory.unlink()
                continue
            if dry_run:
                log(f"  archive: would move {inventory.name}")
                continue
            shutil.move(str(inventory), destination)
            log(f"  archive: moved {inventory.name}")

        annotated_source = folder / "annotated_videos"
        if annotated_source.is_dir():
            for video in sorted(annotated_source.iterdir()):
                destination = originals / video.name
                if destination.exists():
                    log(f"  archive: {video.name} already archived; removed duplicate")
                    if not dry_run:
                        video.unlink()
                    continue
                if dry_run:
                    log(f"  archive: would move {video.name}")
                    continue
                originals.mkdir(parents=True, exist_ok=True)
                shutil.move(str(video), destination)
            if not dry_run:
                try:
                    annotated_source.rmdir()
                except OSError:
                    pass

        sync_source = folder / "synchronized_videos"
        if sync_source.is_dir():
            for video in sorted(sync_source.iterdir()):
                ordinal = next(
                    (camera["ordinal"] for camera in info["cameras"]
                     if video.stem == Path(camera["camera_id"]).stem),
                    None,
                )
                twin = raw_dir / f"cam{ordinal}.mp4" if ordinal is not None else None
                if twin is not None and twin.exists():
                    if dry_run:
                        log(f"  dedupe: would compare {video.name}")
                    elif sha256(video) == sha256(twin):
                        video.unlink()
                        log(f"  dedupe: removed duplicate {video.name}")
                    else:
                        log(f"  WARNING: {video.name} differs from raw/{twin.name}; kept")
                elif dry_run:
                    log(f"  dedupe: would compare {video.name}")
            if not dry_run:
                try:
                    sync_source.rmdir()
                except OSError:
                    pass

        log("  media/annotated/")
        originals_present = originals if originals.is_dir() else annotated_source

        # First scaled run: demote the existing full-resolution derivations so the proxies can
        # take over the canonical `annotated` folder without losing the high-res copies.
        if (
            scale
            and media_dir.is_dir()
            and any(media_dir.glob("*.mp4"))
            and not highres_dir.exists()
            and not dry_run
        ):
            media_dir.rename(highres_dir)
            log(f"    moved full-resolution media to {highres_dir.name}/")

        media_entries = []
        for camera in info["cameras"]:
            ordinal = camera["ordinal"]
            original = next(originals_present.glob(f"*cam{ordinal}.mp4*.mp4"), None)
            if original is None:
                log(f"    cam{ordinal}: no annotated original; skipped")
                continue
            destination = media_dir / f"cam{ordinal}.annotated.mp4"
            if dry_run:
                log(f"    cam{ordinal}: would transcode {original.name} -> {destination.name}")
                continue
            details = transcode(
                original,
                destination,
                ffmpeg=ffmpeg,
                crf=crf,
                gop=gop,
                force=force_reencode,
                scale=scale,
            )
            media_entries.append(
                {
                    "camera_ordinal": ordinal,
                    "path": f"{info['dir']}/media/{media_name}/{destination.name}",
                    "bytes": details["bytes"],
                    "duration_s": details.get("duration_s"),
                    "frame_count": details.get("frame_count"),
                    "faststart": details.get("faststart"),
                    "max_keyframe_gap": details.get("max_keyframe_gap"),
                    "sha256": sha256(destination),
                }
            )
        info["media_entries"] = media_entries

        if not dry_run and folder.resolve() != target.resolve():
            for leftover in sorted(folder.iterdir()):
                if leftover.is_dir() and not any(leftover.iterdir()):
                    leftover.rmdir()
            try:
                folder.rmdir()
                log(f"  removed empty source folder {folder.name}")
            except OSError:
                log(f"  NOTE: {folder.name} still has content; left in place")

    if dry_run:
        log("dry run: nothing written")
        return {}

    cameras_out = []
    for camera in reference["cameras"]:
        raw_relative = camera.get("raw")
        raw_path = capture / raw_relative if raw_relative else None
        media = {}
        for info in infos:
            entry = next((e for e in info["media_entries"] if e["camera_ordinal"] == camera["ordinal"]), None)
            if entry:
                media[info["detector_key"]] = entry["path"]
        cameras_out.append(
            {
                "ordinal": camera["ordinal"],
                "camera_id": camera["camera_id"],
                "label": camera["label"],
                "width": camera["width"],
                "height": camera["height"],
                "calibration_id": camera["calibration_id"],
                "raw": raw_relative,
                "raw_bytes": raw_path.stat().st_size if raw_path and raw_path.exists() else None,
                "raw_sha256": sha256(raw_path) if raw_path and raw_path.exists() else None,
                "intrinsics": camera["intrinsics"],
                "extrinsics": camera["extrinsics"],
                "media": media,
            }
        )

    detectors_out = []
    for info in infos:
        parquet_path: Path = info["archive_parquet"]
        archive_dir = capture / info["dir"] / "archive"
        inventory = next(iter(sorted(archive_dir.glob("*_recording_info.json"))), None)
        detectors_out.append(
            {
                "detector_key": info["detector_key"],
                "label": detector_label(info),
                "dir": info["dir"],
                "detector_type": info["detector_type"],
                "detector": info["detector"],
                "effective_settings_sha256": detector_digest(info["effective_settings"]),
                "channels": info["channels"],
                "archive": {
                    "parquet": str(parquet_path.relative_to(capture)).replace("\\", "/"),
                    "bytes": parquet_path.stat().st_size,
                    "sha256": sha256(parquet_path),
                    "recording_info": (
                        str(inventory.relative_to(capture)).replace("\\", "/") if inventory else None
                    ),
                    "recording_id": info["recording"]["recording_id"],
                    "runs": [
                        {
                            "run_id": info["run_id"],
                            "variant": variant_key(info),
                            "camera_set": "-".join(str(c["ordinal"]) for c in info["cameras"]),
                            "camera_count": len(info["cameras"]),
                            "frame_count": info["frame_count"],
                            "triangulation": info["triangulation"],
                            "filtering": info["filtering"],
                        }
                    ],
                },
                "media": {
                    "annotated_dir": f"{info['dir']}/media/{media_name}",
                    "annotated_highres_dir": (
                        f"{info['dir']}/media/annotated-highres" if highres_dir.is_dir() else None
                    ),
                    "encoding": {
                        "codec": "h264",
                        "crf": crf,
                        "gop": gop,
                        "faststart": True,
                        "audio": False,
                        "scale": scale or "source",
                    },
                    "files": info["media_entries"],
                },
                # Written by build_variants.py; preserved here so re-running this tool cannot drop it.
                **(
                    {"variants": previous_variants[info["detector_key"]]}
                    if info["detector_key"] in previous_variants
                    else {}
                ),
            }
        )

    full_camera_set = "-".join(str(c["ordinal"]) for c in reference["cameras"])
    previous_full = next(
        (
            entry
            for entry in previous.get("camera_sets", [])
            if entry.get("camera_set") == full_camera_set
        ),
        {},
    )
    previous_full_variants = previous_full.get("variants") or {}
    full_variants: dict[str, dict[str, str]] = {}
    for info in infos:
        detector_key = info["detector_key"]
        merged = normalize_variant_map(previous_full_variants.get(detector_key))
        merged[rejection_state(info["triangulation"])] = variant_key(info)
        full_variants[detector_key] = merged

    camera_sets_out = [
        {
            "camera_set": full_camera_set,
            "label": f"All {len(reference['cameras'])} cameras",
            "camera_ids": [c["camera_id"] for c in reference["cameras"]],
            "variants": full_variants,
        }
    ]
    # Camera subsets and other rejection variants are produced by merge_camera_subset.py. Their
    # variants are preserved above, so keep those camera_sets entries too instead of reducing the
    # selector to the full set.
    known_variants = {
        variant["variant"]
        for variants in previous_variants.values()
        for variant in variants
    }
    for detector in detectors_out:
        known_variants.update(variant["variant"] for variant in detector.get("variants", []))
    for entry in previous.get("camera_sets", []):
        camera_set = entry.get("camera_set")
        if not camera_set or camera_set == full_camera_set:
            continue
        variants = entry.get("variants") or {}
        normalized = {
            detector_key: normalize_variant_map(mapping)
            for detector_key, mapping in variants.items()
        }
        if normalized and all(
            stem in known_variants
            for mapping in normalized.values()
            for stem in mapping.values()
        ):
            camera_sets_out.append({**entry, "variants": normalized})

    index = {
        "schema_version": SCHEMA_VERSION,
        "capture_id": capture.name,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "skellyshowcase tools/reorganize.py",
        "source": {
            "note": "one FreeMoCap recording per detector, same footage and calibration",
            "recording_count": len(infos),
            "camera_geometry_sha256": reference["camera_geometry_digest"],
            "shared_calibration": len({info["camera_geometry_digest"] for info in infos}) == 1,
            "models": reference["models"],
        },
        "timing": {
            "fps_nominal": reference["fps"],
            "frame_count": reference["frame_count"],
            "duration_s": round(reference["frame_count"] / reference["fps"], 6),
            "first_timestamp_s": reference["first_timestamp_s"],
            "last_timestamp_s": reference["last_timestamp_s"],
        },
        "sensor_group": reference["sensor_group"],
        "reference_frame": {
            "name": reference["reference_frame"].get("name", "calibrated_world"),
            "units": reference["reference_frame"].get("units"),
            "basis": reference["reference_frame"].get("basis"),
        },
        "camera_count": len(cameras_out),
        "cameras": cameras_out,
        "camera_sets": camera_sets_out,
        "detectors": detectors_out,
    }

    index_path = capture / "index.json"
    index_path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    log(f"wrote {index_path.name}")
    return index


def main() -> int:
    parser = argparse.ArgumentParser(description="Reorganize FreeMoCap recordings into a capture bundle")
    parser.add_argument("capture", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--crf", type=int, default=26)
    parser.add_argument("--gop", type=int, default=12)
    parser.add_argument("--force-reencode", action="store_true")
    parser.add_argument(
        "--scale",
        default=None,
        metavar="WxH",
        help="Fit annotated proxies inside this box, preserving aspect (e.g. 640x480)",
    )
    arguments = parser.parse_args()
    capture = arguments.capture.expanduser().resolve()
    if not capture.is_dir():
        raise SystemExit(f"not a directory: {capture}")
    reorganize(
        capture,
        crf=arguments.crf,
        gop=arguments.gop,
        force_reencode=arguments.force_reencode,
        dry_run=arguments.dry_run,
        scale=arguments.scale,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
