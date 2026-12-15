// The fake backend answers over HTTP the way the API contract says, so that
// app tests can trust it. These tests talk to it only through fetch and XHR.
import { beforeEach, describe, expect, test } from 'vitest'
import type { Alliance, Observation, ObservationList, PriceList } from '../api/types'
import { server } from '../test/server'
import { appUrl } from '../test/url'
import { createFakeBackend, type FakeBackend } from './backend'
import { createClock } from './clock'
import { SEED, SEED_MEDIA } from './seed'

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
    expect(alliance.stats).toMatchObject({ observations: 6, observations_processing: 0, conflicts: 1 })
    expect(alliance.stats.prices).toBeGreaterThan(20)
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
    expect(pearls).toMatchObject({ status: 'conflict', price: expect.objectContaining({ value: 818 }) })
    expect(obs.summary.conflict).toBe(1)
  })

  const list = async (query = '') => (await (await get(`/observations${query}`)).json()) as ObservationList
  const ids = (page: ObservationList) => page.observations.map((o) => o.id)

  test('the list has every observation without its readings, newest upload first', async () => {
    const page = await list()
    expect(ids(page)).toEqual([5, 4, 3, 2, 1, 0].map(seededId))
    expect(page.next_cursor ?? null).toBeNull()
    expect(page.observations[4]).toMatchObject({ file_name: 'Screenshot_20250403-214939.png', summary: { conflict: 1 } })
    expect(page.observations[4]).not.toHaveProperty('readings')
  })

  test('the list filters by city and good', async () => {
    expect(ids(await list('?city=Boston&item=Pearls'))).toEqual([seededId(1), seededId(0)])
    expect(ids(await list('?city=Edo'))).toEqual([])
  })

  test('the list filters by cycle', async () => {
    expect(ids(await list('?cycle=current'))).toHaveLength(6)
    backend.clock.set('2026-12-01T14:00:00Z')
    expect(ids(await list('?cycle=current'))).toEqual([])
    expect(ids(await list('?cycle=all'))).toHaveLength(6)
  })

  test('the list is paged', async () => {
    const first = await list('?limit=4')
    expect(ids(first)).toEqual([5, 4, 3, 2].map(seededId))
    const second = await list(`?limit=4&cursor=${first.next_cursor}`)
    expect(ids(second)).toEqual([1, 0].map(seededId))
    expect(second.next_cursor ?? null).toBeNull()
  })

  test.each(['city=Atlantis', 'item=Moonstone', 'cycle=last', 'limit=0', 'limit=201', 'cursor=x'])('the list refuses %s', async (query) => {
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
