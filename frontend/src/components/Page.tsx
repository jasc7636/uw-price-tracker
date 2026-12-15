import type { ReactNode } from 'react'
import styles from './Page.module.scss'

/** The frame of a page: its title, an optional line below it, and its content. `before` goes above the title. */
export function Page({
  title,
  subtitle,
  before,
  children,
}: {
  title: string
  subtitle?: ReactNode
  before?: ReactNode
  children?: ReactNode
}) {
  return (
    <main className={styles.main}>
      {before}
      <header>
        <h1 className={styles.title}>{title}</h1>
        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      </header>
      {children}
    </main>
  )
}
