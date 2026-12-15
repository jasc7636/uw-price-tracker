import { useState } from 'react'
import { Button } from './Button'
import { Icon } from './Icon'
import { Steps } from './Steps'
import styles from './Welcome.module.scss'

const DISMISSED_KEY = 'uw.welcomeDismissed'

/** Explains to a new member where the prices come from. Once dismissed, it never shows again on this device. */
export function Welcome() {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) !== null)
  if (dismissed) return null
  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, 'true')
    setDismissed(true)
  }
  return (
    <aside className={styles.welcome} aria-label="How this works">
      <Icon name="info" className={styles.icon} />
      <div>
        <h2 className={styles.title}>Your alliance's market prices, read from screenshots</h2>
        <p className={styles.text}>
          Every price below was read from a screenshot or screen recording a member uploaded. Open any price to see exactly where
          it came from.
        </p>
      </div>
      <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss" onClick={dismiss} onPage />
      <Steps className={styles.steps} />
    </aside>
  )
}
