import { useId, useRef, type ReactNode, type Ref } from 'react'
import * as RadixSelect from '@radix-ui/react-select'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { Button } from './Button'
import { settleWhole } from '../lib/whole'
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

interface FieldProps {
  value: string
  onChange: (v: string) => void
  label: string
  /** Marks the input invalid, and says why below it. */
  error?: string | null
  /** The saved value, when the input has another one. Marks it as changed. */
  was?: string | null
  /** Shown below the input. */
  note?: ReactNode
  autoFocus?: boolean
}

/** The label above an input, and the note and the error below it. `input` gets the attributes that tie them together. */
function Labelled({
  label,
  error,
  was,
  note,
  input,
}: Pick<FieldProps, 'label' | 'error' | 'was' | 'note'> & {
  input: (tied: { id: string; className: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  const changed = was != null
  const describedBy = [(changed || note) && `${id}-note`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      {input({
        id,
        className: `${styles.input} ${changed ? styles.changed : ''}`,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy || undefined,
      })}
      {(changed || note) && (
        <div id={`${id}-note`} className={styles.note}>
          {changed && <span className={styles.was}>was {was}</span>} {note}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** A labelled text input. With `digits` it takes a whole number, and nothing else. With `capitalize`, phones start each word with a capital. */
export function TextField({
  value,
  onChange,
  placeholder,
  digits,
  capitalize,
  autoFocus,
  ...labels
}: FieldProps & { placeholder?: string; digits?: boolean; capitalize?: boolean }) {
  return (
    <Labelled
      {...labels}
      input={(tied) => (
        <input
          {...tied}
          type="text"
          inputMode={digits ? 'numeric' : undefined}
          autoComplete="off"
          autoCapitalize={capitalize ? 'words' : 'none'}
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={(e) => onChange(digits ? e.target.value.replace(/\D/g, '') : e.target.value)}
        />
      )}
    />
  )
}

/**
 * A labelled whole number from `min` to `max`, typed, or stepped by one with
 * the buttons around it and the arrow keys. While typing, any digits are
 * allowed: on leaving the input they are brought into range, and an empty one
 * becomes `empty`. It never shows an error.
 */
export function StepperField({
  value,
  onChange,
  label,
  min,
  max,
  empty,
  fewerLabel,
  moreLabel,
}: Pick<FieldProps, 'value' | 'onChange' | 'label'> & {
  min: number
  max: number
  /** The number an empty input stands for. */
  empty: number
  /** The name of the − button. */
  fewerLabel: string
  /** The name of the + button. */
  moreLabel: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const settled = settleWhole(value, min, max, empty)
  const step = (by: number) => onChange(String(settleWhole(String(settled + by), min, max, empty)))
  /** Steps with a button. One that the step disables can't keep the focus, so the number takes it. */
  const press = (by: number) => {
    step(by)
    if (settled + by <= min || settled + by >= max) input.current?.focus()
  }
  return (
    <Labelled
      label={label}
      input={(tied) => (
        <div className={styles.stepper}>
          <Button icon="minus" aria-label={fewerLabel} disabled={settled <= min} onClick={() => press(-1)} />
          <input
            {...tied}
            ref={input}
            className={`${tied.className} ${styles.stepperInput}`}
            role="spinbutton"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={String(settled) === value ? settled : undefined}
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
            onBlur={() => String(settled) !== value && onChange(String(settled))}
            onKeyDown={(e) => {
              const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
              if (!by) return
              e.preventDefault()
              step(by)
            }}
          />
          <Button icon="plus" aria-label={moreLabel} disabled={settled >= max} onClick={() => press(1)} />
        </div>
      )}
    />
  )
}

/** A labelled text to take elsewhere. It can't be changed, and is selected as a whole. */
export function ReadOnlyField({ value, label, ref }: Pick<FieldProps, 'value' | 'label'> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <Labelled label={label} input={(tied) => <input {...tied} ref={ref} type="text" readOnly value={value} onFocus={(e) => e.target.select()} />} />
  )
}

/** A labelled date and time in the browser's time zone, as `<input type="datetime-local">` holds it. */
export function DateTimeField({ value, onChange, max, ...labels }: Omit<FieldProps, 'autoFocus'> & { max?: string }) {
  return (
    <Labelled
      {...labels}
      input={(tied) => <input {...tied} type="datetime-local" value={value} max={max} onChange={(e) => onChange(e.target.value)} />}
    />
  )
}

/**
 * A labelled choice between names. It is the browser's own select: a page may
 * have hundreds of them, which are too many of the other kind, and phones have
 * a good one. Empty while nothing is chosen.
 */
export function ChoiceField({ value, onChange, options, autoFocus, ...labels }: FieldProps & { options: string[] }) {
  return (
    <Labelled
      {...labels}
      input={(tied) => (
        <select {...tied} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
    />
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
  describedBy,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  label: string
  /** The id of what describes the choice. */
  describedBy?: string
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={styles.segmented}
      value={value}
      aria-label={label}
      aria-describedby={describedBy}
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
