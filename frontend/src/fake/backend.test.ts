// The fake backend answers over HTTP the way the API contract says, so that
// app tests can trust it. These tests talk to it only through fetch and XHR.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Alliance, AllianceCreated, AllianceLinks, ChunkedUpload, Coverage, Observation, ObservationList, PriceList, Problem, RouteList, UploadResult } from '../api/types'
import { cutOffPngFile, mp4File, pngFile } from '../test/files'
import { setMarket } from '../test/market'
import { server } from '../test/server'
import { appUrl } from '../test/url'
import { createFakeBackend, type FakeBackend } from './backend'
import { createClock } from './clock'
import { SEED, SEED_EARLIER, SEED_MEDIA } from './seed'

/** The IDs of the seeded uploads, oldest first. The first one is from before the last reset. */
const SEEDED_IDS = [SEED_EARLIER.id, ...SEED_MEDIA.map((m) => m.id)]

let backend: FakeBackend

beforeEach(() => {
  // 12:30 UTC: the cycle runs from the 11:00 reset to the 14:00 reset.
  backend = createFakeBackend({ clock: createClock('2026-12-01T12:30:00Z') })
  server.use(...backend.handlers)
})

const get = (path: string, token: string | null = SEED.memberToken, init: RequestInit = {}) =>
  fetch(appUrl(`/api/v1${path}`), {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  })

/** Where an observation is changed or deleted by someone who knows its newest version. */
const changePath = (id: string | undefined) => `/observations/${id}?version=${backend.state.observations.find((o) => o.id === id)?.version ?? 1}`

/** A JPEG's size in pixels, from the header of its frame. */
function jpegSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  expect(view.getUint16(0)).toBe(0xffd8)
  let at = 2
  // Every segment before it has a marker and a length.
  while (view.getUint16(at) !== 0xffc0) at += 2 + view.getUint16(at + 2)
  return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
}

describe('tokens', () => {
  test('a member token reads its alliance as member, an admin token as admin', async () => {
    const member = (await (await get('/alliances')).json()) as Alliance
    expect(member).toMatchObject({ id: SEED.alliance.id, name: 'Northern Traders', role: 'member' })
    expect(member.member_url).toBe(`${location.origin}/#${SEED.memberToken}`)

    const admin = (await (await get('/alliances', SEED.adminToken)).json()) as Alliance
    expect(admin.role).toBe('admin')
  })

  test("a token sees only its own alliance's data", async () => {
    const second = (await (await get('/alliances', SEED.secondMemberToken)).json()) as Alliance
    expect(second).toMatchObject({ id: SEED.secondAlliance.id, name: 'Southern Cross', role: 'member' })
    expect(second.stats).toMatchObject({ prices: 0, observations: 0, last_upload_at: null })

    const list = (await (await get('/prices', SEED.secondMemberToken)).json()) as PriceList
    expect(list.prices).toEqual([])
    expect((await get(`/observations/${seededId(0)}`, SEED.secondMemberToken)).status).toBe(404)
  })

  test.each([
    ['no token', null],
    ['an unknown token', 'uwm_unknown'],
  ])('%s gets a problem+json 401', async (_, token) => {
    const response = await get('/prices', token)
    expect(response.status).toBe(401)
    expect(response.headers.get('Content-Type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({ type: '/problems/unauthorized', status: 401 })
  })

  test('a token removed by a rotation gets 401', async () => {
    backend.state.tokens.delete(SEED.memberToken)
    expect((await get('/alliances')).status).toBe(401)
  })

  test('an edit token may not read', async () => {
    backend.state.tokens.set('uwe_upload', { allianceId: SEED.alliance.id, role: 'edit' })
    const response = await get('/prices', 'uwe_upload')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ type: '/problems/forbidden' })
  })

  test('a bearer token and a different ?token= are a 400', async () => {
    const response = await get(`/prices?token=${SEED.adminToken}`)
    expect(response.status).toBe(400)
  })
})

describe('creating an alliance', () => {
  const create = (body: unknown) =>
    fetch(appUrl('/api/v1/alliances'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  test('needs no token, and answers with both links of a new, empty alliance', async () => {
    const response = await create({ name: 'Eastern Winds' })
    expect(response.status).toBe(201)
    const created = (await response.json()) as AllianceCreated
    expect(created).toMatchObject({ name: 'Eastern Winds', created_at: expect.stringContaining('2026-12-01T12:30:0') })

    const [memberToken, adminToken] = [created.member_url, created.admin_url].map((url) => url.replace(`${location.origin}/#`, ''))
    expect(memberToken).toMatch(/^uwm_[\w-]{43}$/)
    expect(adminToken).toMatch(/^uwa_[\w-]{43}$/)
    const asMember = (await (await get('/alliances', memberToken)).json()) as Alliance
    expect(asMember).toMatchObject({ id: created.id, name: 'Eastern Winds', role: 'member', member_url: created.member_url, stats: { prices: 0 } })
    expect(((await (await get('/alliances', adminToken)).json()) as Alliance).role).toBe('admin')
  })

  test.each([
    ['a blank name', { name: ' ' }],
    ['a name of 65 characters', { name: '⚓'.repeat(65) }],
  ])('%s is a 422 for the name', async (_, body) => {
    const response = await create(body)
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ type: '/problems/validation', errors: [{ pointer: '/name' }] })
  })

  test('a name of 64 characters is taken, a body without one is a 400', async () => {
    expect((await create({ name: '🌊'.repeat(64) })).status).toBe(201)
    expect((await create({})).status).toBe(400)
  })

  test('is a 429 at the limit, until the first creation is an hour old', async () => {
    backend.state.limits.alliancesPerHour = 2
    await create({ name: 'First' })
    backend.clock.advance(20 * 60_000)
    await create({ name: 'Second' })
    backend.clock.advance(10 * 60_000)

    const refused = await create({ name: 'Third' })
    expect(refused.status).toBe(429)
    expect(await refused.json()).toMatchObject({ type: '/problems/too-many-requests' })
    const wait = Number(refused.headers.get('Retry-After'))
    expect(wait).toBeGreaterThan(1790)
    expect(wait).toBeLessThanOrEqual(1800)

    backend.clock.advance(wait * 1000)
    expect((await create({ name: 'Third' })).status).toBe(201)
  })
})

describe('rotating the links', () => {
  const rotate = (token: string) => get('/alliances/links:rotate', token, { method: 'POST' })

  test('answers with two new links, and the old ones stop working at once', async () => {
    const response = await rotate(SEED.adminToken)
    expect(response.status).toBe(200)
    const links = (await response.json()) as AllianceLinks
    expect(links).toEqual({ member_url: expect.any(String), admin_url: expect.any(String) })

    for (const old of [SEED.memberToken, SEED.adminToken]) expect((await get('/alliances', old)).status).toBe(401)
    const [memberToken, adminToken] = [links.member_url, links.admin_url].map((url) => url.replace(`${location.origin}/#`, ''))
    expect(memberToken).toMatch(/^uwm_[\w-]{43}$/)
    expect(adminToken).toMatch(/^uwa_[\w-]{43}$/)
    const asMember = (await (await get('/alliances', memberToken)).json()) as Alliance
    expect(asMember).toMatchObject({ id: SEED.alliance.id, role: 'member', member_url: links.member_url })
    expect(((await (await get('/alliances', adminToken)).json()) as Alliance).role).toBe('admin')
  })

  test('leaves edit tokens, uploads and other alliances alone', async () => {
    backend.state.tokens.set('uwe_first', { allianceId: SEED.alliance.id, role: 'edit', covers: [seededId(0)] })
    const { admin_url } = (await (await rotate(SEED.adminToken)).json()) as AllianceLinks

    const list = (await (await get('/observations', admin_url.split('#')[1])).json()) as ObservationList
    expect(list.observations).toHaveLength(SEEDED_IDS.length)
    expect((await get(changePath(seededId(0)), 'uwe_first', { method: 'DELETE' })).status).toBe(204)
    expect((await get('/alliances', SEED.secondMemberToken)).status).toBe(200)
  })

  test('needs the admin token', async () => {
    const refused = await rotate(SEED.memberToken)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ type: '/problems/forbidden' })
    expect((await get('/alliances')).status).toBe(200)
  })
})

