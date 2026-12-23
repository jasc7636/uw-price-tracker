import { Fragment, useId, useState } from 'react'
import { Link } from 'wouter'
import { useApi } from '../api/context'
import type { ObservationSummary } from '../api/types'
import { formatDateTime } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import { UPLOAD_STATUS } from '../uploads/uploadStatus'
import { Badge } from './Badge'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { Icon } from './Icon'
import styles from './UploadRow.module.scss'

/** A small picture of the upload: the screenshot, or the start of the recording. */
function Thumbnail({ upload: { media_url, kind } }: { upload: ObservationSummary }) {
  const api = useApi()
  const [broken, setBroken] = useState(false)
  if (!media_url || broken) return <Icon name={kind === 'video' ? 'film' : 'image'} />
  const src = api.mediaUrl(media_url)
  if (kind === 'image') return <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
  // Safari shows a frame only when it is asked for one.
  return <video src={`${src}#t=0.1`} preload="metadata" muted playsInline aria-hidden tabIndex={-1} onError={() => setBroken(true)} />
}

/** What was read: the cities, and how many readings count and how many don't. What needs a look is bold. */
function Readings({ upload: { cities, summary, current_cycle } }: { upload: ObservationSummary }) {
  const count = (n: number, label: string, marked = false) => (n > 0 ? [{ text: `${n} ${label}`, marked }] : [])
  const counts = [
    { text: `${summary.readings} ${summary.readings === 1 ? 'reading' : 'readings'}`, marked: false },
    ...count(summary.current, 'current'),
    ...count(summary.conflict, 'disputed', true),
    ...count(summary.rejected, 'rejected'),
    ...count(summary.warnings, summary.warnings === 1 ? 'with a warning' : 'with warnings'),
    ...(current_cycle ? [] : [{ text: 'from an earlier cycle', marked: true }]),
  ]
  return (
    <p className={styles.readings}>
      {cities.length > 0 && <span className={styles.cities}>{cities.join(', ')}: </span>}
      {counts.map(({ text, marked }, i) => (
        <Fragment key={text}>
          {i > 0 && ' · '}
          {marked ? <strong className={styles.marked}>{text}</strong> : text}
        </Fragment>
      ))}
    </p>
  )
}

/** Why an upload failed. Lists don't have the reason, so it is loaded. */
function FailureReason({ uploadId }: { uploadId: string }) {
  const api = useApi()
  const state = useAsync(() => api.getObservation(uploadId), [api, uploadId])
  if (state.status === 'loading') return null
  const reason = state.status === 'done' ? (state.value.error ?? 'The reason is not known.') : 'The reason could not be loaded.'
  return <p className={styles.problem}>{reason}</p>
}

/** Told what became of an upload: its new state, or null when it was deleted. */
export type OnUploadChange = (uploadId: string, now: ObservationSummary | null) => void

/** How cancelling went wrong: it failed, or the upload was finished by then. */
type CancelProblem = 'failed' | 'too-late' | null

/** Cancels an upload that isn't finished, after a confirm. */
function Cancel({
  upload,
  onChange,
  onProblem,
}: {
  upload: ObservationSummary
  onChange?: OnUploadChange
  onProblem: (problem: CancelProblem) => void
}) {
  const { cancelUpload } = useUploads()
  const [step, setStep] = useState<'idle' | 'asking' | 'cancelling'>('idle')

  const cancel = async () => {
    setStep('cancelling')
    onProblem(null)
    try {
      const finished = await cancelUpload(upload.id)
      if (finished) {
        onProblem('too-late')
        setStep('idle')
      }
      onChange?.(upload.id, finished)
    } catch {
      onProblem('failed')
      setStep('idle')
    }
  }

  return (
    <>
      <Button size="sm" aria-label={`Cancel ${upload.file_name}`} disabled={step === 'cancelling'} onClick={() => setStep('asking')}>
        Cancel
      </Button>
      {step === 'asking' && (
        <ConfirmDialog
          title="Cancel this upload?"
          confirmLabel="Cancel the upload"
          cancelLabel="Keep it"
          onConfirm={() => void cancel()}
          onCancel={() => setStep('idle')}
        >
          {upload.file_name} won't be read, and is deleted from the server.
        </ConfirmDialog>
      )}
    </>
  )
}

/** One upload of a list. `onChange` is for a list that doesn't learn by itself what became of it. */
export function UploadRow({ upload, onChange }: { upload: ObservationSummary; onChange?: OnUploadChange }) {
  const editor = useUploads().mayEditAs(upload.id)
  const [cancelProblem, setCancelProblem] = useState<CancelProblem>(null)
  const id = useId()
  const status = UPLOAD_STATUS[upload.status]
  const pending = isPending(upload)
  return (
    <li className={styles.row} aria-labelledby={id}>
      <span className={styles.thumb}>
        <Thumbnail upload={upload} />
      </span>
      <div className={styles.about}>
        <Link id={id} className={styles.name} href={`/uploads/${upload.id}`}>
          {upload.file_name}
        </Link>
        <p className={styles.detail}>
          uploaded {formatDateTime(upload.uploaded_at)} · captured {formatDateTime(upload.captured_at)}
        </p>
        {upload.status === 'done' && <Readings upload={upload} />}
        {upload.status === 'failed' && <FailureReason uploadId={upload.id} />}
        {pending && cancelProblem === 'failed' && (
          <p className={styles.problem} role="alert">
            The upload could not be cancelled. Try again.
          </p>
        )}
        {cancelProblem === 'too-late' && (
          <p className={styles.problem} role="alert">
            It was finished before it could be cancelled.
          </p>
        )}
      </div>
      <div className={`${styles.status} ${upload.status === 'processing' ? styles.processing : ''}`}>
        <Badge tone={status.tone} icon={status.icon}>
          {status.label}
        </Badge>
        {editor && (
          <Badge tone="neutral" icon="pencil">
            {editor === 'uploader' ? 'Yours' : 'Editable'}
          </Badge>
        )}
        {pending && editor && <Cancel upload={upload} onChange={onChange} onProblem={setCancelProblem} />}
      </div>
    </li>
  )
}
