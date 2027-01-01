import { memo, useId, type MouseEvent } from 'react'
import type { Reading } from '../api/types'
import { wishFor, type Mine } from '../lib/merge'
import { readingTitle } from '../lib/readings'
import { Button } from './Button'
import { ConfirmButton, ConfirmHint, type Confirmation } from './ConfirmReading'
import { FrameTimes, type OpenFrame } from './FrameTimes'
import { MyVersion } from './MyVersion'
import styles from './ReadingCard.module.scss'
import { ReadingFacts } from './ReadingFacts'
import { ReadingBadges, ReadingWarnings } from './ReadingState'

/** What the buttons of a card that may be changed need. */
export interface CardActions {
  /** It can't be changed now. */
  disabled: boolean
  /** The ID of the element that says why, while it is disabled. */
  hintId: string
  onEdit: (readingId: string) => void
  onDelete: (readingId: string) => void
  /** Confirms the reading, or takes that back. */
  onConfirm: (readingId: string, confirmed: boolean) => void
}

interface ReadingCardProps {
  reading: Reading
  /** The ID of the card's element, to scroll to it. */
  id: string
  selected: boolean
  onSelect: (readingId: string) => void
  /** One of its times was clicked. */
  onOpenFrame: OpenFrame
  /** For those who may change it: Edit and Delete in its top right corner. */
  actions?: CardActions
  /** With it, `actions` have a button to confirm the reading. */
  confirmation?: Confirmation
  /** Someone else changed it since the page was loaded. */
  meanwhile?: boolean
  /** What one had wanted for it oneself. */
  mine?: Mine
  onUseMine: (readingId: string) => void
}

/**
 * One reading of an upload: its values with what the OCR read, its status, its
 * warnings, and the times of its frames. A click selects it. A recording may
 * have hundreds of these, so one renders only when its own props change.
 */
export const ReadingCard = memo(function ReadingCard({
  reading,
  id,
  selected,
  onSelect,
  onOpenFrame,
  actions,
  confirmation,
  meanwhile,
  mine,
  onUseMine,
}: ReadingCardProps) {
  const titleId = useId()
  // The card's click would select it, which leads to the media on a phone.
  const own = (action: (readingId: string) => void) => (e: MouseEvent) => {
    e.stopPropagation()
    action(reading.id)
  }
  const described = actions?.disabled ? actions.hintId : undefined
  return (
    <li id={id} className={`${styles.card} ${selected ? styles.selected : ''}`} aria-labelledby={titleId} onClick={() => onSelect(reading.id)}>
      <div className={styles.head}>
        {/* For the keyboard. Its click goes up to the card. */}
        <button id={titleId} type="button" className={styles.title} aria-current={selected}>
          {readingTitle(reading)}
        </button>
        {actions && (
          <div className={`${styles.actions} ${confirmation ? styles.withConfirm : ''}`}>
            {confirmation && (
              <ConfirmButton confirmation={confirmation} onChange={(confirmed, e) => own((id) => actions.onConfirm(id, confirmed))(e)} />
            )}
            <Button
              variant="ghost"
              size="sm"
              icon="pencil"
              aria-label="Edit reading"
              data-card-action="edit"
              disabled={actions.disabled}
              aria-describedby={described}
              onClick={own(actions.onEdit)}
            />
            <Button
              variant="ghost"
              size="sm"
              icon="trash"
              aria-label="Delete reading"
              data-card-action="delete"
              disabled={actions.disabled}
              aria-describedby={described}
              onClick={own(actions.onDelete)}
            />
          </div>
        )}
      </div>
      <FrameTimes reading={reading} onOpen={onOpenFrame} />
      <ReadingBadges reading={reading} meanwhile={meanwhile} />
      {mine && <MyVersion wish={wishFor(reading, mine)} onUse={() => onUseMine(reading.id)} />}
      {confirmation === 'made' && <ConfirmHint />}
      <ReadingFacts reading={reading} />
      <ReadingWarnings reading={reading} />
    </li>
  )
})
