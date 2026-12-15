import type { Alliance, Observation, PriceList } from './types'

/** What the pages need from the API (/api/v1). Grows with the pages. */
export interface Api {
  getAlliance(): Promise<Alliance>
  listPrices(): Promise<PriceList>
  getObservation(id: string): Promise<Observation>
}
