import type { MouseEvent } from 'react'
import styles from './ReadingCard.module.scss'
import { Button } from './Button'

/** Whether a reading can be confirmed, or will be with the next save. */
export type Confirmation = 'possible' | 'made'

interface ConfirmButtonProps {
  confirmation: Confirmation
  /** `confirmed`: whether the reading is to be confirmed now. */
  onChange: (confirmed: boolean, e: MouseEvent) => void
}

/** Confirms that a reading is right as it is, or takes that back. */
export function ConfirmButton({ confirmation, onChange }: ConfirmButtonProps) {
  const made = confirmation === 'made'
  return (
    <Button size="sm" icon={made ? 'reset' : 'check'} onClick={(e) => onChange(!made, e)}>
      {made ? 'Undo' : 'Confirm values'}
    </Button>
  )
}

/** Says that a reading will be confirmed. */
export const ConfirmHint = () => <p className={styles.hint}>Confirmed when you save.</p>
