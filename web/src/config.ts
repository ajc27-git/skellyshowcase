const rawBase = import.meta.env.VITE_DATA_BASE_URL ?? 'http://127.0.0.1:8877'

/** Base URL of the directory that holds catalog.json and the capture folders. */
export const DATA_BASE_URL = String(rawBase).replace(/\/+$/, '')

/** Absolute URL for a path relative to the data root, e.g. "Basic_5cam.../index.json". */
export function assetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '')
  return `${DATA_BASE_URL}/${clean}`
}
