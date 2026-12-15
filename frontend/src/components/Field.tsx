import { useId } from 'react'
import * as RadixSelect from '@radix-ui/react-select'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import styles from './Field.module.scss'
import { Icon } from './Icon'

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className={styles.search}>
      <Icon name="search" />
      <input type="search" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/** A labelled text input. `error` marks it invalid and says why below it. */
export function TextField({
  value,
  onChange,
  label,
  placeholder,
  error,
}: {
  value: string
  onChange: (v: string) => void
  label: string
  placeholder?: string
  error?: string | null
}) {
  const id = useId()
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        id={id}
        className={styles.input}
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

const ALL = '__all__'

export function Select({
  value,
  onChange,
  options,
  allLabel,
  label,
}: {
  value: string | null
  onChange: (v: string | null) => void
  options: (string | { value: string; label: string })[]
  /** Label of an extra first option meaning "no filter" (value null). */
  allLabel?: string
  label: string
}) {
  const choices = [
    ...(allLabel ? [{ value: ALL, label: allLabel }] : []),
    ...options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)),
  ]
  return (
    <RadixSelect.Root value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <RadixSelect.Trigger className={styles.trigger} aria-label={label}>
        <RadixSelect.Value />
        <RadixSelect.Icon>
          <Icon name="chevronDown" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content className={styles.content} position="popper" sideOffset={4}>
          <RadixSelect.Viewport className={styles.viewport}>
            {choices.map((choice) => (
              <RadixSelect.Item key={choice.value} value={choice.value} className={styles.item}>
                <RadixSelect.ItemText>{choice.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <Icon name="check" />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  )
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  label: string
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={styles.segmented}
      value={value}
      aria-label={label}
      onValueChange={(v) => v && onChange(v as T)}
    >
      {options.map((o) => (
        <ToggleGroup.Item key={o.value} value={o.value} className={styles.segment}>
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  )
}
