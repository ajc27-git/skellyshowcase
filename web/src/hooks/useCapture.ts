import { useEffect, useState } from 'react'
import { fetchCaptureIndex, fetchCatalog } from '../api'
import type { CaptureIndex, Catalog } from '../types'

interface LoadState<T> {
  data: T | null
  error: string | null
  loading: boolean
}

const idle: LoadState<never> = { data: null, error: null, loading: false }

export function useCatalog(): LoadState<Catalog> {
  const [state, setState] = useState<LoadState<Catalog>>({ ...idle, loading: true })

  useEffect(() => {
    const controller = new AbortController()
    setState({ data: null, error: null, loading: true })
    fetchCatalog(controller.signal)
      .then((catalog) => setState({ data: catalog, error: null, loading: false }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ data: null, error: error instanceof Error ? error.message : String(error), loading: false })
      })
    return () => controller.abort()
  }, [])

  return state
}

export function useCaptureIndex(capturePath: string | null): LoadState<CaptureIndex> {
  const [state, setState] = useState<LoadState<CaptureIndex>>(idle)

  useEffect(() => {
    if (!capturePath) {
      setState(idle)
      return
    }
    const controller = new AbortController()
    setState({ data: null, error: null, loading: true })
    fetchCaptureIndex(capturePath, controller.signal)
      .then((index) => setState({ data: index, error: null, loading: false }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ data: null, error: error instanceof Error ? error.message : String(error), loading: false })
      })
    return () => controller.abort()
  }, [capturePath])

  return state
}
