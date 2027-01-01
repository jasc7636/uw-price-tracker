// The fake backend's starting data: an alliance with the worker's real OCR
// results for the tracked test media and a picture without a known screen
// (fixtures/result-documents.json, written by fixtures/generate_fixtures.py),
// captured during the current cycle, one more from the cycle before, and a second
// alliance without uploads.
import type { City, Language, Reading, Screen } from '../api/types'
import { cycleAt } from './clock'
import documents from './fixtures/result-documents.json'
import type { State, StoredObservation, StoredReading } from './state'

type Extracted<T> = { value: T | null; raw: string | null; confidence: number | null; engine: string | null } | null

interface DocReading {
  city: Extracted<string>
  item: Extracted<string>
  price: Extracted<number>
  price_pct: Extracted<number>
  stock: Extracted<number>
  screen: string
  partial: boolean
  locations: Reading['locations']
  warnings: string[]
  rejected: boolean
  reason: string | null
}

interface Doc {
  processing_ms: number
  language: string | null
  screens: string[]
  cities: string[]
  readings: DocReading[]
}

const docs = documents as unknown as Record<string, Doc>

export const SEED = {
  alliance: { id: '01JEZZ0000N0RTHERNTRADERS0', name: 'Northern Traders', created_at: '2026-11-02T18:20:00Z' },
  memberToken: 'uwm_fakeNorthernTradersMemberToken0000000',
  adminToken: 'uwa_fakeNorthernTradersAdminToken00000000',
  /** An alliance without uploads, for a device that has links of two. */
  secondAlliance: { id: '01JEZZ0000S0VTHERNCR0SS000', name: 'Southern Cross', created_at: '2026-11-20T09:05:00Z' },
  secondMemberToken: 'uwm_fakeSouthernCrossMemberToken000000000',
  secondAdminToken: 'uwa_fakeSouthernCrossAdminToken0000000000',
} as const

/** The tracked test media and sell_goods.jpg, which shows no known screen, and when in the current cycle each was captured (0 = at the reset, 1 = now). */
export const SEED_MEDIA = [
  { file: 'Screenshot_20250403-212831.png', id: '01JF0B8R4QK7N2V9W3X5Y6Z7A1', at: 0.12 },
  { file: 'Screenshot_20250403-214939.png', id: '01JF0BC2M7T5R3P1N9K8J6H4G2', at: 0.3 },
  { file: 'Screenshot_20251103-174706.png', id: '01JF0BF6X2W4V8T0S2R4Q6P8N3', at: 0.45 },
  { file: 'Screenshot_20251103-175010.png', id: '01JF0BJ9A1B3C5D7E9F1G3H5J4', at: 0.52 },
  { file: 'snapshot_201.jpg', id: '01JF0BN3K5M7P9R1T3V5X7Z9B5', at: 0.7 },
  { file: 'screencapture_after_reset.mp4', id: '01JF0BR7D9F1H3K5M7P9S1V3X6', at: 0.86 },
  { file: 'sell_goods.jpg', id: '01JF0BV1C3E5G7J9M1N3Q5S7T9', at: 0.93 },
  { file: 'german_purchase.jpg', id: '01JF0BX5E7G9J1M3N5Q7S9T1V4', at: 0.96 },
  { file: 'spanish_purchase.jpg', id: '01JF0BZ2D4F6H8K1M3P5R7T9V6', at: 0.98 },
] as const

/** An upload from before the last reset, with rejected readings. It shows the same as the second medium, and is the oldest. */
export const SEED_EARLIER = { file: SEED_MEDIA[1].file, name: 'before_the_reset.png', id: '01JEZX3W5Y7A9C2E4G6J8M1P3R' } as const

const CONTENT_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', mp4: 'video/mp4' }

function contentTypeOf(file: string): string {
  return CONTENT_TYPES[file.split('.').pop() ?? ''] ?? 'application/octet-stream'
}

