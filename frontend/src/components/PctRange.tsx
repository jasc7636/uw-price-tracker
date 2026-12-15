import * as Slider from '@radix-ui/react-slider'
import { useEffect, useState } from 'react'
import { PCT_CEIL, PCT_FLOOR } from '../lib/format'
import styles from './PctRange.module.scss'

export type PctRangeValue = [number, number]

export const FULL_RANGE: PctRangeValue = [PCT_FLOOR, PCT_CEIL]

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** A typed percentage. Applied on Enter or when the field loses focus, clamped to [min, max]. */
function PctInput({ value, min, max, label, onCommit }: { value: number; min: number; max: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])

  const commit = () => {
    const n = Number.parseInt(draft, 10)
    const next = Number.isNaN(n) ? value : clamp(n, min, max)
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }

  return (
    <input
      className={styles.input}
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      maxLength={3}
      aria-label={label}
      value={draft}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          setDraft(String(value))
          e.stopPropagation()
        }
      }}
    />
  )
}

/** Price % range, 85 % to 110 % of the base price: a two-thumb slider plus two fields for exact entry. */
export function PctRange({ value, onChange }: { value: PctRangeValue; onChange: (v: PctRangeValue) => void }) {
  const [low, high] = value
  const base = ((100 - PCT_FLOOR) / (PCT_CEIL - PCT_FLOOR)) * 100
  return (
    <div className={styles.range}>
      <span className={styles.label}>Price %</span>
      <Slider.Root
        className={styles.root}
        min={PCT_FLOOR}
        max={PCT_CEIL}
        step={1}
        value={value}
        onValueChange={([l, h]) => onChange([l ?? PCT_FLOOR, h ?? PCT_CEIL])}
        aria-label="Price % range"
      >
        <Slider.Track className={styles.track}>
          <span className={styles.base} style={{ left: `${base}%` }} />
          <Slider.Range className={styles.fill} />
        </Slider.Track>
        <Slider.Thumb className={styles.thumb} aria-label="Lowest price %" />
        <Slider.Thumb className={styles.thumb} aria-label="Highest price %" />
      </Slider.Root>
      <span className={styles.values}>
        <PctInput value={low} min={PCT_FLOOR} max={high} label="Lowest price %" onCommit={(n) => onChange([n, high])} />
        <span aria-hidden>–</span>
        <PctInput value={high} min={low} max={PCT_CEIL} label="Highest price %" onCommit={(n) => onChange([low, n])} />
        <span aria-hidden>%</span>
      </span>
    </div>
  )
}
