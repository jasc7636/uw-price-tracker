import { useId, type FormEvent } from 'react'
import type { ApiError } from '../api/client'
import type { City, StockMode } from '../api/types'
import { DEFAULT_LEGS, MAX_LEGS, STOCK_MODES, type AnalyzerInputs, type AnalyzerProblems } from '../lib/analyzerView'
import { CITIES } from '../lib/rules'
import { Button } from './Button'
import { ErrorText } from './ErrorText'
import { ChoiceField, Segmented, StepperField, TextField } from './Field'
import { GoodsOnBoard } from './GoodsOnBoard'
import styles from './RouteForm.module.scss'

/** Each calculation mode's name, and the line that says what it does. */
const MODES: Record<StockMode, { label: string; help: string }> = {
  ignore: { label: 'No stock limit', help: 'Stock is not checked: the cities may not have this much for sale.' },
  current: { label: 'Current stock', help: 'At most the stock last seen, less what this route already bought there.' },
  restock: { label: 'Restocked', help: 'Up to the highest stock seen this cycle, as if you used a restock ticket at every visit.' },
}
const MODE_OPTIONS = STOCK_MODES.map((value) => ({ value, label: MODES[value].label }))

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
  const helpId = useId()
  const next = inputs.tab === 'next'
  // A 422 is always about the goods on board: too heavy, or too many.
  const refusedGoods = next && refusal?.status === 422
  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <div className={styles.fields}>
        {next && (
          <div className={styles.grow}>
            <ChoiceField
              label="Start city"
              value={inputs.from}
              onChange={(from) => onChange({ from: from as City | '' })}
              options={CITIES}
              error={problems.from}
            />
          </div>
        )}
        <div className={styles.grow}>
          <TextField
            label="Capacity"
            digits
            value={inputs.capacity}
            onChange={(capacity) => onChange({ capacity })}
            error={problems.capacity}
            placeholder="Cargo weight your ship carries"
          />
        </div>
        <div className={styles.choice}>
          <StepperField
            label="Sailings, at most"
            value={inputs.legs}
            onChange={(legs) => onChange({ legs })}
            min={1}
            max={MAX_LEGS}
            empty={DEFAULT_LEGS[inputs.tab]}
            fewerLabel="Fewer sailings"
            moreLabel="More sailings"
          />
        </div>
        <div className={styles.choice}>
          <span className={styles.label}>Calculation mode</span>
          <Segmented
            label="Calculation mode"
            value={inputs.stock}
            onChange={(stock) => onChange({ stock })}
            options={MODE_OPTIONS}
            describedBy={helpId}
          />
          <p id={helpId} className={`${styles.help} ${inputs.stock === 'ignore' ? styles.warning : ''}`}>
            {MODES[inputs.stock].help}
          </p>
        </div>
      </div>
      {next && (
        <GoodsOnBoard
          goods={inputs.goods}
          capacity={inputs.capacity ? Number(inputs.capacity) : null}
          problem={problems.goods ?? (refusedGoods ? refusal.message : null)}
          rows={problems.rows}
          onChange={(goods) => onChange({ goods })}
        />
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
