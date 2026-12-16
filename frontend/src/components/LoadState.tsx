import type { AsyncState } from '../lib/useAsync'
import { Button } from './Button'
import styles from './LoadState.module.scss'

/** In place of a page's data: that it is being loaded, or that it could not be. Nothing once it is there. */
export function LoadState({
  status,
  loading,
  failed,
  onTryAgain,
}: {
  status: AsyncState<unknown>['status']
  loading: string
  failed: string
  onTryAgain: () => void
}) {
  if (status === 'done') return null
  if (status === 'loading') return <p className={styles.state}>{loading}</p>
  return (
    <div className={styles.state}>
      <p>{failed}</p>
      <Button onClick={onTryAgain} onPage>
        Try again
      </Button>
    </div>
  )
}
