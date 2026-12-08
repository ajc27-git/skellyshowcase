import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { ChartDataset, ChartGroupData, ChartSeriesData } from '../markers/loadMarkers'
import { SeriesPicker } from './SeriesPicker'
import { clamp, formatValue } from './util'

export interface ChartView {
  start: number
  span: number
}

interface Props {
  dataset: ChartDataset
  groups: ChartGroupData[]
  series: ChartSeriesData | null
  selection: string | null
  comparison?: boolean
  groups2?: ChartGroupData[]
  series2?: ChartSeriesData | null
  selection2?: string | null
  view: ChartView
  frame: number
  xAxis: 'frame' | 'seconds'
  colorIndex: number
  onSelect: (id: string) => void
  onSelect2?: (id: string) => void
  onSeek: (frame: number) => void
}

const PAD = { left: 64, right: 14, top: 18, bottom: 34 }
const RIGHT_AXIS_PAD = 64
const SERIES_COLORS = ['#a4d6d9', '#f0a53a', '#7ee787', '#ff7b72', '#d2a8ff', '#79c0ff']
// D2 palette: same length as D1, each entry chosen to contrast with the matching D1 color.
const SERIES_COLORS_D2 = ['#ff8c42', '#4aa8ff', '#d24bff', '#2ed3c6', '#b6d94c', '#ff6fae']

export function ChartCard({
  dataset,
  groups,
  series,
  selection,
  comparison = false,
  groups2 = [],
  series2 = null,
  selection2 = null,
  view,
  frame,
  xAxis,
  colorIndex,
  onSelect,
  onSelect2,
  onSeek,
}: Props) {
  const plotRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const draggingRef = useRef(false)
  const rafRef = useRef(0)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [visible, setVisible] = useState(true)
  const [color, setColor] = useState(SERIES_COLORS[colorIndex % SERIES_COLORS.length])
  const [visible2, setVisible2] = useState(true)
  const [color2, setColor2] = useState(SERIES_COLORS_D2[colorIndex % SERIES_COLORS_D2.length])

  useEffect(() => {
    const plot = plotRef.current
    if (!plot) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect
      setSize({ w: Math.round(rect.width), h: Math.round(rect.height) })
    })
    observer.observe(plot)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || size.w === 0 || size.h === 0) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(size.w * dpr)
    canvas.height = Math.round(size.h * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawChart(ctx, size.w, size.h, dataset, series, view, frame, xAxis, color, visible, series2, color2, visible2)
  }, [size, dataset, series, view, frame, xAxis, color, visible, series2, color2, visible2])

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const frameAt = (clientX: number): number => {
    const canvas = canvasRef.current
    if (!canvas) return frame
    const rect = canvas.getBoundingClientRect()
    const secondaryAxis = Boolean(series && series2 && visible && visible2 && series.units !== series2.units)
    const left = PAD.left
    const right = rect.width - (secondaryAxis ? RIGHT_AXIS_PAD : PAD.right)
    const ratio = clamp((clientX - rect.left - left) / Math.max(right - left, 1), 0, 1)
    return clamp(
      Math.round(view.start + ratio * Math.max(view.span - 1, 0)),
      0,
      dataset.frameCount - 1,
    )
  }

  const seekFromPointer = (clientX: number) => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      onSeek(frameAt(clientX))
    })
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    draggingRef.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    onSeek(frameAt(event.clientX))
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) seekFromPointer(event.clientX)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer already released.
    }
  }

  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div className="chart-series">
          <input
            type="checkbox"
            className="chart-toggle"
            checked={visible}
            onChange={(event) => setVisible(event.currentTarget.checked)}
            disabled={!series}
            aria-label="Show series"
            title="Show/hide series"
          />
          <input
            type="color"
            className="chart-color"
            value={color}
            onChange={(event) => setColor(event.currentTarget.value)}
            aria-label="Series color"
            title="Change series color"
          />
          {comparison ? <span className="chart-series-tag">D1:</span> : null}
          <SeriesPicker groups={groups} value={selection} onChange={onSelect} disabled={!groups.length} />
        </div>
        {comparison ? (
          <div className="chart-series chart-series-d2">
            <input
              type="checkbox"
              className="chart-toggle"
              checked={visible2}
              onChange={(event) => setVisible2(event.currentTarget.checked)}
              disabled={!series2}
              aria-label="Show D2 series"
              title="Show/hide D2 series"
            />
            <input
              type="color"
              className="chart-color"
              value={color2}
              onChange={(event) => setColor2(event.currentTarget.value)}
              aria-label="D2 series color"
              title="Change D2 series color"
            />
            <span className="chart-series-tag">D2:</span>
            <SeriesPicker
              groups={groups2}
              value={selection2}
              onChange={(id) => onSelect2?.(id)}
              disabled={!groups2.length}
            />
          </div>
        ) : null}
      </div>
      <div
        className="chart-plot"
        ref={plotRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvasRef} />
        {!series && <p className="chart-empty">Select a series</p>}
      </div>
    </div>
  )
}

