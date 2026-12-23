import { useId } from 'react'
import type { AddedReading, DraftProblems } from '../lib/draft'
import type { ReadingField } from '../lib/readings'
import styles from './AddedReadings.module.scss'
import { Button } from './Button'
import { ErrorText } from './ErrorText'
import cardStyles from './ReadingCard.module.scss'
import { ReadingInputs } from './ReadingInputs'

interface AddedReadingsProps {
  added: AddedReading[]
  problems: DraftProblems['readings']
  /** The ID of a card's element, to scroll to it. */
  cardId: (readingId: string) => string
  onAdd: () => void
  /** Whether nothing can be added now, and the ID of the element that says why. */
  disabled?: boolean
  hintId?: string
  onChange: (id: string, field: ReadingField, value: string) => void
  onRemove: (id: string) => void
}

function Added({
  added: { id, input },
  title,
  cardId,
  problems,
  onChange,
  onRemove,
}: Pick<AddedReadingsProps, 'cardId' | 'problems' | 'onChange' | 'onRemove'> & { added: AddedReading; title: string }) {
  const titleId = useId()
  return (
    <li id={cardId(id)} className={`${cardStyles.card} ${cardStyles.editing}`} aria-labelledby={titleId}>
      <div className={cardStyles.head}>
        <h3 id={titleId} className={cardStyles.title}>
          {title}
        </h3>
        <div className={cardStyles.actions}>
          <Button size="sm" onClick={() => onRemove(id)}>
            Remove
          </Button>
        </div>
      </div>
      <ErrorText>{problems[id]?.reading}</ErrorText>
      <ReadingInputs
        input={input}
        problems={problems[id]}
        // The city is often filled in already. Once there is a good too, this no longer matters.
        autoFocus={input.city === '' ? 'city' : 'item'}
        onChange={(field, value) => onChange(id, field, value)}
      />
    </li>
  )
}

/** The readings the OCR missed that will be added, and the button for another one. */
export function AddedReadings({ added, onAdd, disabled, hintId, ...rest }: AddedReadingsProps) {
  return (
    <section className={styles.section} aria-label="New readings">
      {added.length > 0 && (
        <ul className={styles.list}>
          {added.map((reading, i) => (
            <Added key={reading.id} added={reading} title={`New reading ${i + 1}`} {...rest} />
          ))}
        </ul>
      )}
      <div>
        <Button icon="plus" onPage disabled={disabled} aria-describedby={disabled ? hintId : undefined} onClick={onAdd}>
          Add a missing reading
        </Button>
      </div>
    </section>
  )
}
