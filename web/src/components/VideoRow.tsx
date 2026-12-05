import { memo, useEffect, useRef, useState } from 'react'

export interface VideoSource {
  ordinal: number
  label: string
  src: string
}

const GAP = 8
const MIN_TILE_HEIGHT = 200
const MAX_TILE_HEIGHT = 720
const HEIGHT_FRACTION = 0.62

interface TileProps {
  video: VideoSource
  height: number | null
  register: (ordinal: number, element: HTMLVideoElement | null) => void
}

function VideoTile({ video, height, register }: TileProps) {
  const ref = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    register(video.ordinal, ref.current)
    return () => register(video.ordinal, null)
  }, [video.ordinal, register])

  return (
    <figure className="video-tile" style={height ? { height: `${height}px` } : undefined}>
      <video ref={ref} src={video.src} muted playsInline preload="auto" />
      <figcaption>{video.label}</figcaption>
    </figure>
  )
}

interface Props {
  videos: VideoSource[]
  register: (ordinal: number, element: HTMLVideoElement | null) => void
}

/**
 * Tile height is the largest value that keeps every tile in one row without scrolling, capped so a
 * wide window cannot make a tile taller than the viewport allows. Below the minimum the row scrolls
 * instead of shrinking tiles into uselessness.
 */
export const VideoRow = memo(function VideoRow({ videos, register }: Props) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [tileHeight, setTileHeight] = useState<number | null>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !videos.length) return

    const compute = () => {
      const styles = getComputedStyle(viewport)
      const padding = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight)
      // 1px slack absorbs sub-pixel rounding so the row never overflows into a scrollbar.
      const available = viewport.clientWidth - padding - GAP * (videos.length - 1) - 1
      const byWidth = (available / videos.length) * (16 / 9)
      const byHeight = window.innerHeight * HEIGHT_FRACTION
      setTileHeight(
        Math.floor(Math.max(MIN_TILE_HEIGHT, Math.min(byWidth, byHeight, MAX_TILE_HEIGHT))),
      )
    }

    compute()
    const observer = new ResizeObserver(compute)
    observer.observe(viewport)
    window.addEventListener('resize', compute)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [videos.length])

  if (!videos.length) {
    return <p className="notice">This detector has no annotated videos.</p>
  }

  return (
    <div className="video-row-viewport" ref={viewportRef}>
      <div className="video-row">
        {videos.map((video) => (
          <VideoTile key={video.ordinal} video={video} height={tileHeight} register={register} />
        ))}
      </div>
    </div>
  )
})
