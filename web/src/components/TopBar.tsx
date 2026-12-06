import { Picker, type SelectConfig } from './Picker'

interface Props {
  capture: SelectConfig
  detector: SelectConfig
  fps: number
}

/** Sticky top panel: identity and dataset selection. Transport lives in its own bottom panel. */
export function TopBar({ capture, detector, fps }: Props) {
  return (
    <section className="top-bar" aria-label="Capture selection">
      <h1 className="app-title">SkellyShowcase</h1>

      <Picker id="capture" label="Capture" {...capture} />
      <Picker id="detector" label="Detector" {...detector} />

      <div className="stat">
        <span className="picker-label">Framerate</span>
        <span className="stat-value">{fps.toFixed(2)} fps</span>
      </div>
    </section>
  )
}
