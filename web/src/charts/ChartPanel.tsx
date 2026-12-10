import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChartDataset, ChartGroupData, ChartSeriesData } from '../markers/loadMarkers'
import { ChartCard } from './ChartCard'
import { analogousSeriesId } from './seriesMatching'
import { ZoomRange } from './ZoomRange'
import { clamp } from './util'

type PlayheadMode = 'static' | 'moving'
type XAxis = 'frame' | 'seconds'

interface Props {
  dataset: ChartDataset | null
  dataset2?: ChartDataset | null
  comparison?: boolean
  collapsed?: boolean
  onToggleCollapse?: () => void
  loading: boolean
  error: string | null
  frame: number
  seek: (frame: number) => void
}

const MIN_ROWS = 1
const MAX_ROWS = 4
const MIN_COLS = 1
const MAX_COLS = 4
const MIN_SPAN_FRAMES = 10

/** Stable identity for a missing groups list, so memos/effects depending on it do not churn. */
const EMPTY_GROUPS: ChartGroupData[] = []

function flattenSeries(groups: ChartGroupData[]): ChartSeriesData[] {
  return groups.flatMap((group) => group.series)
}

export function ChartPanel({ dataset, dataset2 = null, comparison = false, collapsed = false, onToggleCollapse, loading, error, frame, seek }: Props) {
  const [playheadMode, setPlayheadMode] = useState<PlayheadMode>('static')
  const [xAxis, setXAxis] = useState<XAxis>('frame')
  const [rows, setRows] = useState(3)
  const [cols, setCols] = useState(1)
  const [span, setSpan] = useState<number | null>(null)
  const [movingStart, setMovingStart] = useState(0)
  const [selections, setSelections] = useState<Array<string | null>>([])
  const [d2Selections, setD2Selections] = useState<Array<string | null>>([])
  /** Cells where the user chose a D2 series explicitly; those stop following D1. */
  const d2TouchedRef = useRef<Set<number>>(new Set())
  const previousComparisonRef = useRef(comparison)
  const previousDataset2Ref = useRef(dataset2)

  const groups = dataset?.groups ?? EMPTY_GROUPS
  const allSeries = useMemo(() => flattenSeries(groups), [groups])
  const seriesById = useMemo(() => new Map(allSeries.map((series) => [series.id, series])), [allSeries])

  const groups2 = dataset2?.groups ?? EMPTY_GROUPS
  const allSeries2 = useMemo(() => flattenSeries(groups2), [groups2])
  const seriesById2 = useMemo(
    () => new Map(allSeries2.map((series) => [series.id, series])),
    [allSeries2],
  )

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

  // Entering comparison (or switching the D2 dataset) revisits every cell, so D2 mirrors D1 again
  // instead of keeping whatever the user last picked for a different dataset.
  useEffect(() => {
    if (comparison && !previousComparisonRef.current) d2TouchedRef.current.clear()
    if (dataset2 !== previousDataset2Ref.current) d2TouchedRef.current.clear()
    previousComparisonRef.current = comparison
    previousDataset2Ref.current = dataset2
  }, [comparison, dataset2])

  // D2 defaults to the analogous D1 marker (left_heel_z -> left_heel_z), translating names when
  // the trackers disagree. A cell the user edited explicitly keeps its own selection.
  useEffect(() => {
    if (!dataset2) {
      setD2Selections((previous) => (previous.length ? [] : previous))
      return
    }
    const count = rows * cols
    const targetIds = new Set(allSeries2.map((series) => series.id))
    setD2Selections((previous) =>
      Array.from({ length: count }, (_, index) => {
        const current = previous[index] ?? null
        if (d2TouchedRef.current.has(index) && current && targetIds.has(current)) return current
        const source = selections[index]
        const mapped = source ? analogousSeriesId(source, allSeries2) : null
        if (mapped) return mapped
        if (current && targetIds.has(current)) return current
        return allSeries2[index % Math.max(allSeries2.length, 1)]?.id ?? null
      }),
    )
  }, [dataset2, rows, cols, allSeries2, selections, comparison])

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

  const selectSeries2 = (index: number, id: string) => {
    d2TouchedRef.current.add(index)
    setD2Selections((previous) => {
      const next = [...previous]
      next[index] = id
      return next
    })
  }

  const cardCount = rows * cols
  const disabled = !dataset

  return (
    <div className={`panel-cell charts-panel${collapsed ? ' is-collapsed' : ''}`}>
      <div className="panel-header">
        <span className="panel-title">Charts</span>
        {onToggleCollapse && (
          <button
            type="button"
            className="video-panel-toggle"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Show charts' : 'Hide charts'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Show charts' : 'Hide charts'}
          >
            {collapsed ? '>' : '<'}
          </button>
        )}
      </div>

      {!collapsed && (
        <>
      <div className="charts-options">
        <div className="chart-option">
          <span className="chart-option-label">Playhead</span>
          <select
            className="chart-select"
            value={playheadMode}
            disabled={disabled}
            aria-label="Playhead mode (static keeps the line fixed and page-turns the data)"
            title="Playhead mode: Static keeps the line fixed and page-turns the data; Moving lets the line travel across it"
            onChange={(event) => setPlayheadMode(event.currentTarget.value as PlayheadMode)}
          >
            <option value="static">Static</option>
            <option value="moving">Moving</option>
          </select>
        </div>

        <div className="chart-option">
          <span className="chart-option-label">X axis</span>
          <select
            className="chart-select"
            value={xAxis}
            disabled={disabled}
            aria-label="X axis units"
            title="X axis units"
            onChange={(event) => setXAxis(event.currentTarget.value as XAxis)}
          >
            <option value="frame">Frame</option>
            <option value="seconds">Seconds</option>
          </select>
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
          <select
            className="chart-select"
            value={rows}
            disabled={disabled}
            aria-label="Chart grid rows"
            title="Number of chart rows"
            onChange={(event) => setRows(clamp(Number(event.currentTarget.value), MIN_ROWS, MAX_ROWS))}
          >
            {Array.from({ length: MAX_ROWS }, (_, index) => index + MIN_ROWS).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <span className="grid-times" aria-hidden="true">
            ×
          </span>
          <select
            className="chart-select"
            value={cols}
            disabled={disabled}
            aria-label="Chart grid columns"
            title="Number of chart columns"
            onChange={(event) => setCols(clamp(Number(event.currentTarget.value), MIN_COLS, MAX_COLS))}
          >
            {Array.from({ length: MAX_COLS }, (_, index) => index + MIN_COLS).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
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
            const selection2 = d2Selections[index] ?? null
            const series2 = selection2 ? seriesById2.get(selection2) ?? null : null
            return (
              <ChartCard
                key={index}
                dataset={dataset}
                groups={groups}
                series={series}
                selection={selection}
                comparison={comparison}
                groups2={groups2}
                series2={series2}
                selection2={selection2}
                view={view}
                frame={frame}
                xAxis={xAxis}
                colorIndex={index}
                onSelect={(id) => selectSeries(index, id)}
                onSelect2={(id) => selectSeries2(index, id)}
                onSeek={seek}
              />
            )
          })}
        </div>
      )}
        </>
      )}
    </div>
  )
}
