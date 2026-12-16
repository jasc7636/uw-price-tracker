import type { Reading } from '../api/types'
import type { ReadingInput, ReadingProblems } from '../lib/draft'
import { READING_FIELDS, type ReadingField } from '../lib/readings'
import { CITIES, ITEMS } from '../lib/rules'
import { Button } from './Button'
import { ConfidenceMeter } from './ConfidenceMeter'
import { ChoiceField, TextField } from './Field'
import { ReadAs, showValue } from './ReadingFacts'
import styles from './ReadingInputs.module.scss'

const NAMES: Partial<Record<ReadingField, string[]>> = { city: CITIES, item: ITEMS }

/** What the OCR read for a field, and how sure it was. */
function Origin({ reading, field }: { reading: Reading; field: ReadingField }) {
  return (
    <span className={styles.read}>
      <ReadAs reading={reading} field={field} /> <ConfidenceMeter value={reading[field]?.confidence ?? null} />
    </span>
  )
}

interface ReadingInputsProps {
  input: ReadingInput
  /** The saved reading, whose changed fields are highlighted. A reading that is being added has none. */
  saved?: Reading
  changed?: Partial<ReadingInput>
  problems?: ReadingProblems
  /** The field to start in. */
  autoFocus?: ReadingField
  onChange: (field: ReadingField, value: string) => void
}

/** The fields of a reading as inputs, each with what the OCR read. */
export function ReadingInputs({ input, saved, changed = {}, problems = {}, autoFocus, onChange }: ReadingInputsProps) {
  return (
    <div className={styles.inputs}>
      {READING_FIELDS.map(({ key, label }) => {
        const props = {
          label,
          value: input[key],
          onChange: (value: string) => onChange(key, value),
          was: saved && changed[key] !== undefined ? showValue(key, saved[key]?.value) : null,
          error: problems[key],
          note: saved && <Origin reading={saved} field={key} />,
          autoFocus: key === autoFocus,
        }
        const names = NAMES[key]
        return names ? (
          <ChoiceField key={key} {...props} options={names} />
        ) : (
          <TextField key={key} {...props} digits placeholder={key === 'stock' ? 'Unknown' : undefined} />
        )
      })}
      <div className={styles.stock} role="group" aria-label="Stock without a number">
        <Button size="sm" aria-pressed={input.stock === '0'} onClick={() => onChange('stock', '0')}>
          Sold out
        </Button>
        <Button size="sm" aria-pressed={input.stock === ''} onClick={() => onChange('stock', '')}>
          Unknown
        </Button>
      </div>
    </div>
  )
}
