import { useMemo } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import type { City } from '../api/types'
import { AllianceUploads } from '../components/AllianceUploads'
import { Select } from '../components/Field'
import { MyUploads } from '../components/MyUploads'
import { Page } from '../components/Page'
import { TabList } from '../components/TabList'
import { UploadArea } from '../components/UploadArea'
import { UploadPagesList } from '../components/UploadPagesList'
import { UploadProgress } from '../components/UploadProgress'
import { CITIES } from '../lib/rules'
import { useUploadsView, type UploadsTab, type UploadsView } from '../lib/uploadsView'
import { UPLOAD_STATUS, type UploadStatus } from '../uploads/uploadStatus'
import { numberToReview, useUploadsToReview } from '../uploads/useUploadsToReview'
import styles from './UploadsPage.module.scss'

const LISTS: { value: UploadsTab; label: string }[] = [
  { value: 'mine', label: 'My uploads' },
  { value: 'all', label: 'All uploads' },
]
const STATUSES = Object.entries(UPLOAD_STATUS).map(([value, { label }]) => ({ value, label }))
const CYCLES = [{ value: 'current', label: 'This cycle' }]

export function UploadsPage() {
  const { view, openTab, changeFilter } = useUploadsView()
  const { tab, city, status, cycle } = view
  const toReview = useUploadsToReview(tab === 'review')
  const number = numberToReview(toReview)
  // While it is open it stays, also when the last upload is settled.
  const lists = number || tab === 'review' ? [...LISTS, { value: 'review', label: 'Needs review', number }] : LISTS
  const filter = useMemo(() => ({ city, status, cycle }), [city, status, cycle])
  return (
    <Page title="Uploads" subtitle="Upload screenshots and screen recordings, and follow them until their prices are in.">
      <UploadArea />
      <UploadProgress />
      {/* Manual: otherwise a click opens a tab twice, once by the click and once by the focus it brings, with a history entry each. */}
      <Tabs.Root className={styles.panel} activationMode="manual" value={tab} onValueChange={(value) => openTab(value as UploadsTab)}>
        <TabList label="Upload lists" tabs={lists} narrow />
        <Tabs.Content className={styles.content} value="mine">
          <MyUploads />
        </Tabs.Content>
        <Tabs.Content className={styles.content} value="all">
          <div className={styles.filters}>
            <Select label="City" value={city} onChange={(v) => changeFilter({ city: v as City | null })} options={CITIES} allLabel="All cities" />
            <Select label="Status" value={status} onChange={(v) => changeFilter({ status: v as UploadStatus | null })} options={STATUSES} allLabel="Any status" />
            <Select label="Cycle" value={cycle} onChange={(v) => changeFilter({ cycle: v as UploadsView['cycle'] })} options={CYCLES} allLabel="All cycles" />
          </div>
          <AllianceUploads
            filter={filter}
            empty={city || status || cycle ? 'No uploads match these filters.' : 'Your alliance has no uploads yet.'}
          />
        </Tabs.Content>
        <Tabs.Content className={styles.content} value="review">
          <UploadPagesList pages={toReview} empty="Nothing needs a review." />
        </Tabs.Content>
      </Tabs.Root>
    </Page>
  )
}
