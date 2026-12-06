import type { ChartSeriesData } from '../markers/loadMarkers'

/** Human label for a series: `nose · x` for trajectories, the joint name for angles. */
export function seriesLabel(series: ChartSeriesData): string {
  return series.kind === 'angle' ? series.entity : `${series.entity} · ${series.component}`
}
