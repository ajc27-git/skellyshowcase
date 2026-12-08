import { memo, useCallback, useEffect, useRef, useState } from 'react'

export interface VideoSource {
  ordinal: number
  label: string
  src: string
}

const GAP = 8
const DEFAULT_ASPECT_RATIO = 9 / 16

interface LayoutItem {
  video: VideoSource
  aspectRatio: number
  column: number
  row: number
}

interface VideoLayout {
  items: LayoutItem[]
  columns: number
  rows: number
  tileWidth: number
  area: number
}

function createLayout(
  items: LayoutItem[],
  width: number,
  height: number,
  split: number | null,
): VideoLayout | null {
  const columns = split === null ? 1 : 2
  const columnWidth = (width - GAP * (columns - 1)) / columns
  if (columnWidth <= 0) return null

  const rows = split === null ? items.length : Math.max(split, items.length - split)
  let heightDemand = 0
  for (let row = 0; row < rows; row += 1) {
    const first = split === null || row < split ? items[row] : undefined
    const second =
      split === null || row >= items.length - split ? undefined : items[split + row]
    heightDemand += Math.max(
      first ? 1 / first.aspectRatio : 0,
      second ? 1 / second.aspectRatio : 0,
    )
  }

  const availableHeight = height - GAP * (rows - 1)
  const tileWidth = Math.max(
    1,
    Math.floor(Math.min(columnWidth, availableHeight / heightDemand)),
  )
  const positionedItems = items.map((item, index) => ({
    ...item,
    column: split !== null && index >= split ? 2 : 1,
    row: split !== null && index >= split ? index - split + 1 : index + 1,
  }))
  const area = positionedItems
    .reduce((total, item) => total + tileWidth * tileWidth / item.aspectRatio, 0)

  return { items: positionedItems, columns, rows, tileWidth, area }
}

function chooseLayout(items: LayoutItem[], width: number, height: number): VideoLayout | null {
  const oneColumn = createLayout(items, width, height, null)
  if (!oneColumn || items.length < 2) return oneColumn

  let best = oneColumn
  for (let split = 1; split < items.length; split += 1) {
    const candidate = createLayout(items, width, height, split)
    if (candidate && candidate.area > best.area) best = candidate
  }
  return best
}

interface TileProps {
  video: VideoSource
  aspectRatio: number
  width: number
  column: number
  row: number
  keyPrefix: string
  register: (key: string, element: HTMLVideoElement | null) => void
  onAspectRatio: (ordinal: number, aspectRatio: number) => void
}

function VideoTile({
  video,
  aspectRatio,
  width,
  column,
  row,
  keyPrefix,
  register,
  onAspectRatio,
}: TileProps) {
  const ref = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const key = `${keyPrefix}${video.ordinal}`
    register(key, ref.current)
    return () => register(key, null)
  }, [video.ordinal, keyPrefix, register])

  return (
    <figure
      className="video-tile"
      style={{ width, height: width / aspectRatio, gridColumn: column, gridRow: row }}
    >
      <video
        ref={ref}
        src={video.src}
        muted
        playsInline
        preload="auto"
        onLoadedMetadata={(event) => {
          const element = event.currentTarget
          if (element.videoWidth && element.videoHeight) {
            onAspectRatio(video.ordinal, element.videoWidth / element.videoHeight)
          }
        }}
      />
      <figcaption>{video.label}</figcaption>
    </figure>
  )
}

interface Props {
  videos: VideoSource[]
  keyPrefix?: string
  register: (key: string, element: HTMLVideoElement | null) => void
}

/**
 * The one- or two-column arrangement maximizes total video area while preserving each video's ratio.
 */
export const VideoRow = memo(function VideoRow({ videos, keyPrefix = '', register }: Props) {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [aspectRatios, setAspectRatios] = useState<Record<number, number>>({})
  const [layout, setLayout] = useState<VideoLayout | null>(null)

  const onAspectRatio = useCallback((ordinal: number, aspectRatio: number) => {
    setAspectRatios((current) =>
      current[ordinal] === aspectRatio ? current : { ...current, [ordinal]: aspectRatio },
    )
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !videos.length) return

    const compute = () => {
      const styles = getComputedStyle(viewport)
      const width =
        viewport.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight)
      const height =
        viewport.clientHeight -
        parseFloat(styles.paddingTop) -
        parseFloat(styles.paddingBottom)
      if (width <= 0 || height <= 0) return

      const items = videos.map((video) => ({
        video,
        aspectRatio: aspectRatios[video.ordinal] ?? DEFAULT_ASPECT_RATIO,
        column: 1,
        row: 1,
      }))
      setLayout(chooseLayout(items, width, height))
    }

    compute()
    const observer = new ResizeObserver(compute)
    observer.observe(viewport)
    window.addEventListener('resize', compute)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [videos, aspectRatios])

  if (!videos.length) {
    return <p className="notice">This detector has no annotated videos.</p>
  }

  return (
    <div className="video-row-viewport" ref={viewportRef}>
      <div
        className="video-row"
        style={
          layout
            ? {
                gridTemplateColumns: `repeat(${layout.columns}, ${layout.tileWidth}px)`,
                gridTemplateRows: `repeat(${layout.rows}, max-content)`,
              }
            : undefined
        }
      >
        {layout?.items.map(({ video, aspectRatio, column, row }) => (
          <VideoTile
            key={video.ordinal}
            video={video}
            aspectRatio={aspectRatio}
            width={layout.tileWidth}
            column={column}
            row={row}
            keyPrefix={keyPrefix}
            register={register}
            onAspectRatio={onAspectRatio}
          />
        ))}
      </div>
    </div>
  )
})
