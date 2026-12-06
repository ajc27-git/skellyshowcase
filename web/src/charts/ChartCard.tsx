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
  view: ChartView
  frame: number
  xAxis: 'frame' | 'seconds'
  colorIndex: number
  onSelect: (id: string) => void
  onSeek: (frame: number) => void
}

const PAD = { left: 64, right: 14, top: 18, bottom: 34 }
const SERIES_COLORS = ['#a4d6d9', '#f0a53a', '#7ee787', '#ff7b72', '#d2a8ff', '#79c0ff']

export function ChartCard({
  dataset,
  groups,
  series,
  selection,
  view,
  frame,
  xAxis,
  colorIndex,
  onSelect,
  onSeek,
}: Props) {
  const plotRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const draggingRef = useRef(false)
  const rafRef = useRef(0)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [visible, setVisible] = useState(true)
  const [color, setColor] = useState(SERIES_COLORS[colorIndex % SERIES_COLORS.length])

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
    drawChart(ctx, size.w, size.h, dataset, series, view, frame, xAxis, color, visible)
  }, [size, dataset, series, view, frame, xAxis, color, visible])

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const frameAt = (clientX: number): number => {
    const canvas = canvasRef.current
    if (!canvas) return frame
    const rect = canvas.getBoundingClientRect()
    const left = PAD.left
    const right = rect.width - PAD.right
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
        <SeriesPicker groups={groups} value={selection} onChange={onSelect} disabled={!groups.length} />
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
) {
  const plotLeft = PAD.left
  const plotTop = PAD.top
  const plotRight = width - PAD.right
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

  let min = Infinity
  let max = -Infinity
  if (series) {
    for (let f = f0; f <= f1; f += 1) {
      const value = series.values[f]
      if (Number.isFinite(value)) {
        if (value < min) min = value
        if (value > max) max = value
      }
    }
  }
  const hasData = Number.isFinite(min) && Number.isFinite(max)
  if (!hasData) {
    min = 0
    max = 1
  }
  if (min === max) {
    min -= 1
    max += 1
  }
  const padding = (max - min) * 0.06
  min -= padding
  max += padding

  const xScale = (f: number) => plotLeft + ((f - viewStart) / Math.max(span - 1, 1)) * plotW
  const yScale = (value: number) => plotBottom - ((value - min) / (max - min)) * plotH

  ctx.lineWidth = 1
  ctx.font = '11px Inter, "Segoe UI", system-ui, sans-serif'
  ctx.strokeStyle = '#232a34'
  ctx.fillStyle = '#8b949e'

  // Horizontal grid + y labels.
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  const yTicks = 4
  for (let tick = 0; tick <= yTicks; tick += 1) {
    const value = min + ((max - min) * tick) / yTicks
    const y = yScale(value)
    ctx.beginPath()
    ctx.moveTo(plotLeft, y)
    ctx.lineTo(plotRight, y)
    ctx.stroke()
    ctx.fillText(formatValue(value), plotLeft - 6, y)
  }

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

  // Axis units.
  ctx.fillStyle = '#8b949e'
  const yLabel = series
    ? `${series.kind === 'angle' ? 'Angle' : 'Position'} (${series.units})`
    : ''
  ctx.save()
  ctx.translate(12, plotTop + plotH / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(yLabel, 0, 0)
  ctx.restore()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.fillText(xAxis === 'seconds' ? 'Time (s)' : 'Frame', plotLeft + plotW / 2, height - 2)

  // Series polyline; a NaN breaks the line instead of being bridged.
  if (series && visible) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.5
    ctx.beginPath()
    let drawing = false
    const stride = Math.max(1, Math.ceil((f1 - f0 + 1) / (plotW * 2)))
    for (let f = f0; f <= f1; f += stride) {
      const value = series.values[f]
      if (!Number.isFinite(value)) {
        drawing = false
        continue
      }
      const x = xScale(f)
      const y = yScale(value)
      if (drawing) ctx.lineTo(x, y)
      else {
        ctx.moveTo(x, y)
        drawing = true
      }
    }
    ctx.stroke()
  }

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
        ctx.arc(x, yScale(value), 3, 0, Math.PI * 2)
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
