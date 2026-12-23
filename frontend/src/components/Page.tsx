import type { ReactNode } from 'react'
import styles from './Page.module.scss'

/** The frame of a page: its title, an optional line below it, and its content. `before` goes above the title, `actions` to its right. */
export function Page({
  title,
  subtitle,
  before,
  actions,
  children,
}: {
  title: string
  subtitle?: ReactNode
  before?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <main className={styles.main}>
      {before}
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1 className={styles.title}>{title}</h1>
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </header>
      {children}
    </main>
  )
}
