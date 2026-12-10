import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createMarkerScene,
  markerCategoryOf,
  MARKER_CATEGORIES,
  type CategoryVisibility,
  type MarkerCategory,
  type MarkerLayer,
  type MarkerScene,
} from '../markers/createMarkerScene'
import { DATASET_COLORS } from '../markers/colors'
import type { MarkerData } from '../markers/loadMarkers'

const CATEGORY_LABELS: Record<MarkerCategory, string> = {
  body: 'Body',
  face: 'Face',
  hands: 'Hands',
}

const ALL_VISIBLE: CategoryVisibility = { body: true, face: true, hands: true }

interface Props {
  data: MarkerData | null
  /** Optional second dataset, drawn simultaneously in comparison mode. */
  data2?: MarkerData | null
  loading: boolean
  error: string | null
  frame: number
}

export function MarkerViewer3D({ data, data2 = null, loading, error, frame }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<MarkerScene | null>(null)
  const comparison = Boolean(data2)
  const [visibleCategories, setVisibleCategories] = useState<CategoryVisibility>(ALL_VISIBLE)
  const visibleCategoriesRef = useRef(visibleCategories)

  // Which categories actually occur in the loaded datasets, so absent groups are disabled.
  const availableCategories = useMemo(() => {
    const available: CategoryVisibility = { body: false, face: false, hands: false }
    for (const dataset of [data, data2]) {
      if (!dataset) continue
      for (const name of dataset.names) available[markerCategoryOf(name)] = true
    }
    return available
  }, [data, data2])

  // Declared before the scene-creation effect so the ref is current when a scene is (re)built.
  useEffect(() => {
    visibleCategoriesRef.current = visibleCategories
    sceneRef.current?.setCategoryVisibility(visibleCategories)
  }, [visibleCategories])

  useEffect(() => {
    const container = containerRef.current
    if (!container || !data) return
    const layers: MarkerLayer[] = [
      {
        data,
        markerColor: DATASET_COLORS.d1.marker,
        boneColor: DATASET_COLORS.d1.bone,
        centerOfMassColor: DATASET_COLORS.d1.centerOfMass,
      },
    ]
    if (data2) {
      layers.push({
        data: data2,
        markerColor: DATASET_COLORS.d2.marker,
        boneColor: DATASET_COLORS.d2.bone,
        centerOfMassColor: DATASET_COLORS.d2.centerOfMass,
      })
    }
    const scene = createMarkerScene(container, layers)
    scene.setCategoryVisibility(visibleCategoriesRef.current)
    sceneRef.current = scene
    return () => {
      scene.dispose()
      sceneRef.current = null
    }
  }, [data, data2])

  useEffect(() => {
    sceneRef.current?.updateFrame(frame)
  }, [frame, data, data2])

  return (
    <div className="marker-viewer">
      <div className="marker-canvas" ref={containerRef} />
      {data && !error && (
        <div className="marker-categories" role="group" aria-label="Marker categories">
          {MARKER_CATEGORIES.map((category) => (
            <label className="marker-category" key={category}>
              <input
                type="checkbox"
                checked={visibleCategories[category]}
                disabled={!availableCategories[category]}
                onChange={(event) =>
                  setVisibleCategories((current) => ({
                    ...current,
                    [category]: event.target.checked,
                  }))
                }
              />
              {CATEGORY_LABELS[category]}
            </label>
          ))}
        </div>
      )}
      {comparison && (
        <div className="marker-legend" aria-label="Dataset colors">
          <span className="marker-legend-item">
            <span className="marker-legend-swatch" style={{ background: DATASET_COLORS.d1.marker }} />
            D1
          </span>
          <span className="marker-legend-item">
            <span className="marker-legend-swatch" style={{ background: DATASET_COLORS.d2.marker }} />
            D2
          </span>
        </div>
      )}
      {loading && <p className="marker-overlay">Loading markers…</p>}
      {error && <p className="marker-overlay error">{error}</p>}
      {data && !error && !comparison && (
        <p className="marker-caption">
          {data.names.length} markers · {data.connections.length} connections
        </p>
      )}
    </div>
  )
}