describe('deleting an alliance', () => {
  const remove = (token: string) => get('/alliances', token, { method: 'DELETE' })

  test('ends all its tokens, and leaves other alliances alone', async () => {
    backend.state.tokens.set('uwe_first', { allianceId: SEED.alliance.id, role: 'edit', covers: [seededId(0)] })
    expect((await remove(SEED.adminToken)).status).toBe(204)

    for (const token of [SEED.memberToken, SEED.adminToken]) expect((await get('/alliances', token)).status).toBe(401)
    expect((await get(changePath(seededId(0)), 'uwe_first', { method: 'DELETE' })).status).toBe(401)
    expect((await get('/alliances', SEED.secondMemberToken)).status).toBe(200)
  })

  test('needs the admin token', async () => {
    expect((await remove(SEED.memberToken)).status).toBe(403)
    expect((await get('/alliances')).status).toBe(200)
  })
})

describe('prices', () => {
  test('are the consensus of the seeded readings, valid until the next reset', async () => {
    const list = (await (await get('/prices')).json()) as PriceList
    expect(list.valid_until).toBe('2026-12-01T14:00:00.000Z')
    expect(list.prices.length).toBeGreaterThan(20)
    expect(list.prices.filter((p) => p.conflict)).toEqual([expect.objectContaining({ city: 'Boston', item: 'Pearls' })])
    expect(list.prices.filter((p) => p.edited_by === 'uploader')).toHaveLength(1)
  })

  test('were seen when the newest reading that agrees was captured', async () => {
    const seen = async (item: string) =>
      ((await (await get(`/prices?city=Boston&item=${item}`)).json()) as PriceList).prices[0]!.captured_at
    const [first, second] = await Promise.all(
      [0, 1].map(async (i) => ((await (await get(`/observations/${seededId(i)}`)).json()) as Observation).captured_at),
    )
    expect(await seen('Agate')).toBe(second)
    expect(await seen('Pearls')).toBe(first) // the second one misread it
  })

  test('filter by city and good', async () => {
    const list = (await (await get('/prices?city=Boston&item=Pearls')).json()) as PriceList
    expect(list.prices).toEqual([expect.objectContaining({ city: 'Boston', item: 'Pearls', readings: 2 })])
  })

  test('come as CSV with format=csv, with the observation IDs of their sources', async () => {
    const response = await get('/prices?format=csv&city=Boston&item=Pearls')
    expect(response.headers.get('Content-Type')).toBe('text/csv')
    expect((await response.text()).split('\n')).toEqual([
      'city,item,price,price_pct,max_stock,current_stock,captured_at,readings,conflict,edited_by,price_source_observation_id,current_stock_source_observation_id,max_stock_source_observation_id',
      expect.stringMatching(/^Boston,Pearls,813,108,\d*,\d*,2026-12-01T1[12]:\d\d:\d\dZ,2,true,,01JF0B8R4QK7N2V9W3X5Y6Z7A1,\w*,\w*$/),
      '',
    ])
  })

  test.each(['city=Atlantis', 'item=Moonstone', 'format=xml'])('refuse %s', async (query) => {
    const response = await get(`/prices?${query}`)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ type: '/problems/bad-request' })
  })

  test('are gone after the next reset, and their readings expire', async () => {
    backend.clock.set('2026-12-01T14:00:00Z')

    const list = (await (await get('/prices')).json()) as PriceList
    expect(list).toEqual({ valid_until: '2026-12-01T17:00:00.000Z', prices: [] })

    const obs = (await (await get(`/observations/${seededId(0)}`)).json()) as Observation
    expect(obs.current_cycle).toBe(false)
    expect(obs.readings.filter((r) => r.status !== 'rejected').every((r) => r.status === 'expired')).toBe(true)
  })

  test('the alliance stats count this cycle', async () => {
    const alliance = (await (await get('/alliances')).json()) as Alliance
    expect(alliance.stats).toMatchObject({ observations: SEED_MEDIA.length, observations_processing: 0, conflicts: 1 })
    expect(alliance.stats.prices).toBeGreaterThan(20)
  })
})

describe('coverage', () => {
  const coverage = async () => (await (await get('/coverage')).json()) as Coverage

  test('lists every city, those without prices first, then by fewest prices, equal ones by name', async () => {
    setMarket(backend, { Lisbon: { Pearls: [750, 10], Tin: [350, 5] }, Calicut: { Pearls: [750, 10] }, Boston: { Tin: [350, 5] } })
    const { valid_until, summary, cities } = await coverage()
    expect(valid_until).toBe('2026-12-01T14:00:00.000Z')
    expect(summary).toEqual({ cities_total: 40, with_prices: 3, without_prices: 37 })
    expect(cities.slice(0, 3).map((c) => c.city)).toEqual(['Aden', 'Alexandria', 'Amsterdam'])
    expect(cities.slice(-3).map((c) => [c.city, c.prices])).toEqual([['Boston', 1], ['Calicut', 1], ['Lisbon', 2]])
    expect(cities.at(-1)!.items_missing).toHaveLength(18)
    expect(cities.at(-1)!.items_missing).not.toContain('Pearls')
  })

  test('tells the disputed prices of a city, and when the newest stock was captured', async () => {
    const boston = (await coverage()).cities.find((c) => c.city === 'Boston')!
    const newest = (await (await get(`/observations/${seededId(1)}`)).json()) as Observation
    expect(boston).toMatchObject({ conflicts: 1, last_captured_at: newest.captured_at })

    setMarket(backend, { Lisbon: { Pearls: [750, null] } })
    const cities = (await coverage()).cities
    expect(cities.find((c) => c.city === 'Lisbon')).toMatchObject({ prices: 1, conflicts: 0, last_captured_at: null })
    expect(cities.find((c) => c.city === 'Aden')).toMatchObject({ prices: 0, conflicts: 0, last_captured_at: null })
  })
})

