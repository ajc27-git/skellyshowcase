import { useEffect, useState } from 'react'
import type { SelectConfig } from './components/Picker'
import { Viewer } from './components/Viewer'
import { useCaptureIndex, useCatalog } from './hooks/useCapture'

export function App() {
  const catalog = useCatalog()
  const captures = catalog.data?.captures ?? []

  const [capturePath, setCapturePath] = useState('')
  useEffect(() => {
    if (!capturePath && captures.length) setCapturePath(captures[0].path)
  }, [captures, capturePath])

  const capture = useCaptureIndex(capturePath || null)
  const index = capture.data

  const [detectorKey, setDetectorKey] = useState('')
  useEffect(() => {
    if (!index) return
    const keys = index.detectors.map((detector) => detector.detector_key)
    if (!keys.includes(detectorKey)) setDetectorKey(keys[0] ?? '')
  }, [index, detectorKey])

  const detector = index?.detectors.find((entry) => entry.detector_key === detectorKey)

  const error = catalog.error ?? capture.error
  const loading = catalog.loading || capture.loading

  const captureSelect: SelectConfig = {
    value: capturePath,
    options: captures.map((entry) => ({ value: entry.path, label: entry.capture_id })),
    onChange: (value) => {
      setDetectorKey('')
      setCapturePath(value)
    },
    disabled: !captures.length,
  }

  const detectorSelect: SelectConfig = {
    value: detectorKey,
    options: (index?.detectors ?? []).map((entry) => ({
      value: entry.detector_key,
      label: entry.label,
    })),
    onChange: setDetectorKey,
    disabled: !index,
  }

  return (
    <div className="app">
      {index && detector ? (
        <Viewer
          key={`${capturePath}:${detectorKey}`}
          capturePath={capturePath}
          index={index}
          detector={detector}
          captureSelect={captureSelect}
          detectorSelect={detectorSelect}
        />
      ) : (
        <section className="top-bar" aria-label="Loading">
          <h1 className="app-title">SkellyShowcase</h1>
          {loading && !error && <span className="stat-value">Loading…</span>}
        </section>
      )}

      {error && <p className="notice error">{error}</p>}
    </div>
  )
}
