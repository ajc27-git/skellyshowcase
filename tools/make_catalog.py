"""Generate catalog.json from a directory of capture bundles.

The browser cannot list a directory over plain HTTP, so the set of captures has to be
enumerated ahead of time. Every subdirectory containing an ``index.json`` becomes one entry.

Usage:
    python tools/make_catalog.py <data_dir> [--output <data_dir>/catalog.json]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SCHEMA_VERSION = 1

# The viewer opens the first catalog entry, so this capture leads the list. Keeping the pin here
# means regenerating the catalog preserves the default instead of reverting to alphabetical order.
DEFAULT_FIRST_CAPTURE = "Treadmill_4cam_1200p_90fps"


def build_catalog(data_dir: Path) -> dict:
    captures = []
    for child in sorted(data_dir.iterdir()):
        index_path = child / "index.json"
        if not index_path.is_file():
            continue
        try:
            index = json.loads(index_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as error:
            print(f"skipped {child.name}: index.json is not valid JSON ({error})", file=sys.stderr)
            continue
        detectors = index.get("detectors", [])
        captures.append(
            {
                "capture_id": index.get("capture_id", child.name),
                "path": child.name,
                "camera_count": index.get("camera_count"),
                "frame_count": index.get("timing", {}).get("frame_count"),
                "fps_nominal": index.get("timing", {}).get("fps_nominal"),
                "detectors": [
                    {"detector_key": detector.get("detector_key"), "label": detector.get("label")}
                    for detector in detectors
                ],
            }
        )
    if not captures:
        raise SystemExit(f"{data_dir}: no subdirectory contains an index.json")
    # Alphabetical, except the pinned capture (by capture_id) which leads the list.
    captures.sort(
        key=lambda capture: (
            capture["capture_id"] != DEFAULT_FIRST_CAPTURE,
            capture["capture_id"],
        )
    )
    return {"schema_version": SCHEMA_VERSION, "captures": captures}


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate catalog.json for SkellyShowcase")
    parser.add_argument("data_dir", type=Path)
    parser.add_argument("--output", type=Path, default=None)
    arguments = parser.parse_args()
    data_dir = arguments.data_dir.expanduser().resolve()
    if not data_dir.is_dir():
        raise SystemExit(f"not a directory: {data_dir}")
    catalog = build_catalog(data_dir)
    output = arguments.output or data_dir / "catalog.json"
    output.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {output} ({len(catalog['captures'])} capture(s))")
    for capture in catalog["captures"]:
        labels = ", ".join(detector["label"] or "?" for detector in capture["detectors"])
        print(
            f"  {capture['capture_id']}: {capture['camera_count']} cams, "
            f"{capture['frame_count']} frames @ {capture['fps_nominal']:g} fps [{labels}]"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
