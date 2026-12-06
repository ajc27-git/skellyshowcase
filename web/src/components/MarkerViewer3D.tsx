import { useEffect, useRef } from 'react'
import { createMarkerScene, type MarkerScene } from '../markers/createMarkerScene'
import type { MarkerData } from '../markers/loadMarkers'

interface Props {
  data: MarkerData | null
  loading: boolean
  error: string | null
  frame: number
}

export function MarkerViewer3D({ data, loading, error, frame }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<MarkerScene | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container || !data) return
    const scene = createMarkerScene(container, data)
    sceneRef.current = scene
    return () => {
      scene.dispose()
      sceneRef.current = null
    }
  }, [data])

  useEffect(() => {
    sceneRef.current?.updateFrame(frame)
  }, [frame, data])

  return (
    <div className="marker-viewer">
      <div className="marker-canvas" ref={containerRef} />
      {loading && <p className="marker-overlay">Loading markers…</p>}
      {error && <p className="marker-overlay error">{error}</p>}
      {data && !error && (
        <p className="marker-caption">
          {data.names.length} markers · {data.connections.length} connections
        </p>
      )}
    </div>
  )
}
