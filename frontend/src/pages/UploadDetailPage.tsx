import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'wouter'
import type { Observation, Reading } from '../api/types'
import { AddedReadings } from '../components/AddedReadings'
import { Badge } from '../components/Badge'
import { Button, ButtonLink } from '../components/Button'
import { CaptureTime } from '../components/CaptureTime'
import { EditBar } from '../components/EditBar'
import { useUnsavedChanges } from '../components/LeaveGuard'
import { OcrDetails } from '../components/OcrDetails'
import { Page } from '../components/Page'
import { ReadingCard } from '../components/ReadingCard'
import { ReadingEditor } from '../components/ReadingEditor'
import { UploadActions } from '../components/UploadActions'
import { UploadMedia } from '../components/UploadMedia'
import { addReading, changeAdded, removeAdded } from '../lib/draft'
import { formatDateTime, formatFrameTime, SCREEN_LABEL } from '../lib/format'
import { frameOf, framesOf } from '../lib/readings'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import { UPLOAD_STATUS } from '../uploads/uploadStatus'
import { isMissing, useUpload } from '../uploads/useUpload'
import { useUploadEditor } from '../uploads/useUploadEditor'
import styles from './UploadDetailPage.module.scss'

/** What the file is, when it was taken, and what is on it. */
function About({ upload }: { upload: Observation }) {
  const status = UPLOAD_STATUS[upload.status]
  return (
    <section className={styles.about} aria-label="About this upload">
      <div className={styles.badges}>
        <Badge tone="neutral" icon={upload.kind === 'video' ? 'film' : 'image'}>
          {upload.kind === 'video' ? 'Screen recording' : 'Screenshot'}
        </Badge>
        <Badge tone={status.tone} icon={status.icon}>
          {status.label}
        </Badge>
        {!upload.current_cycle && <Badge tone="neutral">From an earlier cycle</Badge>}
      </div>
      <p>
        uploaded {formatDateTime(upload.uploaded_at)} · captured {formatDateTime(upload.captured_at)}
      </p>
      {upload.cities.length > 0 && <p className={styles.cities}>{upload.cities.join(', ')}</p>}
      {upload.screens.length > 0 && <p>{upload.screens.map((screen) => SCREEN_LABEL[screen]).join(', ')}</p>}
    </section>
  )
}

const cardId = (readingId: string) => `reading-${readingId}`
const CAPTURE_TIME = 'capture-time'
const scrollTo = (elementId: string) => document.getElementById(elementId)?.scrollIntoView({ block: 'center' })
const scrollToCard = (readingId: string) => scrollTo(cardId(readingId))

/** The readings of a recording by the frame they were taken from, and then those added by hand. */
function groupsOf(readings: Reading[]) {
  const groups = framesOf(readings).map((frame) => ({ key: frame.frameMs, title: `Frame at ${formatFrameTime(frame.frameMs)}`, readings: frame.readings }))
  const added = readings.filter((r) => frameOf(r) === null)
  return added.length > 0 ? [...groups, { key: 'added', title: 'Added by hand', readings: added }] : groups
}

/** Why there are no readings, or not yet. */
function NoReadings({ upload, onCheck }: { upload: Observation; onCheck: () => void }) {
  if (isPending(upload)) {
    return (
      <div className={styles.note}>
        <p>{upload.status === 'queued' ? 'It is waiting to be read.' : 'It is being read now.'} Its readings will be here when it is done.</p>
        <Button onClick={onCheck}>Check again</Button>
      </div>
    )
  }
  if (upload.status === 'failed') {
    return (
      <div className={styles.note}>
        <p>This file could not be read:</p>
        <p className={styles.problem}>{upload.error ?? 'The reason is not known.'}</p>
      </div>
    )
  }
  return <p className={styles.note}>No readings were found in this file.</p>
}

interface UploadDetailProps {
  upload: Observation
  onReload: () => void
  /** Takes the upload as it is after a change. */
  onReplace: (changed: Observation) => void
}

