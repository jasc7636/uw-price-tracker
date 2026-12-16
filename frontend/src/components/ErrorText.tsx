import type { ReactNode } from 'react'
import styles from './ErrorText.module.scss'

/** Says what went wrong, also to a screen reader as soon as it appears. Nothing without a text. */
export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <p className={styles.error} role="alert">
      {children}
    </p>
  )
}
