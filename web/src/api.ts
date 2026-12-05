import { assetUrl } from './config'
import type { CaptureIndex, Catalog } from './types'

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { signal, cache: 'no-store' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error(
      `Could not reach ${url}. Is the data server running? "python tools/serve_data.py data"`,
    )
  }
  if (!response.ok) {
    throw new Error(`${url} returned ${response.status} ${response.statusText}`)
  }
  return (await response.json()) as T
}

export function fetchCatalog(signal?: AbortSignal): Promise<Catalog> {
  return getJson<Catalog>(assetUrl('catalog.json'), signal)
}

export function fetchCaptureIndex(capture: string, signal?: AbortSignal): Promise<CaptureIndex> {
  return getJson<CaptureIndex>(assetUrl(`${capture}/index.json`), signal)
}
