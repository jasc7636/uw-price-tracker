import type { Observation } from '../api/types'
import { cycleMove, type Draft } from '../lib/draft'
import { formatDateTime, toLocalInput } from '../lib/format'
import styles from './CaptureTime.module.scss'
import { DateTimeField } from './Field'
import { Warning } from './Warning'

const MOVED = {
  current: 'This moves the readings into the current price cycle: they will count for the prices.',
  earlier: 'This moves the readings into an earlier price cycle: they will not count for the current prices.',
}

interface CaptureTimeProps {
  upload: Observation
  draft: Draft
  problem: string | null
  onChange: (value: string) => void
}

/** When the file was taken, as an input. It decides which price cycle the readings count for. */
export function CaptureTime({ upload, draft, problem, onChange }: CaptureTimeProps) {
  const move = cycleMove(draft, upload)
  return (
    <section className={styles.time} aria-label="Capture time">
      <DateTimeField
        label="Captured"
        value={draft.capturedAt ?? toLocalInput(upload.captured_at)}
        max={toLocalInput(upload.uploaded_at)}
        was={draft.capturedAt === null ? null : formatDateTime(upload.captured_at)}
        error={problem}
        onChange={onChange}
      />
      <div role="status">{move && <Warning>{MOVED[move]}</Warning>}</div>
    </section>
  )
}
