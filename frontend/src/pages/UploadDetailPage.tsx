import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'wouter'
import type { Observation, Reading } from '../api/types'
import { AddedReadings } from '../components/AddedReadings'
import { Badge } from '../components/Badge'
import { Button, ButtonLink } from '../components/Button'
import { CaptureTime } from '../components/CaptureTime'
import type { Confirmation } from '../components/ConfirmReading'
import { EditBar } from '../components/EditBar'
import { LanguageBadge } from '../components/LanguageBadge'
import { useUnsavedChanges } from '../components/LeaveGuard'
import { MyVersion } from '../components/MyVersion'
import { OcrDetails } from '../components/OcrDetails'
import { Page } from '../components/Page'
import { ReadingCard, type CardActions } from '../components/ReadingCard'
import { ReadingEditor } from '../components/ReadingEditor'
import { ChangedMeanwhile } from '../components/ReadingState'
import { Toast } from '../components/Toast'
import { DeleteUpload, UploadNotices } from '../components/UploadActions'
import { UploadMedia } from '../components/UploadMedia'
import { addReading, changeAdded, confirmReading, deleteReading, removeAdded, restoreReading, unconfirmReading } from '../lib/draft'
import { formatDateTime, SCREEN_LABEL } from '../lib/format'
import { canBeConfirmed, isAddedByHand } from '../lib/readings'
import { useShownFrame } from '../lib/useShownFrame'
import { isPending } from '../uploads/myUploads'
import { useUploads } from '../uploads/UploadsProvider'
import { hasNoKnownScreen, UPLOAD_STATUS } from '../uploads/uploadStatus'
import { isMissing, useUpload } from '../uploads/useUpload'
import { useUploadEditor } from '../uploads/useUploadEditor'
import styles from './UploadDetailPage.module.scss'

interface EditTime {
  disabled: boolean
  /** The ID of the element that says why, while it is disabled. */
  hintId: string
  onEdit: () => void
}

