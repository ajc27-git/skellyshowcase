import { Picker, type SelectConfig } from './Picker'

export interface DatasetControlGroup {
  key: string
  label?: string
  /** Optional label accent, used so a group's color matches its layer in the 3D viewer. */
  labelColor?: string
  detector: SelectConfig
  model: SelectConfig
  cameras: SelectConfig
  rejection: SelectConfig
}

interface Props {
  groups: DatasetControlGroup[]
}

/**
 * Top section of the showcase layout: the dataset selectors that narrow a capture down to one
 * (detector, model, camera subset) triple. In comparison mode there are two groups, each centered
 * in its own half of the bar; in single mode the single group is centered in the whole bar.
 */
export function DatasetControls({ groups }: Props) {
  const comparison = groups.length > 1
  return (
    <section
      className={`dataset-controls ${comparison ? 'is-comparison' : 'is-single'}`}
      aria-label="Dataset selection"
    >
      {groups.map((group) => (
        <div className="dataset-group" key={group.key}>
          {comparison && group.label ? (
            <span
              className="dataset-group-label"
              style={group.labelColor ? { color: group.labelColor } : undefined}
            >
              {group.label}
            </span>
          ) : null}
          <Picker id={`${group.key}-detector`} label="Detector" {...group.detector} />
          <Picker id={`${group.key}-model`} label="Model" {...group.model} />
          <Picker id={`${group.key}-rejection`} label="Outlier Rejection" {...group.rejection} />
          <Picker id={`${group.key}-cameras`} label="Cameras" {...group.cameras} />
        </div>
      ))}
    </section>
  )
}
