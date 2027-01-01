import type { components, operations } from './schema'

type S = components['schemas']

export type Problem = S['Problem']
export type City = S['City']
export type Item = S['Item']
export type Language = S['Language']
export type Alliance = S['Alliance']
export type AllianceCreated = S['AllianceCreated']
export type AllianceLinks = S['AllianceLinks']
export type Price = S['Price']
export type PriceList = S['PriceList']
export type Coverage = S['Coverage']
export type RouteList = S['RouteList']
export type Route = S['Route']
export type RouteStop = S['RouteStop']
export type Trade = S['Trade']
/** How a city's stock limits purchases: not at all, by the stock last seen less what the route already bought there, or by the highest stock seen this cycle at every visit. */
export type StockMode = NonNullable<operations['listRoutes']['parameters']['query']['stock']>
/** What routes are asked for. */
export interface RouteQuestion {
  /** The cargo weight the ship carries. */
  capacity: number
  /** The most sailings. */
  legs: number
  /** How a city's stock limits purchases. */
  stock: StockMode
  /** The start city. Null: anywhere. */
  from: City | null
  /** Goods already on board, each once. */
  onBoard: Pick<Trade, 'item' | 'quantity'>[]
}
export type ReadingRef = S['ReadingRef']
export type Observation = S['Observation']
export type ObservationList = S['ObservationList']
export type ObservationSummary = S['ObservationSummary']
export type ObservationPatch = S['ObservationPatch']
type UploadQuery = NonNullable<operations['listObservations']['parameters']['query']>
/** Narrows the list of uploads. Null and missing are the same: not by this. */
export type UploadFilter = { [K in 'city' | 'status' | 'cycle' | 'needs_review']?: UploadQuery[K] | null }
export type UploadResult = S['UploadResult']
/** A file that is being sent in chunks. */
export type ChunkedUpload = S['ChunkedUpload']
export type UploadedFile = S['UploadedFile']
/** Why an uploaded file wasn't accepted. */
export type Rejection = NonNullable<UploadedFile['error']>
export type Reading = S['Reading']
export type ReadingStatus = S['ReadingStatus']
export type Screen = S['Screen']
export type Editor = S['Editor']

export type BBox = [number, number, number, number]
