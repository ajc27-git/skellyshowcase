import type { CSSProperties } from 'react'
import type { PlaybackController } from '../playback/usePlayback'

interface IconProps {
  path: string
}

function Icon({ path }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} fill="currentColor" />
    </svg>
  )
}

const ICONS = {
  start: 'M6 5h2v14H6zm12 0v14l-9-7z',
  prev: 'M15.5 5.5v13L6 12zM18 5h-2v14h2z',
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h4v14H7zm6 0h4v14h-4z',
  next: 'M8.5 5.5v13L18 12zM6 5h2v14H6z',
  end: 'M16 5h2v14h-2zM6 5l9 7-9 7z',
} as const

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const secs = whole % 60
  const millis = Math.round((seconds - whole) * 1000)
  const base = [hours, minutes, secs].map((value) => String(value).padStart(2, '0')).join(':')
  return `${base}.${String(millis).padStart(3, '0')}`
}

interface Props {
  playback: PlaybackController
  disabled?: boolean
}

/** Fixed bottom panel: the only transport. Everything else derives from this frame clock. */
export function TransportBar({ playback, disabled = false }: Props) {
  const { frame, maxFrame, fps, isPlaying } = playback
  const progress = maxFrame > 0 ? (frame / maxFrame) * 100 : 0
  const seconds = frame / fps

  return (
    <section className="transport-bar" aria-label="Playback controls">
      <div className="playback-buttons">
        <button type="button" className="icon-button" onClick={playback.jumpToStart} disabled={disabled} title="First frame (Home)">
          <Icon path={ICONS.start} />
        </button>
        <button type="button" className="icon-button" onClick={() => playback.step(-1)} disabled={disabled} title="Previous frame (←)">
          <Icon path={ICONS.prev} />
        </button>
        <button
          type="button"
          className={`icon-button primary${isPlaying ? ' playing' : ''}`}
          onClick={playback.toggle}
          disabled={disabled}
          title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          <Icon path={isPlaying ? ICONS.pause : ICONS.play} />
        </button>
        <button type="button" className="icon-button" onClick={() => playback.step(1)} disabled={disabled} title="Next frame (→)">
          <Icon path={ICONS.next} />
        </button>
        <button type="button" className="icon-button" onClick={playback.jumpToEnd} disabled={disabled} title="Last frame (End)">
          <Icon path={ICONS.end} />
        </button>
      </div>

      <div className="playback-scrubber">
        <input
          type="range"
          min={0}
          max={maxFrame}
          step={1}
          value={frame}
          disabled={disabled}
          aria-label="Seek frame"
          style={{ '--progress': `${progress}%` } as CSSProperties}
          onChange={(event) => playback.seek(Number(event.currentTarget.value))}
        />
      </div>

      <span className="readout-strong">
        {frame} / {maxFrame}
      </span>
      <span className="readout-muted">{formatTime(seconds)}</span>
    </section>
  )
}
