import { useState } from 'react'
import { useLocation } from 'wouter'
import type { Observation } from '../api/types'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import type { UploadEditor } from '../uploads/useUploadEditor'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { ErrorText } from './ErrorText'
import styles from './UploadActions.module.scss'

interface DeleteUploadProps {
  upload: Observation
  /** It can't be deleted now: there are changes that aren't saved. */
  disabled: boolean
  onFailed: (failed: boolean) => void
}

/** Deletes the upload after a confirm, and leads to the list. It goes next to the title. */
export function DeleteUpload({ upload: { id, file_name }, disabled, onFailed }: DeleteUploadProps) {
  const { deleteUpload } = useUploads()
  const [, navigate] = useLocation()
  const [step, setStep] = useState<'idle' | 'asking' | 'deleting'>('idle')

  const remove = async () => {
    const page = location.pathname
    setStep('deleting')
    onFailed(false)
    try {
      await deleteUpload(id)
      // The user may be elsewhere by now. Otherwise Back must not lead to an upload that is gone.
      if (location.pathname === page) navigate('/uploads', { replace: true })
    } catch {
      onFailed(true)
      setStep('idle')
    }
  }

  return (
    <>
      <Button variant="danger" icon="trash" aria-label="Delete upload" disabled={disabled || step === 'deleting'} onClick={() => setStep('asking')}>
        {/* A phone needs the room for the file name. */}
        <span className={styles.deleteLabel}>Delete upload</span>
      </Button>
      {step === 'asking' && (
        <ConfirmDialog title="Delete this upload?" confirmLabel="Delete" danger onConfirm={() => void remove()} onCancel={() => setStep('idle')}>
          {file_name} and all its readings are deleted for the whole alliance. This can't be undone.
        </ConfirmDialog>
      )}
    </>
  )
}

interface UploadNoticesProps {
  upload: Observation
  editor: UploadEditor
  /** The ID of the hint while it can't be edited, which the disabled buttons point to. */
  hintId: string
  /** Whether deleting it failed. */
  deleteFailed: boolean
  /** Loads the upload again. */
  onCheck: () => void
}

/** For its uploader and admins: why the upload can't be edited now, and what went wrong with editing or deleting it. */
export function UploadNotices({ upload, editor: { busy, notice }, hintId, deleteFailed, onCheck }: UploadNoticesProps) {
  if (!busy && !notice && !deleteFailed) return null
  return (
    <div className={styles.actions}>
      {busy && (
        <div className={styles.row}>
          <p id={hintId} className={styles.hint}>
            Editable once processing is done
          </p>
          {/* The page doesn't know yet that it is being processed. Once it does, it has such a button itself. */}
          {!isPending(upload) && (
            <Button onPage onClick={onCheck}>
              Check again
            </Button>
          )}
        </div>
      )}
      <ErrorText>{notice}</ErrorText>
      <ErrorText>{deleteFailed && 'The upload could not be deleted. Try again.'}</ErrorText>
    </div>
  )
}
