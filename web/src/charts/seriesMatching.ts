import type { ChartSeriesData } from '../markers/loadMarkers'

/**
 * Equivalent wholebody markers across trackers.
 *
 * Mediapipe and RTMW agree on most body names, but not all: Mediapipe has inner/outer eye and
 * mouth points plus virtual body centres, while RTMW has COCO toes and no such points. The hand
 * models are named completely differently (Mediapipe `thumb_cmc` vs RTMW `thumb1`), so those pairs
 * are spelled out explicitly. Pairs are treated as bidirectional aliases.
 */
const BODY_PAIRS: Array<[string, string]> = [
  ['left_eye_inner', 'left_eye'],
  ['left_eye_outer', 'left_eye'],
  ['right_eye_inner', 'right_eye'],
  ['right_eye_outer', 'right_eye'],
  ['mouth_left', 'nose'],
  ['mouth_right', 'nose'],
  // Mediapipe names the front tip of the foot; RTMW tracks the toes.
  ['left_foot_index', 'left_big_toe'],
  ['left_foot_index', 'left_small_toe'],
  ['right_foot_index', 'right_big_toe'],
  ['right_foot_index', 'right_small_toe'],
  // Mediapipe exposes hand landmarks as body points; RTMW has no body equivalent.
  ['left_pinky', 'left_wrist'],
  ['left_index', 'left_wrist'],
  ['left_thumb', 'left_wrist'],
  ['right_pinky', 'right_wrist'],
  ['right_index', 'right_wrist'],
  ['right_thumb', 'right_wrist'],
  // Mediapipe-only virtual markers.
  ['head_center', 'nose'],
  ['neck_center', 'left_shoulder'],
  ['trunk_center', 'left_shoulder'],
  ['hips_center', 'left_hip'],
]

/** Mediapipe hand suffix -> RTMW/COCO canonical suffix. */
const HAND_PAIRS: Array<[string, string]> = [
  ['wrist', 'root'],
  ['thumb_cmc', 'thumb1'],
  ['thumb_mcp', 'thumb2'],
  ['thumb_ip', 'thumb3'],
  ['thumb_tip', 'thumb4'],
  ['index_finger_mcp', 'forefinger1'],
  ['index_finger_pip', 'forefinger2'],
  ['index_finger_dip', 'forefinger3'],
  ['index_finger_tip', 'forefinger4'],
  ['middle_finger_mcp', 'middle_finger1'],
  ['middle_finger_pip', 'middle_finger2'],
  ['middle_finger_dip', 'middle_finger3'],
  ['middle_finger_tip', 'middle_finger4'],
  ['ring_finger_mcp', 'ring_finger1'],
  ['ring_finger_pip', 'ring_finger2'],
  ['ring_finger_dip', 'ring_finger3'],
  ['ring_finger_tip', 'ring_finger4'],
  ['pinky_mcp', 'pinky_finger1'],
  ['pinky_pip', 'pinky_finger2'],
  ['pinky_dip', 'pinky_finger3'],
  ['pinky_tip', 'pinky_finger4'],
]

const BODY_ALIASES = (() => {
  const aliases = new Map<string, string[]>()
  const add = (from: string, to: string) => {
    const list = aliases.get(from)
    if (!list) aliases.set(from, [to])
    else if (!list.includes(to)) list.push(to)
  }
  for (const [left, right] of BODY_PAIRS) {
    add(left, right)
    add(right, left)
  }
  return aliases
})()

function handAliases(entity: string): string[] {
  const match = /^(left_hand_|right_hand_)(.+)$/.exec(entity)
  if (!match) return []
  const prefix = match[1]
  const suffix = match[2]
  const result: string[] = []
  for (const [mediapipe, canonical] of HAND_PAIRS) {
    if (suffix === mediapipe) result.push(prefix + canonical)
    else if (suffix === canonical) result.push(prefix + mediapipe)
  }
  return result
}

function aliasesFor(entity: string): string[] {
  return [...(BODY_ALIASES.get(entity) ?? []), ...handAliases(entity)]
}

/** Split `CHANNEL:entity:component` without assuming entity names contain no colons. */
function parseSeriesId(id: string): { channel: string; entity: string; component: string } | null {
  const first = id.indexOf(':')
  const last = id.lastIndexOf(':')
  if (first < 0 || last <= first) return null
  return { channel: id.slice(0, first), entity: id.slice(first + 1, last), component: id.slice(last + 1) }
}

/**
 * Face topologies differ (Mediapipe 478-mesh subset vs COCO 68 points), so numeric names are not
 * semantically interchangeable. The closest numeric index is still the best cheap match and keeps
 * the comparison on the same region of the face rather than snapping to the body.
 */
function nearestFaceSeries(
  entity: string,
  channel: string,
  component: string,
  target: ChartSeriesData[],
): string | null {
  const match = /^face_(\d+)$/.exec(entity)
  if (!match) return null
  const sourceIndex = Number(match[1])
  let best: { id: string; distance: number } | null = null
  for (const series of target) {
    if (series.channel !== channel || series.component !== component) continue
    const candidate = /^face_(\d+)$/.exec(series.entity)
    if (!candidate) continue
    const distance = Math.abs(Number(candidate[1]) - sourceIndex)
    if (!best || distance < best.distance) best = { id: series.id, distance }
  }
  return best?.id ?? null
}

/**
 * Pick the series in `target` that corresponds to `sourceId`, translating marker names when the
 * trackers differ. Returns null when no plausible match exists.
 */
export function analogousSeriesId(sourceId: string, target: ChartSeriesData[]): string | null {
  const parsed = parseSeriesId(sourceId)
  if (!parsed) return null
  const { channel, entity, component } = parsed

  const find = (candidate: string) =>
    target.find(
      (series) =>
        series.channel === channel && series.entity === candidate && series.component === component,
    )?.id ?? null

  const exact = find(entity)
  if (exact) return exact

  for (const alias of aliasesFor(entity)) {
    const matched = find(alias)
    if (matched) return matched
  }

  return nearestFaceSeries(entity, channel, component, target)
}
