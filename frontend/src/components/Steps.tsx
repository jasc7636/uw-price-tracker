import styles from './Steps.module.scss'

const STEPS = ['Screenshot a market in the game', 'Upload it here', 'Prices appear for everyone within a minute']

/** How prices get into the app, in three steps. */
export function Steps({ className }: { className?: string }) {
  return (
    <ol className={[styles.steps, className].filter(Boolean).join(' ')}>
      {STEPS.map((step, i) => (
        <li key={step} className={styles.step}>
          <span className={styles.number}>{i + 1}</span> {step}
        </li>
      ))}
    </ol>
  )
}
