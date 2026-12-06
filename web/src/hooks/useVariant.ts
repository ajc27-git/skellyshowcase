import { useEffect, useState } from 'react'
import { loadMarkers, type MarkerData } from '../markers/loadMarkers'

interface VariantState {
  data: MarkerData | null
  loading: boolean
  error: string | null
}

/**
 * One fetch of a variant Parquet, shared by the 3D viewer and the charts.
 *
 * Both need the same decoded frame data, and the file is several megabytes, so it is loaded once
 * here instead of once per panel. Superseded loads are aborted rather than queued.
 */
export function useVariant(url: string | null): VariantState {
  const [state, setState] = useState<VariantState>({ data: null, loading: false, error: null })

  useEffect(() => {
    if (!url) {
      setState({ data: null, loading: false, error: null })
      return
    }
    const controller = new AbortController()
    setState({ data: null, loading: true, error: null })
    loadMarkers(url, controller.signal)
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return
        setState({
          data: null,
          loading: false,
          error: failure instanceof Error ? failure.message : String(failure),
        })
      })
    return () => controller.abort()
  }, [url])

  return state
}
