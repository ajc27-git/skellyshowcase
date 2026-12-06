import { useEffect, useMemo, useState } from 'react'
import type { ChartDataset, ChartGroupData, ChartSeriesData } from '../markers/loadMarkers'
import { ChartCard } from './ChartCard'
import { ZoomRange } from './ZoomRange'
import { clamp } from './util'

type PlayheadMode = 'static' | 'moving'
type XAxis = 'frame' | 'seconds'

interface Props {
  dataset: ChartDataset | null
  loading: boolean
  error: string | null
  frame: number
  isPlaying: boolean
  seek: (frame: number) => void
}

const MIN_ROWS = 1
const MAX_ROWS = 4
const MIN_COLS = 1
const MAX_COLS = 4
const MIN_SPAN_FRAMES = 10

function flattenSeries(groups: ChartGroupData[]): ChartSeriesData[] {
  return groups.flatMap((group) => group.series)
}

export function ChartPanel({ dataset, loading, error, frame, isPlaying, seek }: Props) {
  const [playheadMode, setPlayheadMode] = useState<PlayheadMode>('static')
  const [xAxis, setXAxis] = useState<XAxis>('frame')
  const [rows, setRows] = useState(3)
  const [cols, setCols] = useState(1)
  const [span, setSpan] = useState<number | null>(null)
  const [movingStart, setMovingStart] = useState(0)
  const [selections, setSelections] = useState<Array<string | null>>([])

  const groups = dataset?.groups ?? []
  const allSeries = useMemo(() => flattenSeries(groups), [groups])
  const seriesById = useMemo(() => new Map(allSeries.map((series) => [series.id, series])), [allSeries])

  // Reset the time window whenever the dataset changes.
  useEffect(() => {
    if (!dataset) return
    setSpan(dataset.frameCount)
    setMovingStart(0)
  }, [dataset])

  // Keep one selection per grid cell, defaulting empty cells to a distinct series.
  useEffect(() => {
    if (!dataset) return
    const ids = allSeries.map((series) => series.id)
    const count = rows * cols
    setSelections((previous) =>
      Array.from({ length: count }, (_, index) => previous[index] ?? ids[index % Math.max(ids.length, 1)] ?? null),
    )
  }, [dataset, rows, cols, allSeries])

  const frameCount = dataset?.frameCount ?? 1
  const minSpan = Math.min(MIN_SPAN_FRAMES, frameCount)
  const effectiveSpan = clamp(span ?? frameCount, minSpan, frameCount)
  const maxStart = Math.max(0, frameCount - effectiveSpan)
  const centeredStart = clamp(Math.round(frame - (effectiveSpan - 1) / 2), 0, maxStart)
  const viewStart = playheadMode === 'static' ? centeredStart : clamp(movingStart, 0, maxStart)
  const view = { start: viewStart, span: effectiveSpan }

  // Page-turn follow: in moving mode the window shifts only when the playhead leaves it.
  useEffect(() => {
    if (playheadMode !== 'moving' || !dataset) return
    const lastVisible = viewStart + effectiveSpan - 1
    if (frame < viewStart) {
      setMovingStart(clamp(frame, 0, maxStart))
    } else if (frame > lastVisible) {
      setMovingStart(clamp(Math.round(frame - effectiveSpan * 0.85), 0, maxStart))
    }
  }, [frame, playheadMode, dataset, viewStart, effectiveSpan, maxStart])

  const handleViewChange = (nextStart: number, nextSpan: number) => {
    const boundedSpan = clamp(nextSpan, minSpan, frameCount)
    setSpan(boundedSpan)
    if (playheadMode === 'moving') {
      setMovingStart(clamp(nextStart, 0, Math.max(0, frameCount - boundedSpan)))
    }
  }

  const resetZoom = () => {
    setSpan(frameCount)
    setMovingStart(0)
  }

  const selectSeries = (index: number, id: string) => {
    setSelections((previous) => {
      const next = [...previous]
      next[index] = id
      return next
    })
  }

  const cardCount = rows * cols
  const disabled = !dataset

  return (
    <div className="panel-cell charts-panel">
      <div className="charts-panel-header">
        <span className="panel-title">Charts</span>
      </div>

      <div className="charts-options">
        <div className="chart-option">
          <span className="chart-option-label">Playhead</span>
          <div className="segmented" role="group" aria-label="Playhead mode">
            <button
              type="button"
              className={playheadMode === 'static' ? 'active' : ''}
              onClick={() => setPlayheadMode('static')}
              disabled={disabled}
              title="Fixed line; the data page-turns under it"
            >
              Static
            </button>
            <button
              type="button"
              className={playheadMode === 'moving' ? 'active' : ''}
              onClick={() => setPlayheadMode('moving')}
              disabled={disabled}
              title="The line travels across the data"
            >
              Moving
            </button>
          </div>
        </div>

        <div className="chart-option">
          <span className="chart-option-label">X axis</span>
          <div className="segmented" role="group" aria-label="X axis units">
            <button
              type="button"
              className={xAxis === 'frame' ? 'active' : ''}
              onClick={() => setXAxis('frame')}
              disabled={disabled}
            >
              Frame
            </button>
            <button
              type="button"
              className={xAxis === 'seconds' ? 'active' : ''}
              onClick={() => setXAxis('seconds')}
              disabled={disabled}
            >
              Seconds
            </button>
          </div>
        </div>

        <div className="chart-option chart-option-zoom">
          <span className="chart-option-label">Zoom</span>
          {dataset ? (
            <ZoomRange
              frameCount={frameCount}
              frame={frame}
              start={viewStart}
              span={effectiveSpan}
              minSpan={minSpan}
              canPan={playheadMode === 'moving'}
              onChange={handleViewChange}
            />
          ) : (
            <div className="zoom-range-placeholder" />
          )}
          <button type="button" className="chip-button" onClick={resetZoom} disabled={disabled}>
            Reset
          </button>
        </div>

        <div className="chart-option">
          <span className="chart-option-label">Grid</span>
          <label className="grid-select">
            <span>Rows</span>
            <select
              value={rows}
              disabled={disabled}
              onChange={(event) => setRows(clamp(Number(event.currentTarget.value), MIN_ROWS, MAX_ROWS))}
            >
              {Array.from({ length: MAX_ROWS }, (_, index) => index + MIN_ROWS).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="grid-select">
            <span>Cols</span>
            <select
              value={cols}
              disabled={disabled}
              onChange={(event) => setCols(clamp(Number(event.currentTarget.value), MIN_COLS, MAX_COLS))}
            >
              {Array.from({ length: MAX_COLS }, (_, index) => index + MIN_COLS).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>

        <span className="chart-option-hint">
          {isPlaying ? 'Playing' : 'Paused'} · {playheadMode === 'static' ? 'centered' : 'follow'}
        </span>
      </div>

      {loading && !dataset && <p className="panel-hint">Loading chart data…</p>}
      {error && <p className="panel-hint error">{error}</p>}
      {!dataset && !loading && !error && (
        <p className="panel-hint">
          No chart data. Run <code>tools/build_variants.py</code> for this capture.
        </p>
      )}

      {dataset && (
        <div
          className="charts-grid"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(120px, 1fr))`,
          }}
        >
          {Array.from({ length: cardCount }, (_, index) => {
            const selection = selections[index] ?? null
            const series = selection ? seriesById.get(selection) ?? null : null
            return (
              <ChartCard
                key={index}
                dataset={dataset}
                groups={groups}
                series={series}
                selection={selection}
                view={view}
                frame={frame}
                xAxis={xAxis}
                colorIndex={index}
                onSelect={(id) => selectSeries(index, id)}
                onSeek={seek}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