describe('observations', () => {
  test('one observation with its readings', async () => {
    const response = await get(`/observations/${seededId(1)}`)
    const obs = (await response.json()) as Observation
    expect(obs).toMatchObject({
      file_name: 'Screenshot_20250403-214939.png',
      kind: 'image',
      status: 'done',
      current_cycle: true,
      media_url: `/api/v1/observations/${seededId(1)}/media`,
    })
    const pearls = obs.readings.find((r) => r.item?.value === 'Pearls')
    expect(pearls).toMatchObject({ status: 'conflict', price: expect.objectContaining({ value: 795 }) })
    expect(obs.summary.conflict).toBe(1)
  })

  const list = async (query = '') => (await (await get(`/observations${query}`)).json()) as ObservationList
  const ids = (page: ObservationList) => page.observations.map((o) => o.id)
  const needsReview = async () => ids(await list('?needs_review=true'))

  test('the list has every observation without its readings, newest upload first', async () => {
    const page = await list()
    expect(ids(page)).toEqual([...SEEDED_IDS].reverse())
    expect(page.next_cursor ?? null).toBeNull()
    expect(page.observations[7]).toMatchObject({ file_name: 'Screenshot_20250403-214939.png', summary: { conflict: 1 } })
    expect(page.observations[7]).not.toHaveProperty('readings')
  })

  test('the list filters by city and good', async () => {
    expect(ids(await list('?city=Boston&item=Pearls'))).toEqual([seededId(1), seededId(0), SEED_EARLIER.id])
    expect(ids(await list('?city=Edo'))).toEqual([])
  })

  test('the list filters by cycle', async () => {
    expect(ids(await list('?cycle=current'))).toHaveLength(SEED_MEDIA.length)
    backend.clock.set('2026-12-01T14:00:00Z')
    expect(ids(await list('?cycle=current'))).toEqual([])
    expect(ids(await list('?cycle=all'))).toHaveLength(SEEDED_IDS.length)
  })

  test('the list is paged', async () => {
    const first = await list('?limit=5')
    expect(ids(first)).toEqual([8, 7, 6, 5, 4].map(seededId))
    const second = await list(`?limit=5&cursor=${first.next_cursor}`)
    expect(ids(second)).toEqual([...[3, 2, 1, 0].map(seededId), SEED_EARLIER.id])
    expect(second.next_cursor ?? null).toBeNull()
  })

  test('a cursor still leads to the next page when the upload it came from is gone', async () => {
    const { next_cursor } = await list('?limit=5')
    await get(changePath(seededId(4)), SEED.adminToken, { method: 'DELETE' })
    expect(ids(await list(`?limit=5&cursor=${next_cursor}`))).toEqual([...[3, 2, 1, 0].map(seededId), SEED_EARLIER.id])
  })

  test('the list filters by status', async () => {
    backend.state.observations[2]!.status = 'failed'
    expect(ids(await list('?status=failed'))).toEqual([seededId(2)])
    expect(ids(await list('?status=done'))).toEqual([...[8, 7, 6, 5, 4, 3, 1, 0].map(seededId), SEED_EARLIER.id])
    expect(ids(await list('?status=queued'))).toEqual([])
  })

  test('the list filters by what needs a review: an open disagreement or rejected reading of this cycle', async () => {
    const all = (await list()).observations
    const summary = (id: string) => all.find((o) => o.id === id)!.summary
    // The second upload has the disputed price of Pearls and rejected readings, the recording only rejected ones.
    expect(await needsReview()).toEqual([seededId(5), seededId(1)])
    expect(ids(await list('?needs_review=false'))).toEqual([...[8, 7, 6, 4, 3, 2, 0].map(seededId), SEED_EARLIER.id])
    expect(summary(seededId(1)).conflict).toBe(1)
    expect(summary(seededId(5)).rejected).toBeGreaterThan(0)
    // Warnings and earlier cycles don't matter.
    expect(summary(seededId(0))).toMatchObject({ conflict: 0, rejected: 0, warnings: 2 })
    expect(all.find((o) => o.id === SEED_EARLIER.id)).toMatchObject({ current_cycle: false, summary: { rejected: 4 } })

    expect(ids(await list(`?needs_review=true&id=${seededId(1)}&id=${seededId(0)}`))).toEqual([seededId(1)])

    backend.clock.set('2026-12-01T14:00:00Z')
    expect(await needsReview()).toEqual([])
    expect(ids(await list('?needs_review=false'))).toHaveLength(all.length)
  })

  test('an upload needs a review until each of its disagreements and rejected readings was edited', async () => {
    const edit = async (token: string, id: string, readings: object[]) => {
      const response = await get(changePath(id), token, { method: 'PATCH', body: JSON.stringify({ readings }) })
      expect(response.status).toBe(200)
      return (await response.json()) as Observation
    }
    backend.state.tokens.set('uwe_second', { allianceId: SEED.alliance.id, role: 'edit', covers: [seededId(1)] })
    const readingsOf = async (id: string) => ((await (await get(`/observations/${id}`)).json()) as Observation).readings
    const pearlsOf = async (id: string) => (await readingsOf(id)).find((r) => r.item?.value === 'Pearls')!.id
    // From now on the admin's price of Pearls wins, whatever the uploader says.
    await edit(SEED.adminToken, seededId(0), [{ id: await pearlsOf(seededId(0)), stock: 5 }])

    const rejected = (await readingsOf(seededId(1))).filter((r) => r.status === 'rejected')
    await edit('uwe_second', seededId(1), rejected.map(({ id }) => ({ id, city: 'Boston', item: 'Tin', price: 350, price_pct: 100 })))
    expect(await needsReview()).toContain(seededId(1))

    const { summary } = await edit('uwe_second', seededId(1), [{ id: await pearlsOf(seededId(1)), price: 780, price_pct: 104 }])
    expect(summary).toMatchObject({ conflict: 1, rejected: 0 })
    expect(await needsReview()).not.toContain(seededId(1))
  })

  test('an update with the values a reading already has confirms it: it wins, and the other one needs a review', async () => {
    backend.state.tokens.set('uwe_second', { allianceId: SEED.alliance.id, role: 'edit', covers: [seededId(1)] })
    const pearlsOf = async (id: string) =>
      ((await (await get(`/observations/${id}`)).json()) as Observation).readings.find((r) => r.item?.value === 'Pearls')!
    const { id, city, item, price, price_pct, stock } = await pearlsOf(seededId(1))
    const same = { id, city: city!.value, item: item!.value, price: price!.value, price_pct: price_pct!.value, stock: stock?.value ?? null }

    const response = await get(changePath(seededId(1)), 'uwe_second', { method: 'PATCH', body: JSON.stringify({ readings: [same] }) })

    expect(response.status).toBe(200)
    expect(await pearlsOf(seededId(1))).toMatchObject({ status: 'current', edited_by: 'uploader', edited_at: expect.any(String), price, price_pct })
    expect(await pearlsOf(seededId(0))).toMatchObject({ status: 'conflict', edited_by: null })
    expect(await needsReview()).toContain(seededId(0))
  })

  const REFUSED = ['city=Atlantis', 'item=Moonstone', 'cycle=last', 'status=lost', 'needs_review=maybe', 'limit=0', 'limit=201', 'cursor=x']
  test.each(REFUSED)('the list refuses %s', async (query) => {
    expect((await get(`/observations?${query}`)).status).toBe(400)
  })

  test('an unknown observation is a 404', async () => {
    const response = await get('/observations/01JF0000000000000000000000')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ type: '/problems/not-found' })
  })

  test('media loads with ?token=, the way <img> and <video> load it', async () => {
    const response = await fetch(appUrl(`/api/v1/observations/${seededId(0)}/media?token=${SEED.memberToken}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/png')

    const video = await fetch(appUrl(`/api/v1/observations/${seededId(5)}/media?token=${SEED.memberToken}`))
    expect(video.headers.get('Content-Type')).toBe('video/mp4')

    expect((await fetch(appUrl(`/api/v1/observations/${seededId(0)}/media`))).status).toBe(401)
  })

  test("the pictures of a recording's frames are JPEGs in which the boxes of its readings lie", async () => {
    const loadFrame = async (ms: number) => new Uint8Array(readFileSync(`src/fake/fixtures/frames/${ms}ms.jpg`)).buffer
    server.use(...createFakeBackend({ loadFrame }).handlers)
    const { readings } = (await (await get(`/observations/${seededId(5)}`)).json()) as Observation

    for (const ms of new Set(readings.flatMap((r) => r.locations.map((place) => place.frame_ms!)))) {
      const response = await fetch(appUrl(`/api/v1/observations/${seededId(5)}/frames/${ms}?token=${SEED.memberToken}`))
      expect(response.headers.get('Content-Type')).toBe('image/jpeg')
      const { width, height } = jpegSize(new Uint8Array(await response.arrayBuffer()))
      for (const { bbox } of readings.flatMap((r) => r.locations).filter((place) => place.frame_ms === ms)) {
        const [x, y, w, h] = bbox
        expect(x! + w!).toBeLessThanOrEqual(width)
        expect(y! + h!).toBeLessThanOrEqual(height)
      }
    }
  })

  test('the preview of a recording is the picture of its earliest frame with a reading, rejected ones included', async () => {
    const recording = backend.state.observations[5]!
    const preview = async () => {
      const { preview_url } = (await (await get(`/observations/${seededId(5)}`)).json()) as Observation
      expect((await list()).observations[3]).toMatchObject({ id: seededId(5), preview_url })
      return preview_url
    }
    expect(await preview()).toBe(`/api/v1/observations/${seededId(5)}/frames/2733`)
    expect((await fetch(appUrl(`${await preview()}?token=${SEED.memberToken}`))).headers.get('Content-Type')).toBe('image/jpeg')

    const inOrder = [...recording.readings].reverse()
    // Its values were read later than where it is first seen.
    inOrder[0]!.locations.unshift({ ...inOrder[0]!.locations[0]!, frame_ms: 1500, matches: false })
    inOrder[0]!.rejected = true
    recording.readings = inOrder
    expect(await preview()).toBe(`/api/v1/observations/${seededId(5)}/frames/1500`)

    // Added by hand.
    recording.readings = [{ ...inOrder[0]!, locations: [] }]
    expect(await preview()).toBeNull()
    recording.readings = []
    expect(await preview()).toBeNull()
  })

  test('screenshots have no preview', async () => {
    const screenshots = (await list()).observations.filter((o) => o.kind === 'image')
    expect(screenshots.map((o) => o.preview_url)).toEqual(Array(SEEDED_IDS.length - 1).fill(null))
  })

  test('there are only pictures of the frames that readings have a place in, for the alliance', async () => {
    const path = (index: number, ms: string) => `/observations/${seededId(index)}/frames/${ms}`
    expect((await get(path(5, '2733'))).status).toBe(200)
    expect((await get(path(5, '2734'))).status).toBe(404)
    expect((await get(path(5, 'first'))).status).toBe(400)
    expect((await get(path(0, '2733'))).status).toBe(404)
    expect((await get(path(5, '2733'), SEED.secondMemberToken)).status).toBe(404)
    expect((await fetch(appUrl(`/api/v1${path(5, '2733')}`))).status).toBe(401)
  })

  test('media answers a Range request with the bytes asked for', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    server.use(...createFakeBackend({ loadMedia: async () => bytes.buffer }).handlers)

    const response = await get(`/observations/${seededId(5)}/media`, SEED.memberToken, { headers: { Range: 'bytes=2-5' } })

    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe('bytes 2-5/10')
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([2, 3, 4, 5])
    expect((await get(`/observations/${seededId(5)}/media`, SEED.memberToken, { headers: { Range: 'bytes=20-' } })).status).toBe(416)
  })
})

describe('uploads', () => {
  /** Uploads files with XHR: the app does too, and jsdom's FormData is not the one Node's fetch knows. */
  async function upload(files: File[], token: string = SEED.memberToken) {
    const body = new FormData()
    for (const file of files) body.append('files', file)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', appUrl('/api/v1/uploads'))
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    const loaded = new Promise((resolve) => xhr.addEventListener('loadend', resolve))
    xhr.send(body)
    await loaded
    return { status: xhr.status, retryAfter: xhr.getResponseHeader('Retry-After'), body: JSON.parse(xhr.responseText) }
  }
  const accepted = async (files: File[], token?: string) => (await upload(files, token)).body as UploadResult

  const observation = async (id: string) => (await (await get(`/observations/${id}`)).json()) as Observation
  const remove = (id: string, token: string) => get(changePath(id), token, { method: 'DELETE' })

  test('new files become queued observations, covered by one edit token', async () => {
    const { status, body } = await upload([pngFile('a.png'), mp4File('b.mp4')])

    expect(status).toBe(202)
    expect(body).toEqual({
      edit_token: expect.stringMatching(/^uwe_/),
      observations: [
        { file: 'a.png', id: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/), kind: 'image', status: 'queued', duplicate: false, editable: true },
        { file: 'b.mp4', id: expect.any(String), kind: 'video', status: 'queued', duplicate: false, editable: true },
      ],
    })
    expect(await observation(body.observations[0].id)).toMatchObject({
      file_name: 'a.png',
      status: 'queued',
      uploaded_at: expect.stringMatching(/^2026-12-01T12:30:/),
      readings: [],
    })
  })

  test('a file the alliance has already is a duplicate, and needs no edit token', async () => {
    const first = await accepted([pngFile('a.png', 'same'), pngFile('copy.png', 'same')])
    const id = first.observations[0]!.id
    expect(first.observations[1]).toMatchObject({ id, duplicate: true, editable: false })

    const second = await accepted([pngFile('again.png', 'same')])
    expect(second).toEqual({ observations: [{ file: 'again.png', id, kind: 'image', status: 'queued', duplicate: true, editable: false }] })

    expect((await accepted([pngFile('a.png', 'same')], SEED.secondMemberToken)).observations[0]).toMatchObject({ duplicate: false })
  })

  test('a file that is not accepted gives its reason next to the accepted ones', async () => {
    backend.state.limits.maxFileBytes = 100
    const { status, body } = await upload([
      pngFile('a.png'),
      new File(['hello'], 'notes.png'),
      pngFile('huge.png', 'x'.repeat(100)),
      mp4File('long.mp4', 181),
      cutOffPngFile('cut.png'),
    ])

    expect(status).toBe(202)
    expect((body as UploadResult).observations.map((o) => [o.file, o.error?.type])).toEqual([
      ['a.png', undefined],
      ['notes.png', 'unsupported_media_type'],
      ['huge.png', 'file_too_large'],
      ['long.mp4', 'video_too_long'],
      ['cut.png', 'unreadable'],
    ])
  })

  test.each([
    [415, [new File(['hello'], 'a.txt')], 'unsupported_media_type'],
    [413, [pngFile('huge.png', 'x'.repeat(100))], 'file_too_large'],
    [400, [mp4File('long.mp4', 181)], 'video_too_long'],
  ])('a %i when no file is accepted, with each reason', async (status, files, type) => {
    backend.state.limits.maxFileBytes = 100
    const refused = await upload(files)
    expect(refused.status).toBe(status)
    expect(refused.body.errors).toEqual([{ pointer: '/files/0', detail: expect.stringMatching(`^${type}: .`) }])
  })

  test('a request over the size limit is a 413 without reasons, one with more than 20 files a 400', async () => {
    const many = Array.from({ length: 21 }, (_, i) => pngFile(`${i}.png`))
    expect((await upload(many)).status).toBe(400)

    backend.state.limits.maxRequestBytes = 80
    const tooLarge = await upload([pngFile('a.png'), pngFile('b.png'), pngFile('c.png')])
    expect(tooLarge.status).toBe(413)
    expect(tooLarge.body.errors).toBeUndefined()
  })

  test('an upload that would exceed the queue cap is a 429, and nothing of it is stored', async () => {
    backend.state.limits.queuePerAlliance = 2
    await upload([pngFile('a.png')])

    const refused = await upload([pngFile('b.png'), pngFile('c.png')])
    expect(refused).toMatchObject({ status: 429, retryAfter: '30', body: { type: '/problems/queue-full', detail: expect.stringContaining('at most 2 files') } })
    expect((await (await get('/observations')).json()).observations).toHaveLength(SEEDED_IDS.length + 1)

    expect((await upload([pngFile('b.png'), pngFile('a.png')])).status).toBe(202)
    expect((await upload([pngFile('a.png')])).status).toBe(429)
  })

  test('an upload is read as time passes: queued, processing, then done with its prices', async () => {
    const [first, second] = (await accepted([pngFile('a.png'), pngFile('b.png')], SEED.secondMemberToken)).observations
    const status = async (id: string) => ((await (await get(`/observations/${id}`, SEED.secondMemberToken)).json()) as Observation).status

    expect([await status(first!.id!), await status(second!.id!)]).toEqual(['queued', 'queued'])
    backend.clock.advance(3_000)
    expect([await status(first!.id!), await status(second!.id!)]).toEqual(['processing', 'queued'])
    backend.clock.advance(4_000)
    expect([await status(first!.id!), await status(second!.id!)]).toEqual(['done', 'processing'])
    const list = (await (await get('/prices', SEED.secondMemberToken)).json()) as PriceList
    expect(list.prices.length).toBeGreaterThan(0)
  })

  test('a file with "fail" in its name fails with an error', async () => {
    const id = (await accepted([pngFile('fail.png')])).observations[0]!.id!
    backend.clock.advance(10_000)
    expect(await observation(id)).toMatchObject({ status: 'failed', error: "The file can't be read as an image.", readings: [] })
  })

  test('the list filters by id, and leaves unknown ones out', async () => {
    const page = (await (await get(`/observations?id=${seededId(0)}&id=${seededId(3)}&id=01JF0000000000000000000000`)).json()) as ObservationList
    expect(page.observations.map((o) => o.id)).toEqual([seededId(3), seededId(0)])
    expect((await get(`/observations?${'id=01JF0000000000000000000000&'.repeat(201)}`)).status).toBe(400)
    expect((await get('/observations?id=x')).status).toBe(400)
  })

  test('an observation is deleted with the admin token, or the edit token that covers it', async () => {
    const first = await accepted([pngFile('a.png'), pngFile('b.png')])
    const other = await accepted([pngFile('c.png')])
    const [a, b] = first.observations.map((o) => o.id!)

    expect((await remove(a!, SEED.memberToken)).status).toBe(403)
    expect((await remove(a!, other.edit_token!)).status).toBe(403)
    expect((await remove(a!, first.edit_token!)).status).toBe(204)
    expect((await get(`/observations/${a}`)).status).toBe(404)
    expect((await remove(a!, first.edit_token!)).status).toBe(404)
    expect((await remove(b!, SEED.adminToken)).status).toBe(204)
    // Nothing is left that the token covers.
    expect((await remove(b!, first.edit_token!)).status).toBe(401)
  })

  test('the media of an upload is the uploaded file', async () => {
    const file = pngFile('a.png')
    const id = (await accepted([file])).observations[0]!.id!
    const response = await get(`/observations/${id}/media`)
    expect(response.headers.get('Content-Type')).toBe('image/png')
    expect((await response.arrayBuffer()).byteLength).toBe(file.size)
  })
})

describe('uploads in chunks', () => {
  const start = (body: unknown, token?: string) => get('/uploads/chunked', token, { method: 'POST', body: JSON.stringify(body) })
  const started = async (file: File) => (await (await start({ file: file.name, size: file.size })).json()) as ChunkedUpload
  const complete = (id: string, token?: string) => get(`/uploads/chunked/${id}/complete`, token, { method: 'POST' })
  const discard = (id: string, token?: string) => get(`/uploads/chunked/${id}`, token, { method: 'DELETE' })
  /** Sends the bytes of a file from `from` to `to` as a chunk. */
  const send = async (id: string, number: number, file: File, from: number, to?: number, token?: string) =>
    get(`/uploads/chunked/${id}/chunks/${number}`, token, { method: 'PUT', body: (await file.arrayBuffer()).slice(from, to) })

  beforeEach(() => {
    backend.state.limits.chunkBytes = 40
  })

  test('a file becomes one observation, uploaded when it was started', async () => {
    const file = mp4File('a.mp4') // 57 bytes
    const upload = await started(file)
    expect(upload).toEqual({ id: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/), chunk_size: 40, chunks: 2 })
    backend.clock.advance(60_000)

    expect((await send(upload.id, 2, file, 40)).status).toBe(204)
    const early = await complete(upload.id)
    expect(early.status).toBe(409)
    expect(((await early.json()) as Problem).errors).toEqual([{ pointer: '/chunks/1', detail: expect.any(String) }])
    // Again and by another token of the alliance.
    expect((await send(upload.id, 1, file, 0, 40)).status).toBe(204)
    expect((await send(upload.id, 1, file, 0, 40, SEED.adminToken)).status).toBe(204)

    const answer = await complete(upload.id)
    expect(answer.status).toBe(202)
    const { edit_token, observations } = (await answer.json()) as UploadResult
    expect(edit_token).toMatch(/^uwe_/)
    expect(observations).toEqual([{ file: 'a.mp4', id: expect.any(String), kind: 'video', status: 'queued', duplicate: false, editable: true }])
    const path = `/observations/${observations[0]!.id}`
    expect(await (await get(path)).json()).toMatchObject({ uploaded_at: expect.stringMatching(/^2026-12-01T12:30:/) })
    expect(new Uint8Array(await (await get(`${path}/media`)).arrayBuffer())).toEqual(new Uint8Array(await file.arrayBuffer()))
  })

  test('completing can be repeated until the upload expires, each time with a new edit token', async () => {
    Object.assign(backend.state.limits, { unfinishedPerAlliance: 1, queuePerAlliance: 1 })
    const file = mp4File('a.mp4')
    const { id } = await started(file)
    await send(id, 1, file, 0, 40)
    await send(id, 2, file, 40)
    const completed = async () => (await (await complete(id)).json()) as UploadResult
    const first = await completed()

    const again = await completed()

    expect(again.observations).toEqual(first.observations)
    const remove = async (token: string) => (await get(changePath(first.observations[0]!.id), token, { method: 'DELETE' })).status
    expect(await remove(first.edit_token!)).toBe(401)
    // It isn't unfinished any more.
    expect((await send(id, 1, file, 0, 40)).status).toBe(404)
    backend.state.limits.queuePerAlliance = 30
    expect((await start({ file: 'a', size: 5 })).status).toBe(201)

    backend.clock.advance(29 * 60_000)
    const last = await completed()
    expect(last.observations).toEqual([{ ...first.observations[0], status: 'done' }])
    backend.clock.advance(60_000)
    expect((await complete(id)).status).toBe(404)
    expect((await discard(id)).status).toBe(404)
    expect(await remove(last.edit_token!)).toBe(204)
  })

  test('discarding an accepted upload deletes its observation', async () => {
    const file = pngFile('a')
    const { id } = await started(file)
    await send(id, 1, file, 0)
    const { observations } = (await (await complete(id)).json()) as UploadResult
    expect((await discard(id, SEED.secondMemberToken)).status).toBe(404)
    expect((await discard(id)).status).toBe(204)
    expect((await get(`/observations/${observations[0]!.id}`)).status).toBe(404)
    expect((await complete(id)).status).toBe(404)
  })

  test('completing gets a 404 once the observation was deleted', async () => {
    const file = pngFile('a')
    const { id } = await started(file)
    await send(id, 1, file, 0)
    const { edit_token, observations } = (await (await complete(id)).json()) as UploadResult
    expect((await get(changePath(observations[0]!.id), edit_token, { method: 'DELETE' })).status).toBe(204)
    expect((await complete(id)).status).toBe(404)
  })

  test('a chunk of another size or number is a 400, another alliance gets a 404, an edit token a 403', async () => {
    const file = mp4File('a.mp4')
    const { id } = await started(file)
    expect((await send(id, 1, file, 0, 39)).status).toBe(400)
    expect((await send(id, 2, file, 0, 40)).status).toBe(400)
    expect((await send(id, 3, file, 40)).status).toBe(400)
    expect((await send(id, 1, file, 0, 40, SEED.secondMemberToken)).status).toBe(404)
    expect((await complete(id, SEED.secondMemberToken)).status).toBe(404)
    expect((await complete('01JF0000000000000000000000')).status).toBe(404)
    backend.state.tokens.set('uwe_x', { allianceId: SEED.alliance.id, role: 'edit', covers: [] })
    expect((await complete(id, 'uwe_x')).status).toBe(403)
  })

  test('a file may have 500 MB by default', async () => {
    expect((await start({ file: 'a.mp4', size: 500_000_000 })).status).toBe(201)
    expect((await start({ file: 'a.mp4', size: 500_000_001 })).status).toBe(413)
  })

  test('is refused at the start when the file is too large, or the queue is full', async () => {
    backend.state.limits.maxFileBytes = 100
    expect((await start({ file: 'a.mp4', size: 101 })).status).toBe(413)
    expect((await start({ file: 'a.mp4' })).status).toBe(400)
    backend.state.limits.queuePerAlliance = 0
    const full = await start({ file: 'a.mp4', size: 100 })
    expect([full.status, full.headers.get('Retry-After')]).toEqual([429, '30'])
  })

  test('keeps the chunks when the queue is full at the end, and not when the file is refused', async () => {
    const send1 = async (file: File) => {
      const { id } = await started(file)
      await send(id, 1, file, 0)
      return id
    }
    const png = await send1(pngFile('a')) // 34 bytes
    const text = await send1(new File(['hello'], 'a.mp4'))
    backend.state.limits.queuePerAlliance = 0
    expect((await complete(png)).status).toBe(429)
    backend.state.limits.queuePerAlliance = 30
    expect((await complete(png)).status).toBe(202)
    const refused = await complete(text)
    expect(refused.status).toBe(415)
    expect(((await refused.json()) as Problem).errors).toEqual([{ pointer: '/files/0', detail: expect.stringMatching(/^unsupported_media_type: ./) }])
    expect((await complete(text)).status).toBe(404)
  })

  test('limits the unfinished uploads of an alliance and of the server, apart from the queue caps', async () => {
    Object.assign(backend.state.limits, { unfinishedPerAlliance: 2, unfinishedTotal: 3 })
    const file = pngFile('a')
    const refused = async (token?: string) => {
      const answer = await start({ file: 'a', size: file.size }, token)
      expect([answer.status, answer.headers.get('Retry-After')]).toEqual([429, '60'])
      const problem = (await answer.json()) as Problem
      expect(problem.type).toBe('/problems/queue-full')
      return problem.detail
    }
    const { id } = await started(file)
    await started(file)
    expect(await refused()).toContain('at most 2 ')
    expect((await start({ file: 'a', size: 5 }, SEED.secondMemberToken)).status).toBe(201)
    expect(await refused(SEED.secondMemberToken)).toMatch(/^Server busy\D*$/)

    // They don't take room in the queue, and a finished one makes room.
    backend.state.limits.queuePerAlliance = 1
    await send(id, 1, file, 0)
    expect((await complete(id)).status).toBe(202)
    backend.state.limits.queuePerAlliance = 30
    expect((await start({ file: 'a', size: 5 })).status).toBe(201)
  })

  test('an unfinished upload expires 30 minutes after its last chunk, or after its start', async () => {
    const MINUTE = 60_000
    backend.state.limits.unfinishedPerAlliance = 2
    const file = mp4File('a.mp4')
    const idle = await started(file)
    const active = await started(file)
    backend.clock.advance(29 * MINUTE)
    expect((await send(active.id, 1, file, 0, 40)).status).toBe(204)
    backend.clock.advance(MINUTE)

    expect((await send(idle.id, 1, file, 0, 40)).status).toBe(404)
    expect((await complete(idle.id)).status).toBe(404)
    expect((await discard(idle.id)).status).toBe(404)
    expect((await start({ file: 'a', size: 5 })).status).toBe(201)
    backend.clock.advance(28 * MINUTE)
    expect((await complete(active.id)).status).toBe(409)
    backend.clock.advance(MINUTE)
    expect((await complete(active.id)).status).toBe(404)
  })

  test('a discarded upload is gone and frees its place, and only its own alliance can do it', async () => {
    backend.state.limits.unfinishedPerAlliance = 1
    const { id } = await started(pngFile('a'))
    expect((await discard(id, SEED.secondAdminToken)).status).toBe(404)
    backend.state.tokens.set('uwe_x', { allianceId: SEED.alliance.id, role: 'edit', covers: [] })
    expect((await discard(id, 'uwe_x')).status).toBe(403)

    expect((await discard(id)).status).toBe(204)

    expect((await discard(id)).status).toBe(404)
    expect((await complete(id)).status).toBe(404)
    expect((await start({ file: 'a', size: 5 })).status).toBe(201)
  })

  test('go with a deleted alliance, and go on with its new links', async () => {
    backend.state.limits.unfinishedTotal = 1
    const file = pngFile('a')
    const { id } = await started(file)
    const links = (await (await get('/alliances/links:rotate', SEED.adminToken, { method: 'POST' })).json()) as AllianceLinks
    const [member, admin] = [links.member_url, links.admin_url].map((url) => url.split('#')[1]!)
    expect((await send(id, 1, file, 0, undefined, member)).status).toBe(204)
    expect((await start({ file: 'a', size: 5 }, SEED.secondMemberToken)).status).toBe(429)

    expect((await get('/alliances', admin, { method: 'DELETE' })).status).toBe(204)

    expect((await start({ file: 'a', size: 5 }, SEED.secondMemberToken)).status).toBe(201)
  })
})

describe('editing an observation', () => {
  const EDIT_TOKEN = 'uwe_first'
  beforeEach(() => {
    backend.state.tokens.set(EDIT_TOKEN, { allianceId: SEED.alliance.id, role: 'edit', covers: [seededId(0)] })
  })
  const patch = (body: unknown, { token = EDIT_TOKEN, id = seededId(0) } = {}) =>
    get(changePath(id), token, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  const edited = async (...args: Parameters<typeof patch>) => {
    const response = await patch(...args)
    expect(response.status).toBe(200)
    return (await response.json()) as Observation
  }
  const reading = ({ readings }: Observation, id: string) => readings.find((r) => r.id === id)

  test('one request updates, deletes and adds readings', async () => {
    const now = await edited({
      readings: [
        { id: 'r_01', price: 1200, price_pct: 100, stock: null },
        { id: 'r_02', delete: true },
        { city: 'Boston', item: 'Tin', price: 350, price_pct: 100 },
      ],
    })

    // What the OCR read stays.
    expect(reading(now, 'r_01')).toMatchObject({
      price: { value: 1200, raw: ' 1222 (102%)', confidence: expect.any(Number), engine: 'tessdata_fast' },
      stock: { value: null, raw: '598' },
      status: 'current',
      edited_by: 'uploader',
      edited_at: expect.stringMatching(/^2026-12-01T12:30:/),
    })
    expect(reading(now, 'r_02')).toBeUndefined()
    expect(now.readings.at(-1)).toMatchObject({
      id: 'a_01',
      city: { value: 'Boston', raw: null },
      price: { value: 350, raw: null, confidence: null, engine: null },
      stock: null,
      locations: [],
      screen: null,
      status: 'current',
      edited_by: 'uploader',
    })
    expect(now).toMatchObject({ edited_by: 'uploader', summary: { readings: 12 } })
    expect(await (await get(`/observations/${seededId(0)}`)).json()).toEqual(now)
  })

  test('IDs of added readings are not given out again', async () => {
    const tin = { city: 'Boston', item: 'Tin', price: 350, price_pct: 100 }
    await edited({ readings: [tin] })
    const now = await edited({ readings: [{ id: 'a_01', delete: true }, tin] })
    expect(now.readings.at(-1)!.id).toBe('a_02')
  })

  test('a rejected reading that becomes valid counts', async () => {
    const now = await edited({ readings: [{ id: 'r_13', price: 350, price_pct: 100 }] }, { token: SEED.adminToken, id: seededId(1) })
    expect(reading(now, 'r_13')).toMatchObject({ status: 'current', reason: null, edited_by: 'admin', stock: null })
  })

  test('a new capture time moves the readings into another cycle', async () => {
    const now = await edited({ captured_at: '2026-12-01T10:59:00Z' })
    expect(now).toMatchObject({ current_cycle: false })
    expect(Date.parse(now.captured_at)).toBe(Date.parse('2026-12-01T10:59:00Z'))
    expect(reading(now, 'r_01')!.status).toBe('expired')
  })

  test('only the admin token and the edit token that covers it may edit', async () => {
    const change = { readings: [{ id: 'r_01', stock: 7 }] }
    expect((await patch(change, { token: SEED.memberToken })).status).toBe(403)
    expect((await patch(change, { id: seededId(1) })).status).toBe(403)
    expect((await patch(change, { token: SEED.secondAdminToken })).status).toBe(404)
  })

  test('a change and a deletion need the newest version, which goes up with every change', async () => {
    const at = (version: string, method: string) =>
      get(`/observations/${seededId(0)}${version}`, EDIT_TOKEN, { method, body: method === 'PATCH' ? JSON.stringify({ readings: [{ id: 'r_01', stock: 7 }] }) : undefined })
    const { version } = await edited({ readings: [{ id: 'r_01', stock: 5 }] })

    for (const method of ['PATCH', 'DELETE']) {
      const outdated = await at(`?version=${version - 1}`, method)
      expect(outdated.status).toBe(409)
      expect(await outdated.json()).toMatchObject({ type: '/problems/outdated-version' })
      expect((await at('', method)).status).toBe(400)
    }

    expect((await (await at(`?version=${version}`, 'PATCH')).json()).version).toBe(version + 1)
    expect((await at(`?version=${version + 1}`, 'DELETE')).status).toBe(204)
  })

  test.each(['queued', 'processing'] as const)('while it is %s, it is a 409', async (status) => {
    backend.state.observations[0]!.status = status
    const response = await patch({ readings: [{ id: 'r_01', stock: 7 }] })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ type: '/problems/conflict' })
  })

  const good = { id: 'r_03', stock: 7 }
  test.each([
    ['a price that is not the percentage of the base price', { readings: [{ id: 'r_01', price: 1300 }] }, '/readings/0/price'],
    ['a percentage that does not fit the price', { readings: [good, { id: 'r_01', price_pct: 90 }] }, '/readings/1/price_pct'],
    ['an implausible percentage', { readings: [{ id: 'r_01', price: 1440, price_pct: 120 }] }, '/readings/0/price_pct'],
    ['a price of 0', { readings: [{ id: 'r_01', price: 0 }] }, '/readings/0/price'],
    ['an implausible stock', { readings: [{ id: 'r_01', stock: 100_000 }] }, '/readings/0/stock'],
    ['an unknown city', { readings: [{ id: 'r_01', city: 'Atlantis' }] }, '/readings/0/city'],
    ['an unknown good', { readings: [{ city: 'Boston', item: 'Spice', price: 1, price_pct: 100 }] }, '/readings/0/item'],
    ['an unknown reading', { readings: [{ id: 'r_99', delete: true }] }, '/readings/0/id'],
    ['a reading changed twice', { readings: [good, { id: 'r_03', delete: true }] }, '/readings/1/id'],
    ['a capture time after the upload', { captured_at: '2026-12-01T12:31:00Z', readings: [good] }, '/captured_at'],
  ])('%s is a 422 with a pointer, and changes nothing', async (_, change, pointer) => {
    const before = await (await get(`/observations/${seededId(0)}`)).json()
    const response = await patch(change)
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ type: '/problems/validation', errors: [{ pointer, detail: expect.any(String) }] })
    expect(await (await get(`/observations/${seededId(0)}`)).json()).toEqual(before)
  })

  // As on the server: 812 is exactly 101.5 % of the base price 800.
  test.each([
    [100, 422],
    [101, 200],
    [102, 200],
    [103, 422],
  ])('Porcelain at 812 with the percentage %i is a %i', async (price_pct, status) => {
    const response = await patch({ readings: [{ city: 'Boston', item: 'Porcelain', price: 812, price_pct }] })
    expect(response.status).toBe(status)
  })

  test('a reading that still lacks a value is a 422 there', async () => {
    const response = await patch({ readings: [{ id: 'r_13', stock: 4 }] }, { token: SEED.adminToken, id: seededId(1) })
    expect(((await response.json()) as { errors: unknown[] }).errors).toEqual([
      { pointer: '/readings/0/price', detail: 'The reading has no price.' },
      { pointer: '/readings/0/price_pct', detail: 'The reading has no percentage.' },
    ])
  })

  test.each([
    ['nothing', {}, ''],
    ['no readings', { readings: [] }, '/readings'],
    ['only an ID', { readings: [{ id: 'r_01' }] }, '/readings/0'],
    ['delete: false', { readings: [{ id: 'r_01', delete: false }] }, '/readings/0/delete'],
    ['delete with a field', { readings: [{ id: 'r_01', delete: true, price: 1 }] }, '/readings/0/price'],
    ['an unknown field', { readings: [{ id: 'r_01', weight: 50 }] }, '/readings/0/weight'],
    ['an addition without a price', { readings: [{ city: 'Boston', item: 'Tin', price_pct: 100 }] }, '/readings/0/price'],
    ['a price as text', { readings: [{ id: 'r_01', price: '412' }] }, '/readings/0/price'],
    ['a price of null', { readings: [{ id: 'r_01', price: null }] }, '/readings/0/price'],
  ])('a change with %s is a 400 with a pointer', async (_, change, pointer) => {
    const response = await patch(change)
    expect(response.status).toBe(400)
    expect(((await response.json()) as { errors: { pointer: string }[] }).errors[0]!.pointer).toBe(pointer)
  })
})

describe('routes', () => {
  const routes = async (query: string) => (await (await get(`/routes?${query}`)).json()) as RouteList

  /** Tea Leaves weigh 37 a unit, Tobacco 50 and Dye 20. */
  const twoCities = () =>
    setMarket(backend, {
      Lisbon: { 'Tea Leaves': [400, 10], Tobacco: [400, 1000], Dye: [300, 5] },
      Boston: { 'Tea Leaves': [500, 10], Tobacco: [500, 0], Dye: [200, null] },
    })

  test('fill the hold with the best gain per weight, limited by the stock, and never with a good of unknown stock', async () => {
    twoCities()
    expect(await routes('capacity=1000')).toEqual({
      valid_until: '2026-12-01T14:00:00.000Z',
      searched_legs: 1,
      routes: [
        {
          rank: 1,
          net_gain: 2200,
          gain_per_capacity: 2.2,
          stops: [
            {
              city: 'Lisbon',
              sell: [],
              buy: [
                { item: 'Tea Leaves', quantity: 10, price: 400, amount: 4000 },
                { item: 'Tobacco', quantity: 12, price: 400, amount: 4800 },
              ],
            },
            {
              city: 'Boston',
              sell: [
                { item: 'Tea Leaves', quantity: 10, price: 500, amount: 5000 },
                { item: 'Tobacco', quantity: 12, price: 500, amount: 6000 },
              ],
              buy: [],
            },
          ],
          warnings: [],
        },
      ],
    })
  })

  test('list purchases in the order the hold was filled: best gain per weight first, ties by name', async () => {
    // Gold gains the most per unit, but little for its weight. Dye, Peanuts and Tin gain the same per weight, and Tin
    // the most per unit of them.
    setMarket(backend, {
      Lisbon: { Gold: [900, 1000], Tin: [350, 8], Peanuts: [110, 20], Meat: [90, 1000], Dye: [300, 10], Fish: [70, 40] },
      Boston: { Gold: [1000, 0], Tin: [400, 0], Peanuts: [130, 0], Meat: [96, 0], Dye: [340, 0], Fish: [85, 0] },
    })
    const [best] = (await routes('capacity=1000&from=Lisbon')).routes
    // Gain / weight; what limits it, and the hold left after it.
    expect(best!.stops[0]!.buy.map((t) => [t.item, t.quantity])).toEqual([
      ['Fish', 40], // 15 / 5 = 3; stock, 800
      ['Dye', 10], // 40 / 20 = 2; stock, 600
      ['Peanuts', 20], // 20 / 10 = 2; stock, 400
      ['Tin', 8], // 50 / 25 = 2; stock, 200
      ['Gold', 2], // 100 / 75 = 1.33; hold, 50
      ['Meat', 8], // 6 / 6 = 1; hold, 2
    ])
  })

  test('with stock=ignore buy as much as fits, also of sold-out goods, but still none of unknown stock', async () => {
    setMarket(backend, { Lisbon: { 'Tea Leaves': [400, 0], Dye: [300, 1] }, Boston: { 'Tea Leaves': [500, 10], Dye: [200, null] } })
    expect((await routes('capacity=1000')).routes).toEqual([])
    expect((await routes('capacity=1000&stock=current')).routes).toEqual([])
    const [route, ...others] = (await routes('capacity=1000&stock=ignore')).routes
    expect(route).toMatchObject({ net_gain: 2700, stops: [{ city: 'Lisbon', buy: [{ item: 'Tea Leaves', quantity: 27 }] }, { city: 'Boston' }] })
    expect(others).toEqual([])
  })

  test('with stock=current buy on a repeat visit only what the route left of the stock', async () => {
    // Lisbon has 30 Tobacco, of which 20 fit; Fish weigh 5 a unit.
    setMarket(backend, {
      Lisbon: { Tobacco: [400, 30], Fish: [80, 1000] },
      Boston: { Tobacco: [500, 1000], Fish: [60, 1000] },
    })
    const tobacco = (quantity: number) => [{ item: 'Tobacco', quantity, price: 400, amount: quantity * 400 }]
    const { routes: found, searched_legs } = await routes('capacity=1000&from=Lisbon&legs=3')
    // The fake has no time limit: it searches every sailing asked for.
    expect(searched_legs).toBe(3)
    const [best] = found
    expect(best).toMatchObject({ net_gain: 2000 + 4000 + 1000 })
    expect(best!.stops.map((s) => [s.city, s.buy])).toEqual([
      ['Lisbon', tobacco(20)],
      ['Boston', [{ item: 'Fish', quantity: 200, price: 60, amount: 12000 }]],
      ['Lisbon', tobacco(10)],
      ['Boston', []],
    ])
  })

  test('with stock=restock buy up to the highest stock this cycle at every visit, but none of a highest stock of 0 or of unknown stock', async () => {
    // Lisbon had 12 Tobacco this cycle, 2 now; it never had Tea Leaves. Fish weigh 5 a unit.
    setMarket(backend, {
      Lisbon: { Tobacco: [400, 2, 100, 12], 'Tea Leaves': [400, 0], Dye: [300, null], Fish: [80, 1000] },
      Boston: { Tobacco: [500, 0], 'Tea Leaves': [500, 10], Dye: [400, 1000], Fish: [60, 1000] },
    })
    const tobacco = (quantity: number) => [{ item: 'Tobacco', quantity, price: 400, amount: quantity * 400 }]
    expect((await routes('capacity=1000&from=Lisbon')).routes).toEqual([
      expect.objectContaining({ net_gain: 200, stops: [{ city: 'Lisbon', sell: [], buy: tobacco(2) }, expect.objectContaining({ city: 'Boston' })] }),
    ])
    expect((await routes('capacity=1000&from=Lisbon&stock=restock')).routes).toEqual([
      expect.objectContaining({ net_gain: 1200, stops: [{ city: 'Lisbon', sell: [], buy: tobacco(12) }, expect.objectContaining({ city: 'Boston' })] }),
    ])
    // Back in Lisbon, the route buys 12 Tobacco again.
    const [best] = (await routes('capacity=1000&from=Lisbon&legs=3&stock=restock')).routes
    expect(best).toMatchObject({ net_gain: 1200 + 200 * 20 + 1200 })
    expect(best!.stops.map((s) => [s.city, s.buy])).toEqual([
      ['Lisbon', tobacco(12)],
      ['Boston', [{ item: 'Fish', quantity: 200, price: 60, amount: 12000 }]],
      ['Lisbon', tobacco(12)],
      ['Boston', []],
    ])
  })

  test('from a city sell the goods on board there or on the way, at their full price', async () => {
    setMarket(backend, { Lisbon: { Tobacco: [400, 1000] }, Boston: { Tobacco: [500, 0], Dye: [200, null] } })
    const { routes: found } = await routes('capacity=1000&from=Lisbon&items=Dye:40')
    // The Dye takes 800 of the hold until it is sold in Boston.
    expect(found).toEqual([
      expect.objectContaining({
        net_gain: 4 * 100 + 40 * 200,
        stops: [
          { city: 'Lisbon', sell: [], buy: [{ item: 'Tobacco', quantity: 4, price: 400, amount: 1600 }] },
          {
            city: 'Boston',
            sell: [
              { item: 'Tobacco', quantity: 4, price: 500, amount: 2000 },
              { item: 'Dye', quantity: 40, price: 200, amount: 8000 },
            ],
            buy: [],
          },
        ],
      }),
    ])
  })

  test('are ranked by net gain, at most `limit`, 10 by default, with at most `legs` sailings', async () => {
    const { routes: found } = await routes('capacity=50000&legs=3')
    expect(found.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const gains = found.map((r) => r.net_gain)
    expect(gains).toEqual([...gains].sort((a, b) => b - a))
    expect(Math.max(...found.map((r) => r.stops.length))).toBe(4)
    for (const { stops } of found) {
      expect(stops[0]!.sell).toEqual([])
      expect(stops.at(-1)!.buy).toEqual([])
    }
    const more = (await routes('capacity=50000&legs=3&limit=50')).routes
    expect(more).toHaveLength(50)
    expect(more.slice(0, 10)).toEqual(found)
  })

  test('sail up to 10 times', async () => {
    const { routes: found } = await routes('capacity=50000&legs=10')
    expect(Math.max(...found.map((r) => r.stops.length))).toBe(11)
  })

  test('warn about disputed prices', async () => {
    const { routes: found } = await routes('capacity=5000000&from=Basrah&limit=50')
    const toBoston = found.find((r) => r.stops[1]!.city === 'Boston')!
    expect(toBoston.stops[1]!.sell).toContainEqual({ item: 'Pearls', quantity: 7465, price: 813, amount: 6_069_045 })
    expect(toBoston.warnings).toEqual(['Price for Pearls in Boston has conflicting readings'])
  })

  test.each([
    ['', 400],
    ['capacity=0', 400],
    ['capacity=1.5', 400],
    ['capacity=100&legs=0', 400],
    ['capacity=100&legs=10', 200],
    ['capacity=100&legs=11', 400],
    ['capacity=100&limit=51', 400],
    ['capacity=100&from=Atlantis', 400],
    ['capacity=100&stock=maybe', 400],
    ['capacity=100&stock=', 400],
    ['capacity=100&use_stock=maybe', 200],
    ['capacity=100&stock=ignore', 200],
    ['capacity=100&stock=current', 200],
    ['capacity=100&stock=restock', 200],
    ['capacity=100&items=Moonstone:1', 400],
    ['capacity=100&items=Dye', 400],
    ['capacity=100&items=Dye:-1', 400],
    ['capacity=100&items=Dye:5', 200],
    ['capacity=100&items=Dye:6', 422],
    ['capacity=100&items=Dye:3&items=Dye:3', 422],
    [`capacity=100&${['Agate', 'Alcohol', 'Bananas', 'Carpets', 'Diamonds', 'Dye', 'Fish', 'Gold', 'Meat'].map((i) => `items=${i}:0`).join('&')}`, 200],
    [`capacity=1000&${['Agate', 'Alcohol', 'Bananas', 'Carpets', 'Diamonds', 'Dye', 'Fish', 'Gold', 'Meat'].map((i) => `items=${i}:1`).join('&')}`, 422],
  ])('%s: %i', async (query, status) => {
    const response = await get(`/routes?${query}`)
    expect(response.status).toBe(status)
    if (status !== 200) expect(await response.json()).toMatchObject({ type: status === 422 ? '/problems/validation' : '/problems/bad-request', detail: expect.any(String) })
  })
})

test('XHR requests are answered too', async () => {
  const xhr = new XMLHttpRequest()
  xhr.open('GET', appUrl('/api/v1/alliances'))
  xhr.setRequestHeader('Authorization', `Bearer ${SEED.adminToken}`)
  const loaded = new Promise((resolve) => xhr.addEventListener('loadend', resolve))
  xhr.send()
  await loaded
  expect(xhr.status).toBe(200)
  expect(JSON.parse(xhr.responseText)).toMatchObject({ role: 'admin' })
})

test('unknown API paths are a problem+json 404', async () => {
  const response = await get('/nothing-here')
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ type: '/problems/not-found' })
})

function seededId(index: number): string {
  return SEED_MEDIA[index]!.id
}
