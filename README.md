# skellyshowcase

A web viewer for motion-capture results produced by
[FreeMoCap](https://github.com/freemocap/freemocap): the annotated camera videos, a 3D view of the
reconstructed markers, and small charts, all driven by one frame clock — with side-by-side
comparison of two reconstruction variants of the same capture.

Data lives on Hugging Face; the site is a static app on GitHub Pages.

## Documentation

* [docs/architecture.md](docs/architecture.md) — application design: frame clock, layout,
  components, comparison model, 3D viewport, charts, loading budgets, milestones.
* [docs/data-format.md](docs/data-format.md) — the bundle format: identity keys, hosting layout,
  file specifications, variant generation rules, measured sizes.

## Tools

```bash
pip install pyarrow imageio-ffmpeg

python tools/reorganize.py <capture_dir>      # FreeMoCap folders -> capture bundle
python tools/build_variants.py <capture_dir>  # compact marker parquet per detector (3D viewer)
python tools/verify_bundle.py <capture_dir>   # 155 checks, exit 0 only when clean
python tools/make_catalog.py data             # regenerate data/catalog.json
```

`reorganize.py` is idempotent and never modifies a Parquet or an `archive/` file.

## Running the viewer

Two processes: a static server for the data, and Vite for the app. The browser cannot read
`D:\...` paths, and `python -m http.server` cannot serve byte ranges, so `serve_data.py` exists.

```bash
# terminal 1 — data (Range + CORS, mirrors the Hugging Face behaviour)
python tools/serve_data.py data --port 8877

# terminal 2 — app
cd web && npm install && npm run dev      # http://localhost:5173
```

Point the app somewhere else with `VITE_DATA_BASE_URL` (see `web/.env.example`); in production it
is the Hugging Face `resolve/main` prefix.

Controls: play/pause, ±1 frame, first/last frame, and a seek slider. The playback bar is sticky, so
it stays reachable while the page scrolls. Keyboard: `Space` play/pause, `←`/`→` one frame,
`Home`/`End` first/last.

## Status

Implemented: the organizer, the verifier, the catalog generator, the data server, and a first
draft of the viewer — capture selector, detector selector, sticky transport, five annotated videos
on one frame clock, and a 3D marker panel fed by the compact per-variant Parquet.

Not yet: charts, the two side columns of the detail panel, and side-by-side comparison of two
datasets.