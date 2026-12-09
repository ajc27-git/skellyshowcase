import { useEffect, useMemo, useState } from 'react'
import { ChartPanel } from '../charts/ChartPanel'
import { assetUrl } from '../config'
import { useDatasetSelection, useFamilies } from '../hooks/useDatasetSelection'
import { useVariant } from '../hooks/useVariant'
import { DATASET_COLORS } from '../markers/colors'
import { usePlayback } from '../playback/usePlayback'
import type { AnalysisMode, CaptureCameraSet, CaptureIndex } from '../types'
import { DatasetControls, type DatasetControlGroup } from './DatasetControls'
import { MarkerViewer3D } from './MarkerViewer3D'
import type { SelectConfig } from './Picker'
import { TopBar } from './TopBar'
import { TransportBar } from './TransportBar'
import { VideoRow, type VideoSource } from './VideoRow'

function camerasForSet(
  cameras: CaptureIndex['cameras'],
  cameraSet: CaptureCameraSet | undefined,
): CaptureIndex['cameras'] {
  if (!cameraSet) return cameras
  const allowed = new Set(cameraSet.camera_ids)
  const filtered = cameras.filter((camera) => allowed.has(camera.camera_id))
  return filtered.length ? filtered : cameras
}

function buildVideos(
  subset: CaptureIndex['cameras'],
  detectorKey: string | undefined,
  capturePath: string,
): VideoSource[] {
  if (!detectorKey) return []
  const list: VideoSource[] = []
  for (const camera of subset) {
    const relative = camera.media[detectorKey]
    if (!relative) continue
    list.push({ ordinal: camera.ordinal, label: camera.label, src: assetUrl(`${capturePath}/${relative}`) })
  }
  return list
}

interface Props {
  capturePath: string
  index: CaptureIndex
  captureSelect: SelectConfig
}

/**
 * Everything that depends on one (capture, detector, model, camera set) selection. The capture
 * selector lives in the top bar; the detector / model / camera-subset selectors head this layout.
 */
