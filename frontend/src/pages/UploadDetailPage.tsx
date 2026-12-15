import { useEffect, useRef } from 'react'
import { useSearchParams } from 'wouter'
import type { Observation, Reading } from '../api/types'
import { Badge } from '../components/Badge'
import { Button, ButtonLink } from '../components/Button'
import { OcrDetails } from '../components/OcrDetails'
import { Page } from '../components/Page'
import { ReadingCard } from '../components/ReadingCard'
import { UploadMedia } from '../components/UploadMedia'
import { formatDateTime, formatFrameTime, SCREEN_LABEL } from '../lib/format'
import { frameOf, framesOf } from '../lib/readings'
import { isPending } from '../uploads/myUploads'
import { UPLOAD_STATUS } from '../uploads/uploadStatus'
import { isMissing, useUpload } from '../uploads/useUpload'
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
const scrollToCard = (readingId: string) => document.getElementById(cardId(readingId))?.scrollIntoView({ block: 'center' })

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

function UploadDetail({ upload, onReload }: { upload: Observation; onReload: () => void }) {
  const [params, setParams] = useSearchParams()
  const selected = upload.readings.find((r) => r.id === params.get('reading'))
  const media = useRef<HTMLElement>(null)

  const preselected = useRef(selected?.id)
  useEffect(() => {
    if (preselected.current) scrollToCard(preselected.current)
  }, [])

  // Back leaves the page instead of going through the selected readings.
  const select = (readingId: string) => setParams({ reading: readingId }, { replace: true })
  const selectCard = (readingId: string) => {
    select(readingId)
    // Does nothing while it is in view, as it always is from lg.
    media.current?.scrollIntoView({ block: 'nearest' })
  }
  const selectBox = (readingId: string) => {
    select(readingId)
    scrollToCard(readingId)
  }

  const chooseFrame = (readingId: string) => {
    selectBox(readingId)
    // Where the list scrolls alone this changes nothing. On a phone it leads back, to choose the next frame.
    media.current?.scrollIntoView({ block: 'nearest' })
  }
  const cards = (readings: Reading[]) => (
    <ul className={styles.readings}>
      {readings.map((reading) => (
        <ReadingCard
          key={reading.id}
          id={cardId(reading.id)}
          reading={reading}
          selected={reading === selected}
          onSelect={() => selectCard(reading.id)}
        />
      ))}
    </ul>
  )

  return (
    <Page title={upload.file_name}>
      <About upload={upload} />
      <div className={styles.columns}>
        <UploadMedia ref={media} upload={upload} selected={selected} onSelect={selectBox} onChooseFrame={chooseFrame} />
        <div className={styles.groups}>
          {upload.readings.length === 0 && <NoReadings upload={upload} onCheck={onReload} />}
          {upload.readings.length > 0 && upload.kind === 'image' && cards(upload.readings)}
          {upload.kind === 'video' &&
            groupsOf(upload.readings).map(({ key, title, readings }) => (
              <section key={key} className={styles.group} aria-label={title}>
                <h2 className={styles.groupTitle}>{title}</h2>
                {cards(readings)}
              </section>
            ))}
        </div>
      </div>
      {!isPending(upload) && <OcrDetails upload={upload} />}
    </Page>
  )
}

function LoadedUpload({ id }: { id: string }) {
  const { upload, reload } = useUpload(id)
  if (upload.status === 'loading') return <Page title="Upload" subtitle="Loading the upload…" />
  if (upload.status === 'done') return <UploadDetail upload={upload.value} onReload={reload} />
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