/** What the file is, when it was taken, and what is on it. With `editTime`, the capture time can be changed. */
function About({ upload, editTime }: { upload: Observation; editTime?: EditTime }) {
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
        <LanguageBadge upload={upload} />
        {!upload.current_cycle && <Badge tone="neutral">From an earlier cycle</Badge>}
      </div>
      <p className={styles.times}>
        <span>
          uploaded {formatDateTime(upload.uploaded_at)} · captured {formatDateTime(upload.captured_at)}
        </span>
        {editTime && (
          <Button
            variant="ghost"
            size="sm"
            icon="pencil"
            aria-label="Change the capture time"
            onPage
            disabled={editTime.disabled}
            aria-describedby={editTime.disabled ? editTime.hintId : undefined}
            onClick={editTime.onEdit}
          />
        )}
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

/**
 * The readings of a recording by city, in the order of each one's first
 * reading. Then those whose city wasn't recognised, and those added by hand.
 */
function groupsOf(readings: Reading[]) {
  const cities = new Map<string, Reading[]>()
  const unrecognised: Reading[] = []
  const added: Reading[] = []
  for (const reading of readings) {
    const city = reading.city?.value
    if (isAddedByHand(reading)) added.push(reading)
    else if (!city) unrecognised.push(reading)
    else if (cities.has(city)) cities.get(city)!.push(reading)
    else cities.set(city, [reading])
  }
  return [...cities, ['City not recognised', unrecognised] as const, ['Added by hand', added] as const]
    .map(([title, inGroup]) => ({ title, readings: inGroup }))
    .filter((group) => group.readings.length > 0)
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
  return (
    <p className={styles.note}>
      {hasNoKnownScreen(upload)
        ? "No market or Products Info screen was recognised. The game's language may not be supported."
        : 'No readings were found in this file.'}
    </p>
  )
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
  const { draft, problems, change, open, meanwhile, toast, takeMine } = editor
  useUnsavedChanges(editor.count > 0)
  const hintId = useId()
  const [deleteFailed, setDeleteFailed] = useState(false)
  const opened = useMemo(() => new Set(editor.opened), [editor.opened])
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('reading')
  const selected = upload.readings.find((r) => r.id === selectedId)
  const { frameMs, openFrame, showReading } = useShownFrame(upload.readings, selectedId)
  const media = useRef<HTMLElement>(null)

  const preselected = useRef(selected?.id)
  useEffect(() => {
    if (preselected.current) scrollToCard(preselected.current)
  }, [])

  // Back leaves the page instead of going through the selected readings.
  const select = useCallback((readingId: string) => setParams({ reading: readingId }, { replace: true }), [setParams])
  // Does nothing while it is in view, as it always is from lg.
  const scrollToMedia = useCallback(() => media.current?.scrollIntoView({ block: 'nearest' }), [])
  /** Selects a reading and shows a frame with its values, without scrolling. */
  const selectInList = useCallback(
    (readingId: string) => {
      select(readingId)
      showReading(readingId)
    },
    [select, showReading],
  )
  const selectCard = useCallback(
    (readingId: string) => {
      selectInList(readingId)
      scrollToMedia()
    },
    [selectInList, scrollToMedia],
  )
  const openFrameOf = useCallback(
    (readingId: string, ms: number) => {
      select(readingId)
      openFrame(ms)
      scrollToMedia()
    },
    [select, openFrame, scrollToMedia],
  )
  const selectBox = (readingId: string) => {
    select(readingId)
    scrollToCard(readingId)
  }

  // A button that was pressed may be gone afterwards: the keyboard goes on from what took its place.
  const focusNext = useRef<{ elementId: string; selector: string } | null>(null)
  useLayoutEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = null
    document.getElementById(next.elementId)?.querySelector<HTMLElement>(next.selector)?.focus()
  })
  const editReading = useCallback(
    (readingId: string) => {
      focusNext.current = { elementId: cardId(readingId), selector: 'select, input' }
      open(readingId)
    },
    [open],
  )
  const removeReading = useCallback(
    (readingId: string) => {
      focusNext.current = { elementId: cardId(readingId), selector: '[data-card-action="restore"]' }
      change(readingId, (d) => deleteReading(d, readingId))
    },
    [change],
  )
  const restore = useCallback(
    (readingId: string) => {
      // Edit, or Delete when its inputs are open.
      focusNext.current = { elementId: cardId(readingId), selector: '[data-card-action="edit"], [data-card-action="delete"]' }
      change(readingId, (d) => restoreReading(d, readingId))
    },
    [change],
  )
  const allReadings = upload.readings
  const setConfirmed = useCallback(
    (readingId: string, confirmed: boolean) => {
      const reading = allReadings.find((r) => r.id === readingId)
      if (reading) change(readingId, (d) => (confirmed ? confirmReading(d, reading) : unconfirmReading(d, readingId)))
    },
    [change, allReadings],
  )
  const restoreMine = useCallback(
    (readingId: string) => {
      focusNext.current = { elementId: cardId(readingId), selector: 'select, input, [data-card-action="restore"]' }
      takeMine(readingId)
    },
    [takeMine],
  )
  const restoreMyTime = () => {
    focusNext.current = { elementId: CAPTURE_TIME, selector: 'input' }
    editor.takeMyTime()
  }
  const editTime = () => {
    focusNext.current = { elementId: CAPTURE_TIME, selector: 'input' }
    editor.openTime()
  }
  const actions = useMemo<CardActions>(
    () => ({ disabled: editor.busy, hintId, onEdit: editReading, onDelete: removeReading, onConfirm: setConfirmed }),
    [editor.busy, hintId, editReading, removeReading, setConfirmed],
  )

  const card = (reading: Reading) => {
    const { id } = reading
    // A reading with changed inputs is corrected, so there is nothing to confirm.
    // One that is to be confirmed can be taken back, also when it agrees with the price meanwhile.
    const mayConfirm = editor.editing && (canBeConfirmed(reading) || draft.confirmed[id]) && !draft.changed[id]
    const confirmation: Confirmation | undefined = mayConfirm ? (draft.confirmed[id] ? 'made' : 'possible') : undefined
    const props = {
      id: cardId(id),
      reading,
      selected: reading === selected,
      confirmation,
      meanwhile: meanwhile.changed.has(id),
      mine: editor.busy ? undefined : meanwhile.mine[id],
      onUseMine: restoreMine,
      onSelect: selectCard,
      onOpenFrame: openFrameOf,
    }
    const deleted = draft.deleted.includes(id)
    if (!opened.has(id) && !deleted) return <ReadingCard key={id} {...props} actions={mayEdit ? actions : undefined} />
    return (
      <ReadingEditor
        key={id}
        {...props}
        changed={draft.changed[id]}
        deleted={deleted}
        problems={problems.readings[id]}
        onFocus={selectInList}
        onDelete={removeReading}
        onRestore={restore}
        onConfirm={setConfirmed}
        change={change}
      />
    )
  }
  const cards = (readings: Reading[]) => <ul className={styles.readings}>{readings.map(card)}</ul>

  return (
    <Page
      title={upload.file_name}
      actions={mayEdit && <DeleteUpload upload={upload} disabled={editor.count > 0 || editor.saving} onFailed={setDeleteFailed} onOutdated={editor.showChangedBeforeDelete} />}
    >
      <About upload={upload} editTime={mayEdit && !editor.timeOpened ? { disabled: editor.busy, hintId, onEdit: editTime } : undefined} />
      {mayEdit && <UploadNotices upload={upload} editor={editor} hintId={hintId} deleteFailed={deleteFailed} onCheck={onReload} />}
      {meanwhile.capturedAt && (
        <section className={styles.changedTime} aria-label="Changed capture time" inert={editor.saving}>
          <p>Captured {formatDateTime(upload.captured_at)}</p>
          <ChangedMeanwhile />
          {meanwhile.myTime && !editor.busy && <MyVersion wish={`You had entered ${formatDateTime(meanwhile.myTime)}.`} onUse={restoreMyTime} />}
        </section>
      )}
      {editor.timeOpened && (
        <div id={CAPTURE_TIME} inert={editor.saving}>
          <CaptureTime upload={upload} draft={draft} problem={problems.capturedAt} onChange={editor.changeCapturedAt} />
        </div>
      )}
      <div className={styles.columns}>
        <UploadMedia ref={media} upload={upload} frameMs={frameMs} selected={selected} onSelect={selectBox} onChooseFrame={openFrame} />
        <div className={styles.groups} inert={editor.saving}>
          {(upload.readings.length === 0 || isPending(upload)) && <NoReadings upload={upload} onCheck={onReload} />}
          {upload.readings.length > 0 && upload.kind === 'image' && cards(upload.readings)}
          {upload.kind === 'video' &&
            groupsOf(upload.readings).map(({ title, readings }) => (
              <section key={title} className={styles.group} aria-label={title}>
                <h2 className={styles.groupTitle}>{title}</h2>
                {cards(readings)}
              </section>
            ))}
          {mayEdit && !isPending(upload) && (
            <AddedReadings
              added={draft.added}
              problems={problems.readings}
              disabled={editor.busy}
              hintId={hintId}
              cardId={cardId}
              onAdd={() => change(null, (d) => addReading(d, upload))}
              onChange={(id, field, value) => change(id, (d) => changeAdded(d, id, field, value))}
              onRemove={(id) => change(id, (d) => removeAdded(d, id))}
            />
          )}
        </div>
      </div>
      {!isPending(upload) && <OcrDetails upload={upload} />}
      {toast && (
        <Toast
          label="Changed meanwhile"
          text={toast.text}
          action={
            toast.aboutSaving &&
            editor.count > 0 && (
              <Button variant="primary" size="sm" onClick={editor.save}>
                Save again
              </Button>
            )
          }
          onDismiss={editor.dismissToast}
        />
      )}
      {editor.editing && <EditBar count={editor.count} saving={editor.saving} error={editor.error} onDiscard={editor.stop} onSave={editor.save} />}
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
