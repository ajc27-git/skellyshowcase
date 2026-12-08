import { Picker, type SelectConfig } from './Picker'

export interface DatasetControlGroup {
  key: string
  label?: string
  detector: SelectConfig
  model: SelectConfig
  cameras: SelectConfig
}

interface Props {
  groups: DatasetControlGroup[]
  fps: number
}

/**
 * Top section of the showcase layout: the dataset selectors that narrow a capture down to one
 * (detector, model, camera subset) triple. In comparison mode there are two groups (D1 and D2),
 * each offering only combinations that exist.
 */
export function DatasetControls({ groups, fps }: Props) {
  const showLabels = groups.length > 1
  return (
    <section className="dataset-controls" aria-label="Dataset selection">
      {groups.map((group) => (
        <div className="dataset-group" key={group.key}>
          {showLabels && group.label ? (
            <span className="dataset-group-label">{group.label}</span>
          ) : null}
          <Picker id={`${group.key}-detector`} label="Detector" {...group.detector} />
          <Picker id={`${group.key}-model`} label="Model" {...group.model} />
          <Picker id={`${group.key}-cameras`} label="Cameras" {...group.cameras} />
        </div>
      ))}

      <div className="stat dataset-stat">
        <span className="picker-label">Framerate</span>
        <span className="stat-value">{fps.toFixed(2)} fps</span>
      </div>
    </section>
  )
}