/** What the worker reads from a medium: the result of the test medium with that name, or else of one of its kind. */
export function ocrResult(file: string, kind: StoredObservation['kind']) {
  const doc = docs[file] ?? docs[SEED_MEDIA[kind === 'video' ? 5 : 0].file]!
  const width = doc.readings.length > 99 ? 3 : 2
  return structuredClone({
    language: doc.language as Language | null,
    screens: doc.screens as Screen[],
    cities: doc.cities as City[],
    processing_ms: doc.processing_ms,
    pictureTimes: [...new Set(doc.readings.flatMap((r) => r.locations.flatMap((place) => place.frame_ms ?? [])))],
    readings: doc.readings.map(
      (r, i): StoredReading => ({
        id: `r_${String(i + 1).padStart(width, '0')}`,
        city: r.city as Reading['city'],
        item: r.item as Reading['item'],
        price: r.price,
        price_pct: r.price_pct,
        stock: r.stock,
        rejected: r.rejected,
        reason: r.reason as Reading['reason'],
        screen: r.screen as Screen,
        partial: r.partial,
        locations: r.locations,
        warnings: r.warnings,
        edited_by: null,
        edited_at: null,
      }),
    ),
  })
}

export function seed(now: Date): State {
  const { start } = cycleAt(now)
  const span = now.getTime() - start.getTime()

  const finished = (source: { file: string; id: string; name?: string }, capturedAt: Date): StoredObservation => {
    if (!docs[source.file]) throw new Error(`no fixture for ${source.file}`)
    const kind = source.file.endsWith('.mp4') ? 'video' : 'image'
    const uploadedAt = new Date(Math.min(capturedAt.getTime() + 95_000, now.getTime()))
    return {
      id: source.id,
      // It was queued as version 1.
      version: 2,
      allianceId: SEED.alliance.id,
      kind,
      status: 'done',
      file_name: source.name ?? source.file,
      media: { file: source.file, contentType: contentTypeOf(source.file) },
      uploaded_at: uploadedAt.toISOString(),
      captured_at: capturedAt.toISOString(),
      error: null,
      ...ocrResult(source.file, kind),
    }
  }
  const observations = [
    ...SEED_MEDIA.map((source) => finished(source, new Date(start.getTime() + span * source.at))),
    finished(SEED_EARLIER, new Date(start.getTime() - 30 * 60_000)),
  ]

  // One planted OCR misread (813 at 108 % read as 795 at 106 %), so there is a disputed price. The two
  // values fit each other: the worker rejects a reading where they don't, so it never disagrees.
  const misread = observations[1]?.readings.find((r) => r.item?.value === 'Pearls')
  if (misread?.price && misread.price_pct) {
    misread.price = { ...misread.price, value: 795, raw: ' 795 (106%)', confidence: 0.58 }
    misread.price_pct = { ...misread.price_pct, value: 106, raw: ' 795 (106%)', confidence: 0.58 }
    misread.warnings = [...misread.warnings, "engines disagree: tessdata_fast read '795 (106%)', kept it over rapidocr's '813 (108%)'"]
  }

  // One uploader correction, so there is an edited price.
  const edited = observations[3]?.readings[2]
  if (edited) {
    edited.edited_by = 'uploader'
    edited.edited_at = new Date(start.getTime() + span * 0.6).toISOString()
  }

  return {
    alliances: [{ ...SEED.alliance }, { ...SEED.secondAlliance }],
    tokens: new Map([
      [SEED.memberToken, { allianceId: SEED.alliance.id, role: 'member' }],
      [SEED.adminToken, { allianceId: SEED.alliance.id, role: 'admin' }],
      [SEED.secondMemberToken, { allianceId: SEED.secondAlliance.id, role: 'member' }],
      [SEED.secondAdminToken, { allianceId: SEED.secondAlliance.id, role: 'admin' }],
    ]),
    observations,
    chunkedUploads: [],
    creations: [],
    limits: {
      maxFileBytes: 500_000_000,
      maxRequestBytes: 100_000_000,
      chunkBytes: 50_000_000,
      unfinishedPerAlliance: 5,
      unfinishedTotal: 20,
      unfinishedMinutes: 30,
      maxVideoSeconds: 180,
      queuePerAlliance: 30,
      queueTotal: 150,
      alliancesPerHour: 5,
    },
  }
}
