import * as Tabs from '@radix-ui/react-tabs'
import styles from './TabList.module.scss'

interface Tab {
  value: string
  label: string
  /** A number in a circle after the label, and what a screen reader says in its place. */
  number?: { shown: string; spoken: string } | null
}

/**
 * The row of tabs of a Radix `Tabs.Root`. `label` names it for screen readers.
 * With `narrow`, the tabs are narrower on a phone, so that three and a number fit in one row.
 */
export function TabList({ label, tabs, narrow = false }: { label: string; tabs: Tab[]; narrow?: boolean }) {
  return (
    <Tabs.List className={`${styles.tabs} ${narrow ? styles.narrow : ''}`} aria-label={label}>
      {tabs.map((tab) => (
        <Tabs.Trigger key={tab.value} value={tab.value} className={styles.tab}>
          {tab.label}
          {tab.number && (
            <>
              <span className={styles.number} aria-hidden="true">
                {tab.number.shown}
              </span>{' '}
              <span className={styles.spoken}>({tab.number.spoken})</span>
            </>
          )}
        </Tabs.Trigger>
      ))}
    </Tabs.List>
  )
}
