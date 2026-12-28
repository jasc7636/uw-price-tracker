import { useSyncExternalStore } from 'react'
import { Link } from 'wouter'
import type { Rejection, UploadedFile } from '../api/types'
import { formatWait } from '../lib/format'
import { useNow } from '../lib/useNow'
import type { Hold, UploadRequest } from '../uploads/uploadQueue'
import { useUploads } from '../uploads/UploadsProvider'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './UploadProgress.module.scss'

const countFiles = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`

/** One request: the files it carries, and how much of them was sent. */
function RequestProgress({ files, sent, held }: UploadRequest & { held: Hold | null }) {
  const name = files.length > 1 ? `${files[0]!.name} and ${files.length - 1} more` : files[0]!.name
  const percent = Math.floor((sent ?? 0) * 100)
  const step = () => {
    if (sent === null) return 'Not sent yet'
    if (percent < 100) return `${percent}% sent`
    if (!held) return 'Sent, checking the files…'
    return held.reason === 'queue-full' ? 'Sent, waiting for room in the queue' : 'Sent, but not confirmed yet'
  }
  return (
    <li className={styles.request}>
      <span className={styles.name}>{name}</span>
      <span className={styles.step}>{step()}</span>
      <span className={styles.track} role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span className={styles.fill} style={{ width: `${percent}%` }} />
      </span>
    </li>
  )
}

const HELD: Record<Hold['reason'], string> = {
  'queue-full': 'There is no room for these files yet, so they were not uploaded.',
  unreachable: 'The files could not be sent. Make sure you are online, then try again.',
  refused: "The server didn't take the files.",
}

/** Why sending stopped, and the way on. The files stay selected meanwhile. */
function Held({ hold, files }: { hold: Hold; files: number }) {
  const { queue } = useUploads()
  const left = hold.retryAt - useNow(1000)
  return (
    <div className={styles.held}>
      <p className={styles.problem} role="alert">
        <Icon name="alert" />
        <span>
          {HELD[hold.reason]} {hold.detail} Your {countFiles(files)} {files === 1 ? 'is' : 'are'} still selected.
        </span>
      </p>
      <div className={styles.actions}>
        <Button variant="ghost" size="sm" onClick={queue.discard}>
          Discard
        </Button>
        <Button variant="primary" size="sm" disabled={left > 0} onClick={queue.retry}>
          {left > 0 ? `Retry in ${formatWait(left)}` : 'Retry'}
        </Button>
      </div>
    </div>
  )
}

function rejection({ type, detail }: Rejection): string {
  switch (type) {
    case 'unsupported_media_type':
      return "This type of file isn't supported. Use a PNG, JPG or WebP image, or an MP4 or MOV video."
    case 'file_too_large':
      return 'This file is too large, or its picture has too many pixels.'
    case 'video_too_long':
      // The server's detail says how long it is and how long it may be.
      return detail ?? 'This video is too long.'
    case 'unreadable':
      return "This file can't be read. It may be damaged or incomplete."
  }
}

/** How many files were uploaded, and what became of the others. */
function Results({ results }: { results: UploadedFile[] }) {
  const { queue } = useUploads()
  const added = results.filter((r) => r.id && !r.duplicate).length
  const others = results.filter((r) => r.error || r.duplicate)
  return (
    <div className={styles.results}>
      <div className={styles.summary} role="status">
        <p>{added > 0 ? `${countFiles(added)} uploaded.` : 'No new file was uploaded.'}</p>
        <Button variant="ghost" size="sm" icon="close" aria-label="Dismiss the results" onClick={queue.dismissResults} />
      </div>
      {others.length > 0 && (
        <ul className={styles.list} aria-label="Files that were not uploaded">
          {others.map((result, i) => (
            <li key={i} className={styles.result}>
              <span className={styles.name}>{result.file}</span>
              <span className={styles.step}>
                {result.error ? (
                  rejection(result.error)
                ) : (
                  <>
                    Already uploaded.{' '}
                    <Link className={styles.link} href={`/uploads/${result.id}`} aria-label={`Open the existing upload of ${result.file}`}>
                      Open the existing upload
                    </Link>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The files being sent, and what became of those that were. Nothing when there are none. */
export function UploadProgress() {
  const { queue } = useUploads()
  const { requests, held, results } = useSyncExternalStore(queue.subscribe, queue.read)
  if (requests.length === 0 && results.length === 0) return null
  return (
    <section className={styles.panel} aria-label="Upload progress">
      {requests.length > 0 && (
        <ul className={styles.list}>
          {requests.map((request) => (
            <RequestProgress key={request.id} {...request} held={held} />
          ))}
        </ul>
      )}
      {held && <Held hold={held} files={requests.reduce((sum, r) => sum + r.files.length, 0)} />}
      {results.length > 0 && <Results results={results} />}
    </section>
  )
}
