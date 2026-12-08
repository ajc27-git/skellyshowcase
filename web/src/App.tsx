import { useEffect, useState } from 'react'
import type { SelectConfig } from './components/Picker'
import { TopBar } from './components/TopBar'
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

  const error = catalog.error ?? capture.error
  const loading = catalog.loading || capture.loading

  const captureSelect: SelectConfig = {
    value: capturePath,
    options: captures.map((entry) => ({ value: entry.path, label: entry.capture_id })),
    onChange: setCapturePath,
    disabled: !captures.length,
  }

  return (
    <div className="app">
      {index ? (
        <Viewer
          key={capturePath}
          capturePath={capturePath}
          index={index}
          captureSelect={captureSelect}
        />
      ) : (
        <TopBar capture={captureSelect} status={loading && !error ? 'Loading…' : undefined} />
      )}

      {error && <p className="notice error">{error}</p>}
    </div>
  )
}
