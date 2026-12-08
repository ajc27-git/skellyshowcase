/** Marker/bone colors for the two datasets shown in comparison mode. */
export interface DatasetColor {
  marker: string
  bone: string
}

export const DATASET_COLORS: { d1: DatasetColor; d2: DatasetColor } = {
  d1: { marker: '#a4d6d9', bone: '#4a676b' },
  d2: { marker: '#f0a53a', bone: '#8a5a1f' },
}
