import type { AnalysisMode } from '../types'
import logoUrl from '../assets/skellyshowcase_logo.svg'
import { Picker, type SelectConfig } from './Picker'

interface Props {
  capture: SelectConfig
  /** Optional status shown on the right (e.g. "Loading…"). */
  status?: string
  mode?: AnalysisMode
  onModeChange?: (mode: AnalysisMode) => void
}

/**
 * Sticky top panel: the app title on the left, the capture selector centered, and — on the right —
 * the "Data Analysis Mode" switch (Single / Comparison).
 */
export function TopBar({ capture, status, mode, onModeChange }: Props) {
  return (
    <section className="top-bar" aria-label="Capture selection">
      <div className="app-brand">
        <img className="app-logo" src={logoUrl} alt="" />
        <h1 className="app-title">SkellyShowcase</h1>
      </div>

      <div className="top-bar-center">
        <Picker id="capture" label="Capture" {...capture} />
      </div>

      <div className="top-bar-right">
        {status ? <span className="top-bar-status">{status}</span> : null}
        {onModeChange ? (
          <div className="mode-switch" role="group" aria-label="Data Analysis Mode">
            <span className="mode-switch-label">Data Analysis Mode</span>
            <div className="segmented">
              <button
                type="button"
                className={mode === 'single' ? 'active' : ''}
                aria-pressed={mode === 'single'}
                onClick={() => onModeChange('single')}
              >
                Single
              </button>
              <button
                type="button"
                className={mode === 'comparison' ? 'active' : ''}
                aria-pressed={mode === 'comparison'}
                onClick={() => onModeChange('comparison')}
              >
                Comparison
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  )
}