function UploadDetail({ upload, onReload, onReplace }: UploadDetailProps) {
  const mayEdit = useUploads().mayEditAs(upload.id) !== null
  const editor = useUploadEditor(upload, {
    onLoaded: onReplace,
    onOutdated: onReload,
    onProblems: (problems) => {
      // It may be far from the button that saves.
      if (problems.capturedAt) return scrollTo(CAPTURE_TIME)
      const wrong = [...upload.readings, ...draft.added].find(({ id }) => problems.readings[id])
      if (wrong) scrollToCard(wrong.id)
    },
  })
  const { editing, draft, problems, change } = editor
  useUnsavedChanges(editor.count > 0)
  const [params, setParams] = useSearchParams()
  const selected = upload.readings.find((r) => r.id === params.get('reading'))
  const media = useRef<HTMLElement>(null)

  const preselected = useRef(selected?.id)
  useEffect(() => {
    if (preselected.current) scrollToCard(preselected.current)
  }, [])

  // Back leaves the page instead of going through the selected readings.
  const select = useCallback((readingId: string) => setParams({ reading: readingId }, { replace: true }), [setParams])
  const selectCard = useCallback(
    (readingId: string) => {
      select(readingId)
      // Does nothing while it is in view, as it always is from lg.
      media.current?.scrollIntoView({ block: 'nearest' })
    },
    [select],
  )
  const selectBox = (readingId: string) => {
    select(readingId)
    scrollToCard(readingId)
  }

  const chooseFrame = (readingId: string) => {
    selectBox(readingId)
    // Where the list scrolls alone this changes nothing. On a phone it leads back, to choose the next frame.
    media.current?.scrollIntoView({ block: 'nearest' })
  }
  const card = (reading: Reading) => {
    const { id } = reading
    const props = { id: cardId(id), reading, selected: reading === selected }
    if (!editing) return <ReadingCard key={id} {...props} onSelect={() => selectCard(id)} />
    return (
      <ReadingEditor
        key={id}
        {...props}
        changed={draft.changed[id]}
        deleted={draft.deleted.includes(id)}
        problems={problems.readings[id]}
        onSelect={selectCard}
        onFocus={select}
        change={change}
      />
    )
  }
  const cards = (readings: Reading[]) => <ul className={styles.readings}>{readings.map(card)}</ul>

  return (
    <Page title={upload.file_name}>
      <About upload={upload} />
      {mayEdit && !editing && <UploadActions upload={upload} editor={editor} onCheck={onReload} />}
      {editing && (
        <div id={CAPTURE_TIME} inert={editor.saving}>
          <CaptureTime upload={upload} draft={draft} problem={problems.capturedAt} onChange={editor.changeCapturedAt} />
        </div>
      )}
      <div className={styles.columns}>
        <UploadMedia ref={media} upload={upload} selected={selected} onSelect={selectBox} onChooseFrame={chooseFrame} />
        <div className={styles.groups} inert={editor.saving}>
          {(upload.readings.length === 0 || isPending(upload)) && <NoReadings upload={upload} onCheck={onReload} />}
          {upload.readings.length > 0 && upload.kind === 'image' && cards(upload.readings)}
          {upload.kind === 'video' &&
            groupsOf(upload.readings).map(({ key, title, readings }) => (
              <section key={key} className={styles.group} aria-label={title}>
                <h2 className={styles.groupTitle}>{title}</h2>
                {cards(readings)}
              </section>
            ))}
          {editing && (
            <AddedReadings
              added={draft.added}
              problems={problems.readings}
              cardId={cardId}
              onAdd={() => change(null, (d) => addReading(d, upload))}
              onChange={(id, field, value) => change(id, (d) => changeAdded(d, id, field, value))}
              onRemove={(id) => change(id, (d) => removeAdded(d, id))}
            />
          )}
        </div>
      </div>
      {!isPending(upload) && <OcrDetails upload={upload} />}
      {editing && <EditBar count={editor.count} saving={editor.saving} error={editor.error} onDiscard={editor.stop} onSave={editor.save} />}
    </Page>
  )
}

function LoadedUpload({ id }: { id: string }) {
  const { upload, reload, replace } = useUpload(id)
  if (upload.status === 'loading') return <Page title="Upload" subtitle="Loading the upload…" />
  if (upload.status === 'done') return <UploadDetail upload={upload.value} onReload={reload} onReplace={replace} />
  const missing = isMissing(upload.error)
  return (
    <Page
      title={missing ? 'Upload not found' : 'Upload'}
      subtitle={missing ? 'Your alliance has no such upload. It may have been deleted.' : 'This upload could not be loaded.'}
    >
      <div>
        {missing ? (
          <ButtonLink href="/uploads?tab=all" iconAfter="arrowRight" onPage>
            All uploads
          </ButtonLink>
        ) : (
          <Button onClick={reload} onPage>
            Try again
          </Button>
        )}
      </div>
    </Page>
  )
}

export function UploadDetailPage({ params: { id } }: { params: { id: string } }) {
  return <LoadedUpload key={id} id={id} />
}
