import { useState } from 'react'
import { useLocation } from 'wouter'
import { isOutdated } from '../api/client'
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
  /** It wasn't deleted, because it was changed or finished since the question. `asked`: the upload as it was then. */
  onOutdated: (asked: Observation) => Promise<void>
}

/** Deletes the upload after a confirm, and leads to the list. It goes next to the title. */
export function DeleteUpload({ upload, disabled, onFailed, onOutdated }: DeleteUploadProps) {
  const { deleteUpload } = useUploads()
  const [, navigate] = useLocation()
  const [deleting, setDeleting] = useState(false)
  /** The upload that the question is about. The page may learn meanwhile that it is another one now. */
  const [asked, setAsked] = useState<Observation | null>(null)

  const remove = async (asked: Observation) => {
    const page = location.pathname
    setAsked(null)
    setDeleting(true)
    onFailed(false)
    try {
      await deleteUpload(asked)
      // The user may be elsewhere by now. Otherwise Back must not lead to an upload that is gone.
      if (location.pathname === page) navigate('/uploads', { replace: true })
    } catch (reason) {
      if (isOutdated(reason)) await onOutdated(asked).catch(() => onFailed(true))
      else onFailed(true)
      setDeleting(false)
    }
  }

  return (
    <>
      <Button variant="danger" icon="trash" aria-label="Delete upload" disabled={disabled || deleting} onClick={() => setAsked(upload)}>
        {/* A phone needs the room for the file name. */}
        <span className={styles.deleteLabel}>Delete upload</span>
      </Button>
      {asked && (
        <ConfirmDialog title="Delete this upload?" confirmLabel="Delete" danger onConfirm={() => void remove(asked)} onCancel={() => setAsked(null)}>
          {asked.file_name} and all its readings are deleted for the whole alliance. This can't be undone.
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
