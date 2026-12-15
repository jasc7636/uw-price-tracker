import { useSearchParams } from 'wouter'
import type { City } from '../api/types'
import { isUploadStatus, type UploadStatus } from '../uploads/uploadStatus'
import { isCity } from './rules'

const TABS = ['mine', 'all', 'review'] as const
export type UploadsTab = (typeof TABS)[number]

/** Which list the uploads page shows. The filters are those of "All uploads". */
export interface UploadsView {
  tab: UploadsTab
  city: City | null
  status: UploadStatus | null
  /** `current`: only uploads captured in this cycle. */
  cycle: 'current' | null
}

/** The view a query string describes. A missing value, or one that means nothing, is the default. */
function readView(params: URLSearchParams): UploadsView {
  const city = params.get('city')
  const status = params.get('status')
  return {
    tab: TABS.find((tab) => tab === params.get('tab')) ?? 'mine',
    city: isCity(city) ? city : null,
    status: isUploadStatus(status) ? status : null,
    cycle: params.get('cycle') === 'current' ? 'current' : null,
  }
}

/** The query string of a view. Defaults are left out, and so are the filters when another list is open. */
function writeView({ tab, ...filters }: UploadsView): URLSearchParams {
  const params = new URLSearchParams()
  if (tab !== 'mine') params.set('tab', tab)
  if (tab === 'all') for (const [name, value] of Object.entries(filters)) if (value) params.set(name, value)
  return params
}

/** The uploads page's view, kept in the query string: it survives a reload and can be shared as a link. */
export function useUploadsView() {
  const [params, setParams] = useSearchParams()
  const view = readView(params)
  return {
    view,
    /** Opens a list. Back leads to the one before, with its filters. */
    openTab: (tab: UploadsTab) => setParams(writeView({ ...view, tab })),
    /** Back leaves the page instead of undoing one filter. */
    changeFilter: (change: Partial<Omit<UploadsView, 'tab'>>) => setParams(writeView({ ...view, ...change }), { replace: true }),
  }
}
