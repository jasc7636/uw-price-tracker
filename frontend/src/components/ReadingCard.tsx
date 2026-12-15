import { useId } from 'react'
import type { Reading } from '../api/types'
import { readingTitle } from '../lib/readings'
import styles from './ReadingCard.module.scss'
import { ReadingFacts } from './ReadingFacts'
import { ReadingBadges, ReadingWarnings } from './ReadingState'

interface ReadingCardProps {
  reading: Reading
  /** The ID of the card's element, to scroll to it. */
  id: string
  selected: boolean
  onSelect: () => void
}

/** One reading of an upload: its values with what the OCR read, its status and its warnings. A click selects it. */
export function ReadingCard({ reading, id, selected, onSelect }: ReadingCardProps) {
  const titleId = useId()
  return (
    <li id={id} className={`${styles.card} ${selected ? styles.selected : ''}`} aria-labelledby={titleId} onClick={onSelect}>
      {/* For the keyboard. Its click goes up to the card. */}
      <button id={titleId} type="button" className={styles.title} aria-current={selected}>
        {readingTitle(reading)}
      </button>
      <ReadingBadges reading={reading} />
      <ReadingFacts reading={reading} />
      <ReadingWarnings reading={reading} />
    </li>
  )
}
