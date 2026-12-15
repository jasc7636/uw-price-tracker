import { useMemo } from 'react'
import * as Tabs from '@radix-ui/react-tabs'
import { useAccess } from '../access/AccessProvider'
import type { City, UploadFilter } from '../api/types'
import { AllianceUploads } from '../components/AllianceUploads'
import { Select } from '../components/Field'
import { MyUploads } from '../components/MyUploads'
import { Page } from '../components/Page'
import { TabList } from '../components/TabList'
import { UploadArea } from '../components/UploadArea'
import { UploadProgress } from '../components/UploadProgress'
import { CITIES } from '../lib/rules'
import { useUploadsView, type UploadsTab, type UploadsView } from '../lib/uploadsView'
import { UPLOAD_STATUS, type UploadStatus } from '../uploads/uploadStatus'
import styles from './UploadsPage.module.scss'

const LISTS: { value: UploadsTab; label: string }[] = [
  { value: 'mine', label: 'My uploads' },
  { value: 'all', label: 'All uploads' },
]
const ADMIN_LISTS: typeof LISTS = [...LISTS, { value: 'review', label: 'Needs review' }]
const NEEDS_REVIEW: UploadFilter = { needs_review: true }
const STATUSES = Object.entries(UPLOAD_STATUS).map(([value, { label }]) => ({ value, label }))
const CYCLES = [{ value: 'current', label: 'This cycle' }]

export function UploadsPage() {
  const { view, openTab, changeFilter } = useUploadsView()
  const { city, status, cycle } = view
  const isAdmin = useAccess().alliance?.role === 'admin'
  // A member may have the link of an admin's list.
  const tab = view.tab === 'review' && !isAdmin ? 'mine' : view.tab
  const filter = useMemo(() => ({ city, status, cycle }), [city, status, cycle])
  return (
    <Page title="Uploads" subtitle="Upload screenshots and screen recordings, and follow them until their prices are in.">
      <UploadArea />
      <UploadProgress />
      {/* Manual: otherwise a click opens a tab twice, once by the click and once by the focus it brings, with a history entry each. */}
      <Tabs.Root className={styles.panel} activationMode="manual" value={tab} onValueChange={(value) => openTab(value as UploadsTab)}>
        <TabList label="Upload lists" tabs={isAdmin ? ADMIN_LISTS : LISTS} />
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
        {isAdmin && (
          <Tabs.Content className={styles.content} value="review">
            <AllianceUploads filter={NEEDS_REVIEW} empty="Nothing needs a review." />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </Page>
  )
}
