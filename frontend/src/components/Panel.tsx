import { useId, type ReactNode } from 'react'
import styles from './Panel.module.scss'

/** A part of a page on a surface of its own, with its heading and a line about it. */
export function Panel({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  const headingId = useId()
  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {title}
      </h2>
      {text && <p className={styles.text}>{text}</p>}
      {children}
    </section>
  )
}
