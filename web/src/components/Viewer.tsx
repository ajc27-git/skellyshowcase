import { useEffect, useMemo, useState } from 'react'
import { assetUrl } from '../config'
import { ChartPanel } from '../charts/ChartPanel'
import { useVariant } from '../hooks/useVariant'
import { usePlayback } from '../playback/usePlayback'
import type { CaptureDetector, CaptureIndex } from '../types'
import { MarkerViewer3D } from './MarkerViewer3D'
import type { SelectConfig } from './Picker'
import { TopBar } from './TopBar'
import { TransportBar } from './TransportBar'
import { VideoRow, type VideoSource } from './VideoRow'

interface Props {
  capturePath: string
  index: CaptureIndex
  detector: CaptureDetector
  captureSelect: SelectConfig
  detectorSelect: SelectConfig
}

/** Everything that depends on one (capture, detector) pair. Remounted when either changes. */
export function Viewer({ capturePath, index, detector, captureSelect, detectorSelect }: Props) {
  const [videosVisible, setVideosVisible] = useState(true)
  const fps = index.timing.fps_nominal
  const frameCount = index.timing.frame_count

  const cameras = useMemo(
    () => [...index.cameras].sort((left, right) => left.ordinal - right.ordinal),
    [index.cameras],
  )
  const ordinals = useMemo(() => cameras.map((camera) => camera.ordinal), [cameras])

  const playback = usePlayback({ fps, frameCount, ordinals })
  const { toggle, step, jumpToStart, jumpToEnd } = playback

  const videos = useMemo<VideoSource[]>(() => {
    const list: VideoSource[] = []
    for (const camera of cameras) {
      const relative = camera.media[detector.detector_key]
      if (!relative) continue
      list.push({ ordinal: camera.ordinal, label: camera.label, src: assetUrl(`${capturePath}/${relative}`) })
    }
    return list
  }, [cameras, capturePath, detector.detector_key])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
      switch (event.key) {
        case ' ':
          event.preventDefault()
          toggle()
          break
        case 'ArrowLeft':
          event.preventDefault()
          step(-1)
          break
        case 'ArrowRight':
          event.preventDefault()
          step(1)
          break
        case 'Home':
          event.preventDefault()
          jumpToStart()
          break
        case 'End':
          event.preventDefault()
          jumpToEnd()
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggle, step, jumpToStart, jumpToEnd])

  const missing = cameras.length - videos.length
  const variantFile = detector.variants?.[0]
  const markersUrl = variantFile ? assetUrl(`${capturePath}/${variantFile.parquet}`) : null
  const variant = useVariant(markersUrl)

  return (
    <>
      <TopBar capture={captureSelect} detector={detectorSelect} fps={fps} />

      {missing > 0 && (
        <p className="notice warn">
          {missing} camera(s) have no annotated video for this detector and were skipped.
        </p>
      )}

      <main className={`showcase-layout${videosVisible ? '' : ' videos-collapsed'}`}>
        <section className="video-panel" aria-label="Videos">
          <div className="video-panel-header">
            {videosVisible && <span className="panel-title">Videos</span>}
            <button
              type="button"
              className="video-panel-toggle"
              onClick={() => setVideosVisible((visible) => !visible)}
              aria-label={videosVisible ? 'Hide videos' : 'Show videos'}
              aria-expanded={videosVisible}
              title={videosVisible ? 'Hide videos' : 'Show videos'}
            >
              {videosVisible ? '<' : '>'}
            </button>
          </div>
          <div className="video-panel-content" hidden={!videosVisible}>
            <VideoRow videos={videos} register={playback.register} />
          </div>
        </section>

        <section className="detail-panel">
          <ChartPanel
            dataset={variant.data?.chart ?? null}
            loading={variant.loading}
            error={variant.error}
            frame={playback.frame}
            isPlaying={playback.isPlaying}
            seek={playback.seek}
          />
          <div className="panel-cell">
            <span className="panel-title">3D Viewer</span>
            {markersUrl ? (
              <MarkerViewer3D
                data={variant.data}
                loading={variant.loading}
                error={variant.error}
                frame={playback.frame}
              />
            ) : (
              <p className="panel-hint">
                No marker data. Run <code>tools/build_variants.py</code> for this capture.
              </p>
            )}
          </div>
        </section>
      </main>

      <TransportBar playback={playback} disabled={!videos.length} />
    </>
  )
}