function drawChart(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dataset: ChartDataset,
  series: ChartSeriesData | null,
  view: ChartView,
  frame: number,
  xAxis: 'frame' | 'seconds',
  color: string,
  visible: boolean,
  series2: ChartSeriesData | null,
  color2: string,
  visible2: boolean,
) {
  // Secondary (right) y-axis only when D2 uses a different unit and both series are shown.
  const secondary = Boolean(series && series2 && visible && visible2 && series.units !== series2.units)

  const plotLeft = PAD.left
  const plotTop = PAD.top
  const plotRight = width - (secondary ? RIGHT_AXIS_PAD : PAD.right)
  const plotBottom = height - PAD.bottom
  const plotW = Math.max(plotRight - plotLeft, 1)
  const plotH = Math.max(plotBottom - plotTop, 1)

  ctx.clearRect(0, 0, width, height)

  const maxFrame = dataset.frameCount - 1
  const span = Math.max(view.span, 1)
  const viewStart = view.start
  const viewEnd = viewStart + span - 1

  const f0 = clamp(Math.floor(viewStart), 0, maxFrame)
  const f1 = clamp(Math.ceil(viewEnd), 0, maxFrame)

  const scan = (candidate: ChartSeriesData | null, shown: boolean) => {
    let lo = Infinity
    let hi = -Infinity
    if (candidate && shown) {
      for (let f = f0; f <= f1; f += 1) {
        const value = candidate.values[f]
        if (Number.isFinite(value)) {
          if (value < lo) lo = value
          if (value > hi) hi = value
        }
      }
    }
    return { lo, hi, has: Number.isFinite(lo) && Number.isFinite(hi) }
  }

  const finalize = (lo: number, hi: number) => {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1 }
    if (lo === hi) {
      lo -= 1
      hi += 1
    }
    const padding = (hi - lo) * 0.06
    return { min: lo - padding, max: hi + padding }
  }

  const r1 = scan(series, visible)
  const r2 = scan(series2, visible2)
  let leftRange: { min: number; max: number }
  let rightRange: { min: number; max: number } | null = null
  if (secondary) {
    leftRange = finalize(r1.lo, r1.hi)
    rightRange = finalize(r2.lo, r2.hi)
  } else {
    const lo = Math.min(r1.has ? r1.lo : Infinity, r2.has ? r2.lo : Infinity)
    const hi = Math.max(r1.has ? r1.hi : -Infinity, r2.has ? r2.hi : -Infinity)
    leftRange = finalize(lo, hi)
  }
  const hasData = r1.has || r2.has

  const xScale = (f: number) => plotLeft + ((f - viewStart) / Math.max(span - 1, 1)) * plotW
  const scaleFor = (range: { min: number; max: number }) => (value: number) =>
    plotBottom - ((value - range.min) / (range.max - range.min)) * plotH
  const yScale1 = scaleFor(leftRange)
  const yScale2 = rightRange ? scaleFor(rightRange) : yScale1

  ctx.lineWidth = 1
  ctx.font = '11px Inter, "Segoe UI", system-ui, sans-serif'
  ctx.strokeStyle = '#232a34'
  ctx.fillStyle = '#8b949e'

  // Horizontal grid + left y labels (D1), and right y labels (D2) when the axis is secondary.
  const yTicks = 4
  ctx.textBaseline = 'middle'
  for (let tick = 0; tick <= yTicks; tick += 1) {
    const t = tick / yTicks
    const y = plotBottom - t * plotH
    ctx.strokeStyle = '#232a34'
    ctx.beginPath()
    ctx.moveTo(plotLeft, y)
    ctx.lineTo(plotRight, y)
    ctx.stroke()

    ctx.fillStyle = '#8b949e'
    ctx.textAlign = 'right'
    ctx.fillText(formatValue(leftRange.min + (leftRange.max - leftRange.min) * t), plotLeft - 6, y)

    if (rightRange) {
      ctx.fillStyle = color2
      ctx.textAlign = 'left'
      ctx.fillText(formatValue(rightRange.min + (rightRange.max - rightRange.min) * t), plotRight + 6, y)
    }
  }
  ctx.fillStyle = '#8b949e'

  // Vertical grid + x labels.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  const xTicks = Math.max(2, Math.min(8, Math.floor(plotW / 90)))
  for (let tick = 0; tick <= xTicks; tick += 1) {
    const f = Math.round(viewStart + ((span - 1) * tick) / xTicks)
    if (f < 0 || f > maxFrame) continue
    const x = xScale(f)
    ctx.beginPath()
    ctx.moveTo(x, plotTop)
    ctx.lineTo(x, plotBottom)
    ctx.stroke()
    const seconds = dataset.timestamps[f]
    const label =
      xAxis === 'seconds'
        ? `${(Number.isFinite(seconds) ? seconds : f / (dataset.fps || 1)).toFixed(2)}s`
        : `${f}`
    ctx.fillText(label, x, plotBottom + 5)
  }

  // Plot frame.
  ctx.strokeStyle = '#39424e'
  ctx.strokeRect(plotLeft, plotTop, plotW, plotH)

  // Axis titles. When the right axis exists, color each title to match its series.
  const axisTitle = (candidate: ChartSeriesData | null) =>
    candidate ? `${candidate.kind === 'angle' ? 'Angle' : 'Position'} (${candidate.units})` : ''

  ctx.fillStyle = rightRange ? color : '#8b949e'
  ctx.save()
  ctx.translate(12, plotTop + plotH / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(axisTitle(series), 0, 0)
  ctx.restore()

  if (rightRange) {
    ctx.fillStyle = color2
    ctx.save()
    ctx.translate(width - 12, plotTop + plotH / 2)
    ctx.rotate(Math.PI / 2)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(axisTitle(series2), 0, 0)
    ctx.restore()
  }

  ctx.fillStyle = '#8b949e'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.fillText(xAxis === 'seconds' ? 'Time (s)' : 'Frame', plotLeft + plotW / 2, height - 2)

  // Series polylines; a NaN breaks the line instead of being bridged. D2 is dashed.
  const drawSeries = (
    candidate: ChartSeriesData | null,
    shown: boolean,
    stroke: string,
    dashed: boolean,
    scale: (value: number) => number,
  ) => {
    if (!candidate || !shown) return
    ctx.save()
    ctx.strokeStyle = stroke
    ctx.lineWidth = 1.5
    if (dashed) ctx.setLineDash([5, 4])
    ctx.beginPath()
    let drawing = false
    const stride = Math.max(1, Math.ceil((f1 - f0 + 1) / (plotW * 2)))
    for (let f = f0; f <= f1; f += stride) {
      const value = candidate.values[f]
      if (!Number.isFinite(value)) {
        drawing = false
        continue
      }
      const x = xScale(f)
      const y = scale(value)
      if (drawing) ctx.lineTo(x, y)
      else {
        ctx.moveTo(x, y)
        drawing = true
      }
    }
    ctx.stroke()
    ctx.restore()
  }
  drawSeries(series, visible, color, false, yScale1)
  drawSeries(series2, visible2, color2, true, yScale2)

  // Playhead.
  if (frame >= viewStart && frame <= viewEnd) {
    const x = xScale(frame)
    ctx.strokeStyle = '#f6f8fa'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, plotTop)
    ctx.lineTo(x, plotBottom)
    ctx.stroke()
    if (series && visible) {
      const value = series.values[frame]
      if (Number.isFinite(value)) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x, yScale1(value), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    if (series2 && visible2) {
      const value = series2.values[frame]
      if (Number.isFinite(value)) {
        ctx.fillStyle = color2
        ctx.beginPath()
        ctx.arc(x, yScale2(value), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  if (!hasData) {
    ctx.fillStyle = '#4d565f'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('No finite values in view', plotLeft + plotW / 2, plotTop + plotH / 2)
  }
}
