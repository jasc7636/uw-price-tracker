import { useId, useState } from 'react'
import { useApi } from '../api/context'
import type { ObservationSummary, Price } from '../api/types'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAsync } from '../lib/useAsync'
import styles from './AllReadings.module.scss'
import { Icon } from './Icon'
import { ReadingSource } from './ReadingSource'
import { UploadFile } from './UploadFile'

/** The readings of a (city, good) in one upload, which it loads. */
function ReadingsIn({ uploadId, city, item }: { uploadId: string } & Pick<Price, 'city' | 'item'>) {
  const api = useApi()
  const state = useAsync(() => api.getObservation(uploadId), [api, uploadId])
  if (state.status === 'loading') return <p className={styles.note}>Loading the upload…</p>
  if (state.status === 'error') return <p className={styles.note}>This upload could not be loaded.</p>
  const readings = state.value.readings.filter((r) => r.city?.value === city && r.item?.value === item)
  if (readings.length === 0) {
    return (
      <p className={styles.note}>
        No reading of {item} in {city} in this upload.
      </p>
    )
  }
  return readings.map((r) => (
    <article key={r.id} className={styles.reading}>
      <h3 className={styles.value}>
        {r.price?.value != null && r.price_pct?.value != null
          ? `${r.price_pct.value}% at ${formatNumber(r.price.value)}`
          : 'No complete price'}
      </h3>
      <ReadingSource observation={state.value} reading={r} aspects={['price', 'stock']} />
    </article>
  ))
}

/** One upload of the list. It is loaded when it is expanded for the first time. */
function Upload({ upload, city, item }: { upload: ObservationSummary } & Pick<Price, 'city' | 'item'>) {
  const [step, setStep] = useState<'unopened' | 'expanded' | 'collapsed'>('unopened')
  const expanded = step === 'expanded'
  const id = useId()
  return (
    <li className={styles.upload}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setStep(expanded ? 'collapsed' : 'expanded')}
      >
        <UploadFile upload={upload} detail={`captured ${formatDateTime(upload.captured_at)}`} />
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} />
      </button>
      <section id={id} aria-label={`Readings in ${upload.file_name}`} hidden={!expanded}>
        {step !== 'unopened' && <ReadingsIn uploadId={upload.id} city={city} item={item} />}
      </section>
    </li>
  )
}

/** Every reading of a price this cycle, by upload, including those that disagree with it or were rejected. */
export function AllReadings({ price: { city, item } }: { price: Price }) {
  const api = useApi()
  const state = useAsync(() => api.listCurrentUploads(city, item), [api, city, item])
  if (state.status === 'loading') return <p className={styles.note}>Loading the uploads…</p>
  if (state.status === 'error') return <p className={styles.note}>The uploads could not be loaded.</p>
  const { observations, next_cursor } = state.value
  if (observations.length === 0) return <p className={styles.note}>The prices were reset in the meantime: no reading of this cycle is left.</p>
  return (
    <>
      <p className={styles.note}>
        Open an upload to see what was read in it. Rejected and incomplete readings are listed too, but not counted.
      </p>
      <ul className={styles.uploads}>
        {observations.map((upload) => (
          <Upload key={upload.id} upload={upload} city={city} item={item} />
        ))}
      </ul>
      {next_cursor && <p className={styles.note}>Only the newest {observations.length} uploads are listed.</p>}
    </>
  )
}
