import { parquetMetadata, parquetRead } from 'hyparquet'
import type { FileMetaData } from 'hyparquet'

export type ChartGroupKind = 'trajectory' | 'angle'

/**
 * Canonical chart order for channels. Center of mass is a single point, so it leads the
 * trajectory series; anything not listed keeps the order the variant declares. This ordering is
 * applied once, when the series are built, so every consumer (the default chart grid, the series
 * dropdown) sees the same sequence.
 */
const CHANNEL_PRIORITY = ['DERIVED_POINTS']

export function channelRank(channel: string): number {
  const index = CHANNEL_PRIORITY.indexOf(channel)
  return index === -1 ? CHANNEL_PRIORITY.length : index
}

/** One plottable series: a scalar sampled once per frame. */
export interface ChartSeriesData {
  /** Unique within a dataset, e.g. `KEYPOINTS_3D:nose:x`. */
  id: string
  kind: ChartGroupKind
  channel: string
  channelLabel: string
  entity: string
  component: string
  units: string
  /** One value per frame; NaN means missing (the line must break, not interpolate). */
  values: Float32Array
}

export interface ChartGroupData {
  kind: ChartGroupKind
  label: string
  series: ChartSeriesData[]
}

export interface ChartDataset {
  frameCount: number
  fps: number
  /** Authoritative per-frame seconds, straight from `timestamp_s`. */
  timestamps: Float64Array
  groups: ChartGroupData[]
}

export interface MarkerData {
  detectorKey: string
  detectorLabel: string
  variant: string
  /** Marker names in column order; differs per detector (247 for Mediapipe, 169 for RTMW). */
  names: string[]
  /** Bone pairs as indices into `names`, declared by the recording itself. */
  connections: Array<[number, number]>
  /** frameCount * names.length * 3, millimetres in the calibrated_world basis. NaN = not reconstructed. */
  positions: Float32Array
  frameCount: number
  units: string
  basis: string
  /**
   * frameCount * 3, millimetres in the calibrated_world basis: the standard_human center of mass.
   * Null when the variant carries no `DERIVED_POINTS/center_of_mass` channel. NaN = frame missing.
   */
  centerOfMass: Float32Array | null
  /** Every chartable channel the variant carries (trajectories + angles). */
  chart: ChartDataset
}

interface ChannelMeta {
  kind: ChartGroupKind
  label: string
  units: string
  names: string[]
  components: string[]
  column: string
}

interface VariantMetadata {
  detector_key: string
  detector_label: string
  variant: string
  units: string
  basis: string
  frame_count: number
  fps_nominal?: number
  markers: string[]
  connections: string[][]
  channels?: Record<string, ChannelMeta>
}

const METADATA_KEY = 'skellyshowcase.variant'

function readMetadata(metadata: FileMetaData): VariantMetadata {
  const entry = metadata.key_value_metadata?.find((item) => item.key === METADATA_KEY)
  if (!entry?.value) {
    throw new Error(
      `The Parquet has no "${METADATA_KEY}" metadata. Regenerate it with tools/build_variants.py.`,
    )
  }
  return JSON.parse(entry.value) as VariantMetadata
}

/** Leaf column names in file order, so columns are addressed by schema position, not by parsing names. */
function leafColumnNames(metadata: FileMetaData): string[] {
  return metadata.schema.filter((element) => !element.num_children).map((element) => element.name)
}

function finiteOrNaN(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN
}

/** Joint angles are stored in radians; the chart shows degrees. */
const RAD_TO_DEG = 180 / Math.PI

