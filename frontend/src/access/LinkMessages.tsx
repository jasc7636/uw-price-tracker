import { Button } from '../components/Button'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icon'
import { useAccess } from './AccessProvider'
import styles from './LinkMessages.module.scss'

/** What the user has to know or decide about a link they opened. Shown above every page. */
export function LinkMessages() {
  const { link, openLink, resolveDowngrade, dismiss } = useAccess()

  if (link.step === 'downgrade') {
    return (
      <ConfirmDialog
        title="Give up admin rights on this device?"
        confirmLabel="Use the member link"
        cancelLabel="Stay admin"
        onConfirm={() => resolveDowngrade(true)}
        onCancel={() => resolveDowngrade(false)}
      >
        You opened a member link of {link.opened.name}, but this device has its admin link.
        {link.stored.invalid
          ? ' That admin link no longer works.'
          : ' If you use the member link instead, you need the admin link again to get your admin rights back.'}
      </ConfirmDialog>
    )
  }

  if (link.step !== 'failed') return null
  return (
    <div className={styles.notice} role="alert">
      <Icon name="alert" className={styles.icon} />
      <p className={styles.text}>
        {link.reason === 'rejected'
          ? "This link doesn't work. Ask your admin for the new link."
          : 'The link could not be checked. Make sure you are online, then try again.'}
      </p>
      {link.reason === 'unreachable' && (
        <Button size="sm" onClick={() => openLink(link.token)}>
          Try again
        </Button>
      )}
      <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss this message" onClick={dismiss} />
    </div>
  )
}
