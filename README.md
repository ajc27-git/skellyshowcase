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
pip install pyarrow imageio-ffmpeg huggingface_hub

python tools/reorganize.py <capture_dir> [--scale 640x480]  # FreeMoCap folders -> capture bundle
python tools/build_variants.py <capture_dir>               # compact marker parquet per detector
python tools/verify_bundle.py <capture_dir>                # 150+ invariants, exit 0 only when clean
python tools/make_catalog.py <data_dir> --output web/public/catalog.json
```

`<data_dir>` is the folder that holds the capture folders. `reorganize.py` is idempotent and never
modifies a Parquet or an `archive/` file. `--scale` writes the videos the viewer loads by default
to `media/annotated/` and keeps the original-resolution derivations in `media/annotated-highres/`.

## Running the viewer

Two processes: a static server for the data, and Vite for the app. The browser cannot read
`D:\...` paths, and `python -m http.server` cannot serve byte ranges, so `serve_data.py` exists.

```bash
# terminal 1 — data (Range + CORS, mirrors the Hugging Face behaviour)
python tools/serve_data.py <data_dir> --port 8877

# terminal 2 — app
cd web && npm install && npm run dev      # http://localhost:5173
```

Point the app somewhere else with `VITE_DATA_BASE_URL` (see `web/.env.example`); in production it
is the Hugging Face `resolve/main/captures` prefix. The catalog is served by the site itself from
`web/public/catalog.json`; `VITE_CATALOG_URL` can override it for local experiments.

Controls: play/pause, ±1 frame, first/last frame, and a seek slider. The playback bar is sticky, so
it stays reachable while the page scrolls. Keyboard: `Space` play/pause, `←`/`→` one frame,
`Home`/`End` first/last. Each capture has a shareable URL of the form
`https://<owner>.github.io/skellyshowcase/#/c/<capture_id>`.

## Deployment

The site is built and published by `.github/workflows/pages.yml` from `web/`; the data is on Hugging
Face. The only account-specific setting is the repository variable `VITE_DATA_BASE_URL`
(Settings → Secrets and variables → Actions → Variables), for example
`https://huggingface.co/datasets/<owner>/<repo>/resolve/main/captures`.

1. Enable **Settings → Pages → Source: GitHub Actions**.
2. Set `VITE_DATA_BASE_URL` to the Hugging Face dataset prefix.
3. Push to `main` (or run the workflow manually).

To deploy the same code under another GitHub/Hugging Face account:

1. Create the public dataset repo and upload the publish tree:
   `captures/<capture_id>/{index.json,<detector>/variants,<detector>/media/annotated}`.
   Do not upload `raw/`, `archive/`, or `annotated-highres/` unless you intend to serve them.
2. Regenerate `web/public/catalog.json` for that dataset.
3. Set the new repository's `VITE_DATA_BASE_URL` variable and enable Pages.

Capture links contain only `capture_id`, so they survive an account move; only the site host
changes. Hugging Face echoes the requesting origin for CORS, so a new `*.github.io` origin works
without changes.

## Status

Implemented: the organizer (including scaled video proxies), the verifier, the catalog generator,
the data server, and the viewer — capture/detector/model/camera-set selection, an outlier-rejection
On/Off selector, the frame clock, annotated videos, 3D markers with Body/Face/Hands toggles, charts
with click-to-seek, and side-by-side comparison of two datasets with analogous D1→D2 chart
selections. The app is deployed on GitHub Pages with media and marker data on Hugging Face.

Not yet: a high-resolution video toggle, per-capture social preview pages, and publishing
automation beyond the manual Hugging Face upload.