import type { ReactNode } from 'react'
import { Icon } from './Icon'
import styles from './Warning.module.scss'

/** Something the user should know before they rely on what it is next to. */
export function Warning({ children }: { children: ReactNode }) {
  return (
    <div className={styles.warning}>
      <Icon name="alert" /> {children}
    </div>
  )
}
