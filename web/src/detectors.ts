import type {
  CameraSetDetectorVariants,
  CaptureDetector,
  RejectionState,
} from './types'

/**
 * Presentation helpers that split a detector entry into the two levels the UI exposes:
 * a detector family (MediaPipe / RTMW) and a model within that family (Heavy, Full, …).
 *
 * Identity stays `detector_key`; these helpers only decide how a human reads a detector.
 */

const FAMILY_LABELS: Record<string, string> = {
  mediapipe: 'MediaPipe',
  rtmpose: 'RTMW',
}

const MEDIAPIPE_MODELS: Record<string, string> = {
  heavy: 'Heavy',
  full: 'Full',
  lite: 'Lite',
}
const MEDIAPIPE_MODEL_ORDER = ['heavy', 'full', 'lite']

const RTMW_MODELS: Record<string, string> = {
  'rtmw-x-l_384x288': 'High Res',
  'rtmw-x-l_256x192': 'Default',
  'rtmw-l-m_256x192': 'Fast',
}
const RTMW_MODEL_ORDER = ['rtmw-x-l_384x288', 'rtmw-x-l_256x192', 'rtmw-l-m_256x192']

/** Detector family, e.g. `mediapipe` or `rtmpose`. */
export function detectorFamily(detector: CaptureDetector): string {
  return detector.detector_type
}

export function familyLabel(family: string): string {
  return FAMILY_LABELS[family] ?? family
}

/** Raw model identity inside a detector: complexity for MediaPipe, model name for RTMW. */
export function modelId(detector: CaptureDetector): string {
  const config = detector.detector
  if (detector.detector_type === 'mediapipe') return String(config.model_complexity ?? '')
  if (detector.detector_type === 'rtmpose') return String(config.model_name ?? '')
  return ''
}

export function modelLabel(detector: CaptureDetector): string {
  const id = modelId(detector)
  if (detector.detector_type === 'mediapipe') return MEDIAPIPE_MODELS[id] ?? (id || detector.label)
  if (detector.detector_type === 'rtmpose') return RTMW_MODELS[id] ?? (id || detector.label)
  return id || detector.label
}

function modelOrder(family: string): string[] {
  if (family === 'mediapipe') return MEDIAPIPE_MODEL_ORDER
  if (family === 'rtmpose') return RTMW_MODEL_ORDER
  return []
}

/** Sort detectors by their family's canonical model order; unknown models go last. */
export function sortByModelOrder(detectors: CaptureDetector[], family: string): CaptureDetector[] {
  const order = modelOrder(family)
  if (!order.length) return detectors
  return [...detectors].sort((left, right) => {
    const leftIndex = order.indexOf(modelId(left))
    const rightIndex = order.indexOf(modelId(right))
    return (leftIndex === -1 ? order.length : leftIndex) - (rightIndex === -1 ? order.length : rightIndex)
  })
}

/** Camera-set option label: the dataset's own label, else "N cameras". */
export function cameraSetLabel(label: string | null | undefined, count: number): string {
  if (label && label.trim()) return label
  return `${count} camera${count === 1 ? '' : 's'}`
}

export const REJECTION_ORDER: RejectionState[] = ['oroff', 'oron']

export const REJECTION_LABELS: Record<RejectionState, string> = {
  oroff: 'Off',
  oron: 'On',
}

/** Read oron/oroff from a variant stem such as `cams-0-1-2-3-4__tri-min3-oron-drop1-t0.020`. */
export function rejectionStateFromVariant(variant: string): RejectionState {
  return /(?:^|-)oron(?:-|$)/.test(variant) ? 'oron' : 'oroff'
}

/** Normalize both the current object mapping and the legacy single-string mapping. */
export function normalizeVariantChoices(
  value: CameraSetDetectorVariants | undefined,
): Partial<Record<RejectionState, string>> {
  if (!value) return {}
  if (typeof value === 'string') return { [rejectionStateFromVariant(value)]: value }
  const normalized: Partial<Record<RejectionState, string>> = {}
  for (const state of REJECTION_ORDER) {
    const variant = value[state]
    if (typeof variant === 'string' && variant) normalized[state] = variant
  }
  return normalized
}
