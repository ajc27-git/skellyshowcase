import { useEffect, useMemo } from 'react'
import { assetUrl } from '../config'
import { usePlayback } from '../playback/usePlayback'
import type { CaptureDetector, CaptureIndex } from '../types'
import { PlaybackBar } from './PlaybackBar'
import { VideoRow, type VideoSource } from './VideoRow'

interface Props {
  capturePath: string
  index: CaptureIndex
  detector: CaptureDetector
}

/** Everything that depends on one (capture, detector) pair. Remounted when either changes. */
export function Viewer({ capturePath, index, detector }: Props) {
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
  const variant = detector.archive.runs[0]?.variant ?? detector.detector_key

  return (
    <>
      <p className="viewer-meta">
        <span>{variant}</span>
        <span>
          {cameras.length} cameras · {frameCount} frames · {fps.toFixed(2)} fps
        </span>
      </p>

      <PlaybackBar playback={playback} disabled={!videos.length} />

      {missing > 0 && (
        <p className="notice warn">
          {missing} camera(s) have no annotated video for this detector and were skipped.
        </p>
      )}

      <VideoRow videos={videos} register={playback.register} />
    </>
  )
}
