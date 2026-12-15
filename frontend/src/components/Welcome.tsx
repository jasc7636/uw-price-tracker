import { Button } from './Button'
import { Icon } from './Icon'
import styles from './Welcome.module.scss'

export function Welcome({ onDismiss }: { onDismiss: () => void }) {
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
      <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss" onClick={onDismiss} onPage />
      <ol className={styles.steps}>
        <li className={styles.step}>
          <span className={styles.number}>1</span> Screenshot a market in the game
        </li>
        <li className={styles.step}>
          <span className={styles.number}>2</span> Upload it here
        </li>
        <li className={styles.step}>
          <span className={styles.number}>3</span> Prices appear for everyone within a minute
        </li>
      </ol>
    </aside>
  )
}
