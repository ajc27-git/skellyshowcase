import { useEffect, useState } from 'react'
import type { SelectConfig } from './components/Picker'
import { TopBar } from './components/TopBar'
import { Viewer } from './components/Viewer'
import { useCaptureIndex, useCatalog } from './hooks/useCapture'

const CAPTURE_ROUTE = /^#\/?c\/([^/?#]+)/

/** Read `#/c/<capture_id>` so a link identifies the capture directly. */
function captureIdFromHash(): string | null {
  const match = CAPTURE_ROUTE.exec(window.location.hash)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

export function App() {
  const catalog = useCatalog()
  const captures = catalog.data?.captures ?? []

  const [capturePath, setCapturePath] = useState(() => captureIdFromHash() ?? '')

  // Validate the current selection once the catalog is available. The hash is only read here when
  // the current path is invalid (first load or a stale/unknown link); hash edits are handled by the
  // listener below. Reading the hash on every render would fight the sync effect when the user
  // picks a different capture: the old hash would immediately revert the new selection.
  useEffect(() => {
    if (!captures.length) return
    if (captures.some((entry) => entry.path === capturePath)) return
    const requested = captureIdFromHash()
    const match = requested
      ? captures.find((entry) => entry.capture_id === requested || entry.path === requested)
      : undefined
    setCapturePath(match ? match.path : captures[0].path)
  }, [captures, capturePath])

  // Keep the address bar shareable. replaceState avoids polluting history when switching captures.
  useEffect(() => {
    if (!capturePath) return
    const target = `#/c/${encodeURIComponent(capturePath)}`
    if (window.location.hash !== target) {
      window.history.replaceState(null, '', target)
    }
  }, [capturePath])

  // A pasted or edited hash selects a different capture without a reload.
  useEffect(() => {
    const onHashChange = () => {
      const requested = captureIdFromHash()
      if (!requested) return
      const match = captures.find(
        (entry) => entry.capture_id === requested || entry.path === requested,
      )
      if (match && match.path !== capturePath) setCapturePath(match.path)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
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
