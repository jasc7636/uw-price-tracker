import type { ReactNode } from 'react'
import { Button } from './Button'
import styles from './Toast.module.scss'

interface ToastProps {
  label: string
  text: string
  /** Next to the button that dismisses it. */
  action?: ReactNode
  onDismiss: () => void
}

/** A message over the page, below the header, until it is dismissed. A screen reader says it, but the focus stays where it is. */
export function Toast({ label, text, action, onDismiss }: ToastProps) {
  return (
    <section className={styles.toast} aria-label={label}>
      <div className={styles.message}>
        <p role="alert">{text}</p>
        {action}
      </div>
      <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss" onClick={onDismiss} />
    </section>
  )
}
