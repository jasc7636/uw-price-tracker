import { useState, type FormEvent } from 'react'
import type { ApiError } from '../api/client'
import type { City } from '../api/types'
import { MAX_LEGS, type AnalyzerInputs, type AnalyzerProblems } from '../lib/analyzerView'
import { CITIES } from '../lib/rules'
import { Button } from './Button'
import { ErrorText } from './ErrorText'
import { ChoiceField, Checkbox, Segmented, TextField } from './Field'
import { GoodsOnBoard } from './GoodsOnBoard'
import styles from './RouteForm.module.scss'

const LEGS = Array.from({ length: MAX_LEGS }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))

interface RouteFormProps {
  inputs: AnalyzerInputs
  problems: AnalyzerProblems
  /** The server's answer when it refused what was asked. */
  refusal: ApiError | null
  onChange: (changed: Partial<Omit<AnalyzerInputs, 'tab'>>) => void
  onSubmit: () => void
}

/** What routes are asked for. */
export function RouteForm({ inputs, problems, refusal, onChange, onSubmit }: RouteFormProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit()
  }
  const [moreOpen, setMoreOpen] = useState(false)
  const next = inputs.tab === 'next'
  // A 422 is always about the goods on board: too heavy, or too many.
  const refusedGoods = next && refusal?.status === 422
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.fields}>
        {next && (
          <ChoiceField
            label="Start city"
            value={inputs.from}
            onChange={(from) => onChange({ from: from as City | '' })}
            options={CITIES}
            error={problems.from}
          />
        )}
        <TextField
          label="Capacity"
          digits
          value={inputs.capacity}
          onChange={(capacity) => onChange({ capacity })}
          error={problems.capacity}
          placeholder="Cargo weight your ship carries"
        />
        <div className={styles.legs}>
          <span className={styles.label}>Sailings, at most</span>
          <Segmented label="Sailings, at most" value={String(inputs.legs)} onChange={(legs) => onChange({ legs: Number(legs) })} options={LEGS} />
        </div>
      </div>
      {next ? (
        <GoodsOnBoard
          goods={inputs.goods}
          capacity={inputs.capacity ? Number(inputs.capacity) : null}
          problem={problems.goods ?? (refusedGoods ? refusal.message : null)}
          rows={problems.rows}
          onChange={(goods) => onChange({ goods })}
        />
      ) : (
        <details className={styles.more} open={moreOpen || !inputs.useStock} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
          <summary className={styles.summary}>More options</summary>
          <Checkbox label="Limit purchases by stock" checked={inputs.useStock} onChange={(useStock) => onChange({ useStock })} />
        </details>
      )}
      <ErrorText>{refusal && !refusedGoods && refusal.message}</ErrorText>
      <div>
        <Button type="submit" variant="primary" icon="compass" disabled={problems.goods !== undefined}>
          Find routes
        </Button>
      </div>
    </form>
  )
}
