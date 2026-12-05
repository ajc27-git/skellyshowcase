interface Option {
  value: string
  label: string
}

interface Props {
  id: string
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  disabled?: boolean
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
