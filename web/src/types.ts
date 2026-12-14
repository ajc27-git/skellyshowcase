export type AnalysisMode = 'single' | 'comparison'

export interface CatalogDetector {
  detector_key: string
  label: string | null
}

export interface CatalogCapture {
  capture_id: string
  path: string
  camera_count: number | null
  frame_count: number | null
  fps_nominal: number | null
  detectors: CatalogDetector[]
}

export interface Catalog {
  schema_version: number
  captures: CatalogCapture[]
}

export interface CameraGeometry {
  fx?: number
  fy?: number
  cx?: number
  cy?: number
  k1?: number
  k2?: number
  p1?: number
  p2?: number
}

export interface CameraPose {
  quaternion_wxyz?: number[]
  translation?: number[]
}

export interface CaptureCamera {
  ordinal: number
  camera_id: string
  label: string
  width: number | null
  height: number | null
  calibration_id: string | null
  intrinsics: CameraGeometry
  extrinsics: CameraPose
  /** detector_key -> path relative to the capture folder */
  media: Record<string, string>
}

export interface MediaFile {
  camera_ordinal: number
  path: string
  bytes: number
  duration_s?: number | null
  frame_count?: number | null
  faststart?: boolean | null
  max_keyframe_gap?: number | null
  sha256?: string | null
}

export interface DetectorArchiveRun {
  run_id: number
  variant: string
  camera_set: string
  camera_count: number
  frame_count: number
  triangulation?: Record<string, unknown> | null
  filtering?: Record<string, unknown> | null
}

export interface DetectorArchive {
  parquet: string
  bytes: number
  sha256: string
  recording_info: string | null
  recording_id: string
  runs: DetectorArchiveRun[]
}

export interface DetectorMedia {
  annotated_dir: string
  /** Original-resolution derived videos, kept alongside the default (possibly scaled) folder. */
  annotated_highres_dir?: string | null
  encoding: {
    codec?: string
    crf?: number
    gop?: number
    faststart?: boolean
    audio?: boolean
    /** Bounding box the annotated videos were fitted into, or "source" for native resolution. */
    scale?: string
  }
  files: MediaFile[]
}

export interface VariantFile {
  variant: string
  parquet: string
  bytes: number
  sha256: string
  channel: string
  markers: number
  connections: number
  frame_count: number
}

export interface CaptureDetector {
  detector_key: string
  label: string
  dir: string
  detector_type: string
  detector: Record<string, unknown>
  effective_settings_sha256: string
  channels: string[]
  archive: DetectorArchive
  media: DetectorMedia
  /** Compact per-variant marker data, written by tools/build_variants.py. */
  variants?: VariantFile[]
}

export interface CaptureTiming {
  fps_nominal: number
  frame_count: number
  duration_s: number
  first_timestamp_s: number
  last_timestamp_s: number
}

export type RejectionState = 'oroff' | 'oron'

/**
 * Variant stems for one detector inside a camera set, keyed by outlier-rejection state. Legacy
 * bundles used a bare string; readers accept both shapes.
 */
export type CameraSetVariantMap = Partial<Record<RejectionState, string>>
export type CameraSetDetectorVariants = string | CameraSetVariantMap

export interface CaptureCameraSet {
  camera_set: string
  label: string | null
  camera_ids: string[]
  /** detector_key -> variant stem(s), e.g. `{ oroff: "cams-...-oroff", oron: "cams-...-oron" }`. */
  variants: Record<string, CameraSetDetectorVariants>
}

export interface CaptureIndex {
  schema_version: number
  capture_id: string
  timing: CaptureTiming
  sensor_group: string
  camera_count: number
  cameras: CaptureCamera[]
  // Optional: older bundles may omit camera subsets.
  camera_sets?: CaptureCameraSet[]
  detectors: CaptureDetector[]
}
