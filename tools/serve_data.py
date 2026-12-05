"""Serve a capture directory over HTTP with Range support and permissive CORS.

``python -m http.server`` cannot serve byte ranges, and a browser needs them to seek inside an
MP4. Hugging Face does honour Range and echoes CORS, so this mirrors the deployment target and
lets the viewer be developed against the same behaviour it will meet in production.

Usage:
    python tools/serve_data.py <data_dir> [--port 8877] [--host 127.0.0.1]
"""
from __future__ import annotations

import argparse
import mimetypes
import os
import re
import sys
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RANGE_PATTERN = re.compile(r"^bytes=(\d*)-(\d*)$")

EXTRA_TYPES = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".parquet": "application/octet-stream",
    ".json": "application/json",
    ".js": "text/javascript",
}


class RangeRequestHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        pass

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        self.send_header("Access-Control-Allow-Headers", "Range")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def guess_type(self, path: str | os.PathLike[str]) -> str:
        suffix = Path(str(path)).suffix.lower()
        if suffix in EXTRA_TYPES:
            return EXTRA_TYPES[suffix]
        guessed, _ = mimetypes.guess_type(str(path))
        return guessed or "application/octet-stream"

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = Path(self.translate_path(self.path))
        if path.is_dir():
            super().do_GET()
            return
        if not path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return

        size = path.stat().st_size
        header = self.headers.get("Range")
        match = RANGE_PATTERN.match(header.strip()) if header else None
        if match is None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Length", str(size))
            self.end_headers()
            with path.open("rb") as handle:
                while chunk := handle.read(1 << 16):
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError):
                        return
            return

        raw_start, raw_end = match.groups()
        if raw_start:
            start = int(raw_start)
            end = int(raw_end) if raw_end else size - 1
        else:
            # Suffix form: bytes=-N means the final N bytes.
            if not raw_end:
                self.send_error(HTTPStatus.BAD_REQUEST, "Malformed Range")
                return
            start = max(size - int(raw_end), 0)
            end = size - 1
        if start >= size or end < start:
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        end = min(end, size - 1)
        length = end - start + 1

        self.send_response(HTTPStatus.PARTIAL_CONTENT)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(length))
        self.end_headers()
        with path.open("rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining > 0:
                chunk = handle.read(min(1 << 16, remaining))
                if not chunk:
                    return
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                remaining -= len(chunk)


def main() -> int:
    parser = argparse.ArgumentParser(description="Serve a capture directory with Range support")
    parser.add_argument("data_dir", type=Path)
    parser.add_argument("--port", type=int, default=8877)
    parser.add_argument("--host", default="127.0.0.1")
    arguments = parser.parse_args()
    data_dir = arguments.data_dir.expanduser().resolve()
    if not data_dir.is_dir():
        raise SystemExit(f"not a directory: {data_dir}")
    handler = lambda *args, **kwargs: RangeRequestHandler(*args, directory=str(data_dir), **kwargs)  # noqa: E731
    server = ThreadingHTTPServer((arguments.host, arguments.port), handler)
    print(f"serving {data_dir}")
    print(f"  http://{arguments.host}:{arguments.port}/catalog.json")
    print("Ctrl+C to stop")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
