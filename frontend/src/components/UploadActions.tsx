import { useId, useState } from 'react'
import { useLocation } from 'wouter'
import type { Observation } from '../api/types'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import type { UploadEditor } from '../uploads/useUploadEditor'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { ErrorText } from './ErrorText'
import styles from './UploadActions.module.scss'

/** Deletes the upload after a confirm, and leads to the list. */
function DeleteUpload({ upload: { id, file_name }, onFailed }: { upload: Observation; onFailed: (failed: boolean) => void }) {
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
      <Button variant="danger" disabled={step === 'deleting'} onClick={() => setStep('asking')}>
        Delete upload
      </Button>
      {step === 'asking' && (
        <ConfirmDialog title="Delete this upload?" confirmLabel="Delete" danger onConfirm={() => void remove()} onCancel={() => setStep('idle')}>
          {file_name} and all its readings are deleted for the whole alliance. This can't be undone.
        </ConfirmDialog>
      )}
    </>
  )
}

interface UploadActionsProps {
  upload: Observation
  editor: UploadEditor
  /** Loads the upload again. */
  onCheck: () => void
}

/** What its uploader and admins can do with an upload. */
export function UploadActions({ upload, editor: { busy, notice, start }, onCheck }: UploadActionsProps) {
  const hintId = useId()
  const [failed, setFailed] = useState(false)
  return (
    <div className={styles.actions}>
      <div className={styles.row}>
        <Button icon="pencil" onPage disabled={busy} aria-describedby={busy ? hintId : undefined} onClick={start}>
          Edit
        </Button>
        {busy && (
          <p id={hintId} className={styles.hint}>
            Editable once processing is done
          </p>
        )}
        {/* The page doesn't know yet that it is being processed. Once it does, it has such a button itself. */}
        {busy && !isPending(upload) && (
          <Button onPage onClick={onCheck}>
            Check again
          </Button>
        )}
        <DeleteUpload upload={upload} onFailed={setFailed} />
      </div>
      <ErrorText>{notice}</ErrorText>
      <ErrorText>{failed && 'The upload could not be deleted. Try again.'}</ErrorText>
    </div>
  )
}
