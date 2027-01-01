import { memo, useId } from 'react'
import type { Reading } from '../api/types'
import { changeReading, inputOf, type ReadingInput, type ReadingProblems } from '../lib/draft'
import { wishFor, type Mine } from '../lib/merge'
import { readingTitle, readingValues } from '../lib/readings'
import type { UploadEditor } from '../uploads/useUploadEditor'
import { Button } from './Button'
import { ConfirmButton, ConfirmHint, type Confirmation } from './ConfirmReading'
import { ErrorText } from './ErrorText'
import { FrameTimes, type OpenFrame } from './FrameTimes'
import { MyVersion } from './MyVersion'
import cardStyles from './ReadingCard.module.scss'
import { ReadingInputs } from './ReadingInputs'
import { ReadingBadges, ReadingWarnings } from './ReadingState'

interface ReadingEditorProps {
  reading: Reading
  /** The ID of the card's element, to scroll to it. */
  id: string
  selected: boolean
  /** The inputs that differ from the reading. */
  changed: Partial<ReadingInput> | undefined
  /** It will be deleted with the next save. */
  deleted: boolean
  /** With it, there is a button to confirm the reading. */
  confirmation?: Confirmation
  /** Someone else changed it since the page was loaded. */
  meanwhile?: boolean
  /** What one had wanted for it oneself. */
  mine?: Mine
  onUseMine: (readingId: string) => void
  problems: ReadingProblems | undefined
  /** Its name was clicked. */
  onSelect: (readingId: string) => void
  /** The user is in one of its inputs, and it isn't selected. */
  onFocus: (readingId: string) => void
  /** One of its times was clicked. */
  onOpenFrame: OpenFrame
  onDelete: (readingId: string) => void
  onRestore: (readingId: string) => void
  /** Confirms the reading, or takes that back. */
  onConfirm: (readingId: string, confirmed: boolean) => void
  change: UploadEditor['change']
}

/**
 * The card of a reading whose inputs are open, or that will be deleted. Only its
 * name and the times of its frames select it by a click: the rest is for the
 * inputs. A recording may have hundreds of these, so one renders only when its
 * own props change.
 */
export const ReadingEditor = memo(function ReadingEditor({
  reading,
  id,
  selected,
  changed,
  deleted,
  confirmation,
  meanwhile,
  mine,
  onUseMine,
  problems,
  onSelect,
  onFocus,
  onOpenFrame,
  onDelete,
  onRestore,
  onConfirm,
  change,
}: ReadingEditorProps) {
  const titleId = useId()
  const title = readingTitle(reading)
  const look = [cardStyles.card, cardStyles.editing, deleted && cardStyles.deleted, selected && cardStyles.selected].filter(Boolean).join(' ')
  return (
    <li id={id} className={look} aria-labelledby={titleId} onFocus={() => !selected && onFocus(reading.id)}>
      <div className={cardStyles.head}>
        <button id={titleId} type="button" className={cardStyles.title} aria-current={selected} onClick={() => onSelect(reading.id)}>
          {deleted ? <del>{title}</del> : title}
        </button>
        <div className={`${cardStyles.actions} ${confirmation && !deleted ? cardStyles.withConfirm : ''}`}>
          {deleted ? (
            <Button size="sm" icon="reset" data-card-action="restore" onClick={() => onRestore(reading.id)}>
              Restore
            </Button>
          ) : (
            <>
              {confirmation && <ConfirmButton confirmation={confirmation} onChange={(confirmed) => onConfirm(reading.id, confirmed)} />}
              <Button variant="ghost" size="sm" icon="trash" aria-label="Delete reading" data-card-action="delete" onClick={() => onDelete(reading.id)} />
            </>
          )}
        </div>
      </div>
      <ErrorText>{problems?.reading}</ErrorText>
      <FrameTimes reading={reading} onOpen={onOpenFrame} />
      {deleted ? (
        <p className={cardStyles.hint}>
          <del>{readingValues(reading)}</del> Deleted when you save.
        </p>
      ) : (
        <>
          <ReadingBadges reading={reading} meanwhile={meanwhile} />
          {mine && <MyVersion wish={wishFor(reading, mine)} onUse={() => onUseMine(reading.id)} />}
          {confirmation === 'made' && <ConfirmHint />}
          <ReadingInputs
            input={{ ...inputOf(reading), ...changed }}
            saved={reading}
            changed={changed}
            problems={problems}
            onChange={(field, value) => change(reading.id, (d) => changeReading(d, reading, field, value))}
          />
          <ReadingWarnings reading={reading} />
        </>
      )}
    </li>
  )
})
