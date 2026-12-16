import * as Dialog from '@radix-ui/react-dialog'
import type { ReactNode } from 'react'
import { Button } from './Button'
import styles from './ConfirmDialog.module.scss'

/** A question the user must answer before something is changed. Closing it any other way is a "no". */
export function ConfirmDialog({
  title,
  children,
  field,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: {
  title: string
  children: ReactNode
  /** An input below the text that the answer depends on. */
  field?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  /** Confirming it loses something. */
  danger?: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scrim} />
        <Dialog.Content className={styles.dialog} role="alertdialog" onInteractOutside={(e) => e.preventDefault()}>
          <Dialog.Title className={styles.title}>{title}</Dialog.Title>
          <Dialog.Description className={styles.text}>{children}</Dialog.Description>
          {field}
          <div className={styles.actions}>
            <Button onClick={onCancel}>{cancelLabel}</Button>
            <Button variant={danger ? 'danger' : 'primary'} disabled={confirmDisabled} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
