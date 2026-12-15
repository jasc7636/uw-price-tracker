import { useId, useState } from 'react'
import { Link } from 'wouter'
import { useApi } from '../api/context'
import type { ObservationSummary } from '../api/types'
import { formatDateTime } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import { Badge, type BadgeTone } from './Badge'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { Icon, type IconName } from './Icon'
import styles from './UploadRow.module.scss'

const STATUS: Record<ObservationSummary['status'], { label: string; tone: BadgeTone; icon: IconName }> = {
  queued: { label: 'Waiting', tone: 'neutral', icon: 'clock' },
  processing: { label: 'Processing', tone: 'accent', icon: 'spinner' },
  done: { label: 'Done', tone: 'ok', icon: 'check' },
  failed: { label: 'Failed', tone: 'conflict', icon: 'alert' },
}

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

/** What was read: the cities, and how many readings count and how many don't. */
function Readings({ upload: { cities, summary, current_cycle } }: { upload: ObservationSummary }) {
  const count = (n: number, label: string) => (n > 0 ? [`${n} ${label}`] : [])
  const counts = [
    `${summary.readings} ${summary.readings === 1 ? 'reading' : 'readings'}`,
    ...count(summary.current, 'current'),
    ...count(summary.conflict, 'disputed'),
    ...count(summary.rejected, 'rejected'),
    ...count(summary.warnings, summary.warnings === 1 ? 'with a warning' : 'with warnings'),
    ...(current_cycle ? [] : ['from an earlier cycle']),
  ]
  return (
    <p className={styles.readings}>
      {cities.length > 0 && <span className={styles.cities}>{cities.join(', ')}: </span>}
      {counts.join(' · ')}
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

/** Cancels an upload that isn't finished, after a confirm. */
function Cancel({ upload, onFailed }: { upload: ObservationSummary; onFailed: (failed: boolean) => void }) {
  const { deleteUpload } = useUploads()
  const [step, setStep] = useState<'idle' | 'asking' | 'cancelling'>('idle')

  const cancel = async () => {
    setStep('cancelling')
    onFailed(false)
    try {
      await deleteUpload(upload.id)
    } catch {
      onFailed(true)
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

/** One upload of a list. */
export function UploadRow({ upload }: { upload: ObservationSummary }) {
  const { mayEdit } = useUploads()
  const [cancelFailed, setCancelFailed] = useState(false)
  const id = useId()
  const status = STATUS[upload.status]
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
        {pending && cancelFailed && (
          <p className={styles.problem} role="alert">
            The upload could not be cancelled. Try again.
          </p>
        )}
      </div>
      <div className={`${styles.status} ${upload.status === 'processing' ? styles.processing : ''}`}>
        <Badge tone={status.tone} icon={status.icon}>
          {status.label}
        </Badge>
        {pending && mayEdit(upload.id) && <Cancel upload={upload} onFailed={setCancelFailed} />}
      </div>
    </li>
  )
}
