import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChartGroupData, ChartSeriesData } from '../markers/loadMarkers'
import { seriesLabel } from './labels'
interface Props {
  groups: ChartGroupData[]
  value: string | null
  onChange: (id: string) => void
  disabled?: boolean
}

interface ChannelBlock {
  label: string
  series: ChartSeriesData[]
}

interface GroupBlock {
  label: string
  channels: ChannelBlock[]
}

/**
 * Channel blocks keep the order `loadMarkers` gave them (which puts center of mass first); the
 * Map below preserves insertion order, so no extra sorting is needed here.
 */
function buildBlocks(groups: ChartGroupData[], query: string): GroupBlock[] {
  const needle = query.trim().toLowerCase()
  const blocks: GroupBlock[] = []
  for (const group of groups) {
    const byChannel = new Map<string, ChartSeriesData[]>()
    for (const series of group.series) {
      if (needle && !`${series.entity} ${series.component} ${series.channelLabel}`.toLowerCase().includes(needle)) {
        continue
      }
      const list = byChannel.get(series.channelLabel)
      if (list) list.push(series)
      else byChannel.set(series.channelLabel, [series])
    }
    const channels = [...byChannel.entries()].map(([label, series]) => ({ label, series }))
    if (channels.length) blocks.push({ label: group.label, channels })
  }
  return blocks
}

/** Grouped, searchable series selector. Renders its menu in a portal so panel overflow cannot clip it. */
export function SeriesPicker({ groups, value, onChange, disabled = false }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [anchor, setAnchor] = useState<{ top: number; left: number; width: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const selectedOptionRef = useRef<HTMLButtonElement | null>(null)

  const selected = useMemo(() => {
    for (const group of groups) {
      const found = group.series.find((series) => series.id === value)
      if (found) return found
    }
    return null
  }, [groups, value])

  const blocks = useMemo(() => buildBlocks(groups, query), [groups, query])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // On open, scroll the list so the selected option is the first visible row. The browser clamps
  // this at the bottom, so a selection near the end simply stays visible instead of overscrolling.
  useLayoutEffect(() => {
    if (!open) return
    const list = listRef.current
    const option = selectedOptionRef.current
    if (!list || !option) return
    const listTop = list.getBoundingClientRect().top
    const optionTop = option.getBoundingClientRect().top
    list.scrollTop += optionTop - listTop - 4
  }, [open])

  const toggle = () => {
    if (disabled) return
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      const width = Math.max(rect.width, 260)
      const left = Math.min(rect.left, window.innerWidth - width - 8)
      setAnchor({ top: rect.bottom + 4, left, width })
      setQuery('')
    }
    setOpen((current) => !current)
  }

  return (
    <div className="series-picker">
      <button
        ref={buttonRef}
        type="button"
        className="series-picker-button"
        onClick={toggle}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="series-picker-value">{selected ? seriesLabel(selected) : 'Select series'}</span>
        <span className="series-picker-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open &&
        anchor &&
        createPortal(
          <div
            ref={menuRef}
            className="series-picker-menu"
            role="listbox"
            style={{ top: anchor.top, left: anchor.left, width: anchor.width }}
          >
            <input
              className="series-picker-search"
              type="text"
              autoFocus
              placeholder="Search series…"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <div className="series-picker-list" ref={listRef}>
              {blocks.length === 0 && <p className="series-picker-empty">No matches</p>}
              {blocks.map((block) => (
                <div key={block.label} className="series-picker-group">
                  <p className="series-picker-group-label">{block.label}</p>
                  {block.channels.map((channel) => (
                    <div key={channel.label} className="series-picker-channel">
                      <p className="series-picker-channel-label">{channel.label}</p>
                      {channel.series.map((series) => (
                        <button
                          key={series.id}
                          type="button"
                          role="option"
                          ref={series.id === value ? selectedOptionRef : undefined}
                          aria-selected={series.id === value}
                          className={`series-picker-option${series.id === value ? ' selected' : ''}`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            onChange(series.id)
                            setOpen(false)
                          }}
                        >
                          {seriesLabel(series)}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