export function Viewer({ capturePath, index, captureSelect }: Props) {
  const fps = index.timing.fps_nominal
  const frameCount = index.timing.frame_count

  const [mode, setMode] = useState<AnalysisMode>('single')
  const comparison = mode === 'comparison'
  const [videosVisible, setVideosVisible] = useState(true)
  const [videosVisible2, setVideosVisible2] = useState(true)
  const [chartsVisible, setChartsVisible] = useState(true)
  const [viewerVisible, setViewerVisible] = useState(true)

  const families = useFamilies(index)
  const d1 = useDatasetSelection(index, families)
  const d2 = useDatasetSelection(index, families)

  const changeMode = (next: AnalysisMode) => {
    if (next === 'comparison') d2.syncFrom(d1)
    setMode(next)
  }

  const cameras = useMemo(
    () => [...index.cameras].sort((left, right) => left.ordinal - right.ordinal),
    [index.cameras],
  )

  const cameraSet1 = d1.cameraSet
  const cameraSet2 = d2.cameraSet

  const subset1 = useMemo(() => camerasForSet(cameras, cameraSet1), [cameras, cameraSet1])
  const subset2 = useMemo(
    () => (comparison ? camerasForSet(cameras, cameraSet2) : []),
    [cameras, cameraSet2, comparison],
  )

  const videos1 = useMemo(
    () => buildVideos(subset1, d1.detector?.detector_key, capturePath),
    [subset1, d1.detector, capturePath],
  )
  const videos2 = useMemo(
    () => (comparison ? buildVideos(subset2, d2.detector?.detector_key, capturePath) : []),
    [subset2, d2.detector, capturePath, comparison],
  )

  const d1Prefix = comparison ? 'd1:' : ''
  const d2Prefix = 'd2:'
  const leaderKey = useMemo(() => {
    const first1 = videos1.length ? `${d1Prefix}${videos1[0].ordinal}` : null
    const first2 = videos2.length ? `${d2Prefix}${videos2[0].ordinal}` : null
    if (videosVisible && first1) return first1
    if (comparison && videosVisible2 && first2) return first2
    return first1 ?? first2 ?? ''
  }, [videos1, videos2, d1Prefix, d2Prefix, videosVisible, videosVisible2, comparison])

  const playback = usePlayback({ fps, frameCount, leaderKey })
  const { toggle, step, jumpToStart, jumpToEnd } = playback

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

  const missing1 = subset1.length - videos1.length
  const missing2 = comparison ? subset2.length - videos2.length : 0

  const variantName1 = d1.detector && cameraSet1 ? cameraSet1.variants[d1.detector.detector_key] : undefined
  const variantFile1 = variantName1
    ? d1.detector?.variants?.find((entry) => entry.variant === variantName1)
    : undefined
  const markersUrl1 = variantFile1 ? assetUrl(`${capturePath}/${variantFile1.parquet}`) : null
  const variant1 = useVariant(markersUrl1)

  const variantName2 = d2.detector && cameraSet2 ? cameraSet2.variants[d2.detector.detector_key] : undefined
  const variantFile2 = variantName2
    ? d2.detector?.variants?.find((entry) => entry.variant === variantName2)
    : undefined
  const markersUrl2 = comparison && variantFile2 ? assetUrl(`${capturePath}/${variantFile2.parquet}`) : null
  const variant2 = useVariant(markersUrl2)

  const groups: DatasetControlGroup[] = [
    {
      key: 'd1',
      label: comparison ? 'Dataset 1' : undefined,
      labelColor: DATASET_COLORS.d1.marker,
      detector: d1.detectorSelect,
      model: d1.modelSelect,
      cameras: d1.cameraSelect,
    },
    ...(comparison
      ? [
          {
            key: 'd2',
            label: 'Dataset 2',
            labelColor: DATASET_COLORS.d2.marker,
            detector: d2.detectorSelect,
            model: d2.modelSelect,
            cameras: d2.cameraSelect,
          },
        ]
      : []),
  ]

  const layoutClass = [
    'showcase-layout',
    comparison ? 'comparison' : '',
    !comparison && !videosVisible ? 'videos-collapsed' : '',
    comparison && !videosVisible ? 'd1-collapsed' : '',
    comparison && !videosVisible2 ? 'd2-collapsed' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const transportDisabled = !videos1.length && !videos2.length

  return (
    <>
      <TopBar capture={captureSelect} mode={mode} onModeChange={changeMode} />

      {missing1 > 0 && (
        <p className="notice warn">
          {missing1} camera(s) have no annotated video for this detector and were skipped.
        </p>
      )}
      {comparison && missing2 > 0 && (
        <p className="notice warn">
          {missing2} camera(s) have no annotated video for the D2 dataset and were skipped.
        </p>
      )}

      <main className={layoutClass}>
        <DatasetControls groups={groups} />

        <section className={`video-panel${videosVisible ? '' : ' is-collapsed'}`} aria-label="D1 cameras">
          <div className="video-panel-header">
            <span className="panel-title">{comparison ? 'Cameras D1' : 'Cameras'}</span>
            <button
              type="button"
              className="video-panel-toggle"
              onClick={() => setVideosVisible((visible) => !visible)}
              aria-label={videosVisible ? 'Hide D1 cameras' : 'Show D1 cameras'}
              aria-expanded={videosVisible}
              title={videosVisible ? 'Hide cameras' : 'Show cameras'}
            >
              {videosVisible ? '<' : '>'}
            </button>
          </div>
          <div className="video-panel-content" hidden={!videosVisible}>
            <VideoRow videos={videos1} keyPrefix={d1Prefix} register={playback.register} />
          </div>
        </section>

        <section
          className={[
            'detail-panel',
            !chartsVisible ? 'charts-collapsed' : '',
            !viewerVisible ? 'viewer-collapsed' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <ChartPanel
            dataset={variant1.data?.chart ?? null}
            dataset2={comparison ? variant2.data?.chart ?? null : null}
            comparison={comparison}
            loading={variant1.loading}
            error={variant1.error}
            frame={playback.frame}
            seek={playback.seek}
            collapsed={!chartsVisible}
            onToggleCollapse={() => setChartsVisible((value) => !value)}
          />
          <div className={`panel-cell${viewerVisible ? '' : ' is-collapsed'}`}>
            <div className="panel-header">
              <span className="panel-title">3D Viewer</span>
              <button
                type="button"
                className="video-panel-toggle"
                onClick={() => setViewerVisible((value) => !value)}
                aria-label={viewerVisible ? 'Hide 3D viewer' : 'Show 3D viewer'}
                aria-expanded={viewerVisible}
                title={viewerVisible ? 'Hide 3D viewer' : 'Show 3D viewer'}
              >
                {viewerVisible ? '<' : '>'}
              </button>
            </div>
            {viewerVisible &&
              (markersUrl1 ? (
                <MarkerViewer3D
                  data={variant1.data}
                  data2={comparison ? variant2.data : null}
                  loading={variant1.loading}
                  error={variant1.error}
                  frame={playback.frame}
                />
              ) : (
                <p className="panel-hint">
                  No marker data. Run <code>tools/build_variants.py</code> for this capture.
                </p>
              ))}
          </div>
        </section>

        {comparison && (
          <section className={`video-panel${videosVisible2 ? '' : ' is-collapsed'}`} aria-label="D2 cameras">
            <div className="video-panel-header">
              <span className="panel-title">Cameras D2</span>
              <button
                type="button"
                className="video-panel-toggle"
                onClick={() => setVideosVisible2((visible) => !visible)}
                aria-label={videosVisible2 ? 'Hide D2 cameras' : 'Show D2 cameras'}
                aria-expanded={videosVisible2}
                title={videosVisible2 ? 'Hide cameras' : 'Show cameras'}
              >
                {videosVisible2 ? '<' : '>'}
              </button>
            </div>
            <div className="video-panel-content" hidden={!videosVisible2}>
              <VideoRow videos={videos2} keyPrefix={d2Prefix} register={playback.register} />
            </div>
          </section>
        )}
      </main>

      <TransportBar playback={playback} disabled={transportDisabled} />
    </>
  )
}