export async function loadMarkers(url: string, signal?: AbortSignal): Promise<MarkerData> {
  let response: Response
  try {
    response = await fetch(url, { signal, cache: 'no-store' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error(`Could not fetch ${url}. Is the data server running?`)
  }
  if (!response.ok) throw new Error(`${url} returned ${response.status} ${response.statusText}`)

  const buffer = await response.arrayBuffer()
  const metadata = parquetMetadata(buffer)
  const spec = readMetadata(metadata)

  const names = spec.markers
  if (!Array.isArray(names) || names.length === 0) throw new Error('Marker metadata is empty')

  const markerIndex = new Map(names.map((name, index) => [name, index]))
  const connections: Array<[number, number]> = []
  for (const pair of spec.connections ?? []) {
    const a = markerIndex.get(pair[0])
    const b = markerIndex.get(pair[1])
    if (a !== undefined && b !== undefined) connections.push([a, b])
  }

  const columnNames = leafColumnNames(metadata)
  const position = new Map(columnNames.map((name, index) => [name, index]))
  const frameColumn = position.get('frame_number')
  if (frameColumn === undefined) throw new Error('Parquet is missing frame_number')
  const timestampColumn = position.get('timestamp_s')

  const xyzOffset = new Int32Array(names.length * 3)
  const axes = ['x', 'y', 'z'] as const
  for (let index = 0; index < names.length; index += 1) {
    for (let axis = 0; axis < axes.length; axis += 1) {
      const column = position.get(`${names[index]}.${axes[axis]}`)
      if (column === undefined) throw new Error(`Parquet is missing column ${names[index]}.${axes[axis]}`)
      xyzOffset[index * 3 + axis] = column
    }
  }

  // Read every column: 743 columns for 1275 rows is cheap, and it avoids depending on how a
  // Parquet reader interprets dots inside a column name.
  const collected: { rows: unknown[][] } = { rows: [] }
  await parquetRead({
    file: buffer,
    metadata,
    onComplete: (data) => {
      collected.rows = data as unknown[][]
    },
  })
  const rows = collected.rows
  if (rows.length === 0) throw new Error('Parquet decoded no rows')

  const frameCount = spec.frame_count ?? rows.length
  const positions = new Float32Array(frameCount * names.length * 3)
  for (const row of rows) {
    const frame = Number(row[frameColumn])
    if (!Number.isInteger(frame) || frame < 0 || frame >= frameCount) continue
    const base = frame * names.length * 3
    for (let marker = 0; marker < names.length; marker += 1) {
      const target = base + marker * 3
      positions[target] = finiteOrNaN(row[xyzOffset[marker * 3]])
      positions[target + 1] = finiteOrNaN(row[xyzOffset[marker * 3 + 1]])
      positions[target + 2] = finiteOrNaN(row[xyzOffset[marker * 3 + 2]])
    }
  }

  const timestamps = new Float64Array(frameCount)
  timestamps.fill(Number.NaN)
  if (timestampColumn !== undefined) {
    for (const row of rows) {
      const frame = Number(row[frameColumn])
      if (!Number.isInteger(frame) || frame < 0 || frame >= frameCount) continue
      timestamps[frame] = finiteOrNaN(row[timestampColumn])
    }
  }

  const groups: ChartGroupData[] = []
  // Older variant files predate the `channels` block; fall back to their KEYPOINTS_3D columns so
  // trajectories still chart. Regenerating with tools/build_variants.py adds angles too.
  const fallbackChannels: Record<string, ChannelMeta> = {
    KEYPOINTS_3D: {
      kind: 'trajectory',
      label: 'Markers',
      units: spec.units ?? 'mm',
      names,
      components: ['x', 'y', 'z'],
      column: '{name}.{component}',
    },
  }
  const channelSpecs =
    spec.channels && Object.keys(spec.channels).length > 0 ? spec.channels : fallbackChannels
  // Array.prototype.sort is stable, so equal ranks keep the order the variant declares.
  const orderedChannels = Object.entries(channelSpecs).sort(
    ([a], [b]) => channelRank(a) - channelRank(b),
  )
  for (const kind of ['trajectory', 'angle'] as ChartGroupKind[]) {
    const series: ChartSeriesData[] = []
    for (const [channel, meta] of orderedChannels) {
      if (meta.kind !== kind) continue
      const entities = Array.isArray(meta.names) ? meta.names : []
      const components =
        Array.isArray(meta.components) && meta.components.length ? meta.components : ['value']
      for (const entity of entities) {
        for (const component of components) {
          const columnName = meta.column
            .split('{name}')
            .join(entity)
            .split('{component}')
            .join(component)
          const column = position.get(columnName)
          if (column === undefined) continue
          const values = new Float32Array(frameCount)
          values.fill(Number.NaN)
          for (const row of rows) {
            const frame = Number(row[frameColumn])
            if (!Number.isInteger(frame) || frame < 0 || frame >= frameCount) continue
            const raw = finiteOrNaN(row[column])
            values[frame] = kind === 'angle' ? raw * RAD_TO_DEG : raw
          }
          series.push({
            id: `${channel}:${entity}:${component}`,
            kind,
            channel,
            channelLabel: meta.label,
            entity,
            component,
            units: kind === 'angle' ? 'deg' : meta.units,
            values,
          })
        }
      }
    }
    if (series.length > 0) {
      groups.push({ kind, label: kind === 'trajectory' ? 'Trajectories' : 'Angles', series })
    }
  }

  const chart: ChartDataset = {
    frameCount,
    fps: spec.fps_nominal ?? 0,
    timestamps,
    groups,
  }

  return {
    detectorKey: spec.detector_key,
    detectorLabel: spec.detector_label,
    variant: spec.variant,
    names,
    connections,
    positions,
    frameCount,
    units: spec.units ?? 'mm',
    basis: spec.basis ?? 'blender_x_right_y_forward_z_up',
    centerOfMass: centerOfMassTrack(groups, frameCount),
    chart,
  }
}

/**
 * Re-pack the `center_of_mass` chart series into one xyz track for the 3D scene. Reusing the series
 * means the 3D point and the charts can never disagree about the value.
 */
function centerOfMassTrack(groups: ChartGroupData[], frameCount: number): Float32Array | null {
  const axes = new Map<number, Float32Array>()
  for (const group of groups) {
    for (const series of group.series) {
      if (series.channel !== 'DERIVED_POINTS' || series.entity !== 'center_of_mass') continue
      const axis = series.component === 'x' ? 0 : series.component === 'y' ? 1 : series.component === 'z' ? 2 : -1
      if (axis >= 0) axes.set(axis, series.values)
    }
  }
  if (axes.size === 0) return null
  const track = new Float32Array(frameCount * 3)
  track.fill(Number.NaN)
  for (const [axis, values] of axes) {
    for (let frame = 0; frame < frameCount; frame += 1) {
      track[frame * 3 + axis] = values[frame]
    }
  }
  return track
}
