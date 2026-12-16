import { Button } from './Button'
import styles from './EditBar.module.scss'
import { ErrorText } from './ErrorText'

interface EditBarProps {
  /** How many changes there are. */
  count: number
  saving: boolean
  /** Why the changes could not be saved. */
  error: string | null
  onDiscard: () => void
  onSave: () => void
}

/** Stays at the bottom of the screen while an upload is edited: how many changes there are, and the way to save them all. */
export function EditBar({ count, saving, error, onDiscard, onSave }: EditBarProps) {
  return (
    <section className={styles.bar} aria-label="Changes">
      <ErrorText>{error}</ErrorText>
      <div className={styles.row}>
        <p className={styles.count}>{count === 0 ? 'No changes yet' : count === 1 ? '1 change' : `${count} changes`}</p>
        <Button onClick={onDiscard} disabled={saving}>
          {count === 0 ? 'Stop editing' : 'Discard'}
        </Button>
        <Button variant="primary" onClick={onSave} disabled={saving || count === 0}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </section>
  )
}
