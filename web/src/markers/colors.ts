/** Marker/bone colors for the two datasets shown in comparison mode. */
export interface DatasetColor {
  marker: string
  bone: string
  /** Center-of-mass sphere; distinct from both datasets' markers so the two spheres stay apart. */
  centerOfMass: string
}

export const DATASET_COLORS: { d1: DatasetColor; d2: DatasetColor } = {
  d1: { marker: '#a4d6d9', bone: '#4a676b', centerOfMass: '#c792ea' },
  d2: { marker: '#f0a53a', bone: '#8a5a1f', centerOfMass: '#ff7ab6' },
}
