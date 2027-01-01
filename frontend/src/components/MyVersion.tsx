import { Button } from './Button'
import styles from './MyVersion.module.scss'

/** Below something that someone else changed first: what one had wanted there oneself, and the way back to it. */
export function MyVersion({ wish, onUse }: { wish: string | null; onUse: () => void }) {
  if (!wish) return null
  return (
    <div className={styles.mine}>
      <p>{wish}</p>
      <Button
        size="sm"
        onClick={(e) => {
          // The card's click would select it, which leads to the media on a phone.
          e.stopPropagation()
          onUse()
        }}
      >
        Use mine
      </Button>
    </div>
  )
}
