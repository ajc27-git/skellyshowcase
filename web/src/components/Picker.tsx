interface Option {
  value: string
  label: string
}

export interface SelectConfig {
  value: string
  options: Option[]
  onChange: (value: string) => void
  disabled?: boolean
}

interface Props extends SelectConfig {
  id: string
  label: string
}

export function Picker({ id, label, value, options, onChange, disabled = false }: Props) {
  return (
    <label className="picker" htmlFor={id}>
      <span className="picker-label">{label}</span>
      <select
        id={id}
        value={value}
        disabled={disabled || options.length < 2}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
