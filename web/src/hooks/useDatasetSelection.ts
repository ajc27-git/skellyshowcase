import { useMemo, useState } from 'react'
import {
  REJECTION_LABELS,
  REJECTION_ORDER,
  cameraSetLabel,
  detectorFamily,
  familyLabel,
  modelLabel,
  normalizeVariantChoices,
  sortByModelOrder,
} from '../detectors'
import type { SelectConfig } from '../components/Picker'
import type {
  CaptureCameraSet,
  CaptureDetector,
  CaptureIndex,
  RejectionState,
} from '../types'

export interface FamilyGroup {
  family: string
  label: string
  detectors: CaptureDetector[]
}

export interface DatasetSelection {
  family: FamilyGroup | undefined
  detector: CaptureDetector | undefined
  cameraSet: CaptureCameraSet | undefined
  cameraSets: CaptureCameraSet[]
  /** Effective outlier-rejection state for the current detector and camera set. */
  rejection: RejectionState
  /** Variant stem chosen by (detector, camera set, rejection). */
  variantName: string | undefined
  detectorSelect: SelectConfig
  modelSelect: SelectConfig
  cameraSelect: SelectConfig
  rejectionSelect: SelectConfig
  /** Copy another selection's keys into this one (used to default D2 = D1). */
  syncFrom: (other: DatasetSelection) => void
}

/** Detector families for a capture, grouped and ordered (MediaPipe, RTMW, …). */
export function useFamilies(index: CaptureIndex): FamilyGroup[] {
  return useMemo(() => {
    const groups = new Map<string, CaptureDetector[]>()
    for (const detector of index.detectors) {
      const family = detectorFamily(detector)
      const bucket = groups.get(family)
      if (bucket) bucket.push(detector)
      else groups.set(family, [detector])
    }
    return [...groups.entries()].map(([family, detectors]) => ({
      family,
      label: familyLabel(family),
      detectors: sortByModelOrder(detectors, family),
    }))
  }, [index.detectors])
}

/**
 * One cascading selection (capture -> family -> model -> camera subset). Holds its own state so a
 * single Viewer can drive two independent datasets (D1 and D2) from the same capture.
 */
export function useDatasetSelection(index: CaptureIndex, families: FamilyGroup[]): DatasetSelection {
  const [familyKey, setFamilyKey] = useState('')
  const [detectorKey, setDetectorKey] = useState('')
  const [cameraSetKey, setCameraSetKey] = useState('')
  // Prefer outlier rejection ON when both states exist; fall back to whichever state is available.
  const [rejectionKey, setRejectionKey] = useState<RejectionState>('oron')

  // Effective values fall back to the first valid option, so a stale selection never blocks render.
  const family = families.find((entry) => entry.family === familyKey) ?? families[0]
  const detector =
    family?.detectors.find((entry) => entry.detector_key === detectorKey) ?? family?.detectors[0]

  const cameraSets = useMemo(() => {
    if (!detector) return []
    return (index.camera_sets ?? []).filter(
      (set) => Object.keys(normalizeVariantChoices(set.variants?.[detector.detector_key])).length > 0,
    )
  }, [index.camera_sets, detector])

  const cameraSet = cameraSets.find((set) => set.camera_set === cameraSetKey) ?? cameraSets[0]

  const variantChoices = useMemo(
    () =>
      detector && cameraSet
        ? normalizeVariantChoices(cameraSet.variants?.[detector.detector_key])
        : {},
    [detector, cameraSet],
  )
  const availableRejections = REJECTION_ORDER.filter((state) => variantChoices[state])
  const defaultRejection: RejectionState = availableRejections.includes('oron')
    ? 'oron'
    : availableRejections[0] ?? 'oroff'
  const rejection = availableRejections.includes(rejectionKey) ? rejectionKey : defaultRejection
  const variantName = variantChoices[rejection]

  const detectorSelect: SelectConfig = {
    value: family?.family ?? '',
    options: families.map((entry) => ({ value: entry.family, label: entry.label })),
    onChange: setFamilyKey,
    disabled: families.length < 2,
  }

  const modelSelect: SelectConfig = {
    value: detector?.detector_key ?? '',
    options: (family?.detectors ?? []).map((entry) => ({
      value: entry.detector_key,
      label: modelLabel(entry),
    })),
    onChange: setDetectorKey,
    disabled: (family?.detectors.length ?? 0) < 2,
  }

  const cameraSelect: SelectConfig = {
    value: cameraSet?.camera_set ?? '',
    options: cameraSets.map((set) => ({
      value: set.camera_set,
      label: cameraSetLabel(set.label, set.camera_ids.length),
    })),
    onChange: setCameraSetKey,
    disabled: cameraSets.length < 2,
  }

  const rejectionSelect: SelectConfig = {
    value: rejection,
    options: availableRejections.map((state) => ({
      value: state,
      label: REJECTION_LABELS[state],
    })),
    onChange: (value) => setRejectionKey(value as RejectionState),
    disabled: availableRejections.length < 2,
  }

  const syncFrom = (other: DatasetSelection) => {
    setFamilyKey(other.family?.family ?? '')
    setDetectorKey(other.detector?.detector_key ?? '')
    setCameraSetKey(other.cameraSet?.camera_set ?? '')
    setRejectionKey(other.rejection)
  }

  return {
    family,
    detector,
    cameraSet,
    cameraSets,
    rejection,
    variantName,
    detectorSelect,
    modelSelect,
    cameraSelect,
    rejectionSelect,
    syncFrom,
  }
}
