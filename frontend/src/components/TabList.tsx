import * as Tabs from '@radix-ui/react-tabs'
import styles from './TabList.module.scss'

/** The row of tabs of a Radix `Tabs.Root`. `label` names it for screen readers. */
export function TabList({ label, tabs }: { label: string; tabs: { value: string; label: string }[] }) {
  return (
    <Tabs.List className={styles.tabs} aria-label={label}>
      {tabs.map((tab) => (
        <Tabs.Trigger key={tab.value} value={tab.value} className={styles.tab}>
          {tab.label}
        </Tabs.Trigger>
      ))}
    </Tabs.List>
  )
}
