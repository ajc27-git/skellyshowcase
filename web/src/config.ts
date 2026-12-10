const rawBase = import.meta.env.VITE_DATA_BASE_URL ?? 'http://127.0.0.1:8877'

/** Base URL of the directory that holds the capture folders. */
export const DATA_BASE_URL = String(rawBase).replace(/\/+$/, '')

/**
 * The catalog is small and curated, so it ships with the site (web/public/catalog.json) rather
 * than living next to the heavy capture data. In dev, VITE_CATALOG_URL can override it.
 */
const rawCatalog = import.meta.env.VITE_CATALOG_URL
const siteBase = import.meta.env.BASE_URL ?? './'
export const CATALOG_URL = rawCatalog
  ? String(rawCatalog)
  : `${siteBase.endsWith('/') ? siteBase : `${siteBase}/`}catalog.json`

/** Absolute URL for a path relative to the data root, e.g. "Basic_5cam.../index.json". */
export function assetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '')
  return `${DATA_BASE_URL}/${clean}`
}
