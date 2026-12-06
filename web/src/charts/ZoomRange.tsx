import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { clamp } from './util'

interface Props {
  frameCount: number
  frame: number
  start: number
  span: number
  minSpan: number
  canPan: boolean
  onChange: (start: number, span: number) => void
}

type DragMode = 'move' | 'left' | 'right'

interface DragState {
  mode: DragMode
  startX: number
  width: number
  start: number
  span: number
}

/**
 * Shared time-interval slider. The window is `[start, start + span)` in frames; dragging the body
 * pans it, the side handles resize it. Every chart follows this one window.
 */
export function ZoomRange({ frameCount, frame, start, span, minSpan, canPan, onChange }: Props) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const beginDrag = (mode: DragMode, event: ReactPointerEvent<HTMLElement>) => {
    const track = trackRef.current
    if (!track) return
    if (mode === 'move' && !canPan) return
    const rect = track.getBoundingClientRect()
    dragRef.current = {
      mode,
      startX: event.clientX,
      width: Math.max(rect.width, 1),
      start,
      span,
    }
    track.setPointerCapture(event.pointerId)
    event.preventDefault()
    event.stopPropagation()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const deltaFrames = ((event.clientX - drag.startX) / drag.width) * frameCount
    if (drag.mode === 'move') {
      const nextStart = clamp(drag.start + deltaFrames, 0, frameCount - drag.span)
      onChange(Math.round(nextStart), drag.span)
    } else if (drag.mode === 'left') {
      const maxStart = drag.start + drag.span - minSpan
      const nextStart = clamp(drag.start + deltaFrames, 0, maxStart)
      const nextSpan = drag.start + drag.span - nextStart
      onChange(Math.round(nextStart), Math.round(nextSpan))
    } else {
      const minEnd = drag.start + minSpan
      const nextEnd = clamp(drag.start + drag.span + deltaFrames, minEnd, frameCount)
      const nextSpan = nextEnd - drag.start
      onChange(drag.start, Math.round(nextSpan))
    }
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null
    try {
      trackRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer already released.
    }
  }

  const leftPct = (start / frameCount) * 100
  const widthPct = (span / frameCount) * 100
  const playheadPct = (frame / frameCount) * 100

  return (
    <div
      className="zoom-range"
      ref={trackRef}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="zoom-track">
        <div
          className={`zoom-window${canPan ? ' pannable' : ''}`}
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
          onPointerDown={(event) => beginDrag('move', event)}
        >
          <span
            className="zoom-handle left"
            role="slider"
            aria-label="Zoom window start"
            aria-valuemin={0}
            aria-valuemax={frameCount}
            aria-valuenow={Math.round(start)}
            onPointerDown={(event) => beginDrag('left', event)}
          />
          <span
            className="zoom-handle right"
            role="slider"
            aria-label="Zoom window end"
            aria-valuemin={0}
            aria-valuemax={frameCount}
            aria-valuenow={Math.round(start + span)}
            onPointerDown={(event) => beginDrag('right', event)}
          />
        </div>
        <span className="zoom-playhead" style={{ left: `${playheadPct}%` }} />
      </div>
    </div>
  )
}
