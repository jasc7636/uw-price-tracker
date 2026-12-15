import type { ReactNode } from 'react'
import styles from './Badge.module.scss'
import { Icon, type IconName } from './Icon'

export type BadgeTone = 'conflict' | 'warning' | 'edited' | 'ok' | 'soldout' | 'neutral' | 'accent'

export function Badge({ tone, icon, children }: { tone: BadgeTone; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`${styles.badge} ${styles[tone]}`}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  )
}
