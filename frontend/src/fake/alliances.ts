// Creating an alliance on the fake backend, with the server's limit per hour.
// Everyone who calls the fake counts as the same client.
import type { AllianceCreated } from '../api/types'
import { linkToken, ulid } from './ids'
import type { State } from './state'

const HOUR_MS = 3_600_000
const MAX_NAME = 64

type CreateAnswer =
  | { status: 201; alliance: AllianceCreated }
  | { status: 400; type: string; detail: string }
  | { status: 422; type: string; detail: string; errors: { pointer: string; detail: string }[] }
  | { status: 429; type: string; detail: string; retryAfter: number }

/** Creates an alliance from the body of a request. `origin` is where its links lead. */
export function createAlliance(state: State, body: unknown, origin: string, now: Date): CreateAnswer {
  const name = (body as { name?: unknown } | null)?.name
  if (typeof name !== 'string') return { status: 400, type: 'bad-request', detail: 'The request needs a JSON body with a name.' }
  if (name.trim() === '' || [...name].length > MAX_NAME) {
    const errors = [{ pointer: '/name', detail: `must be 1 to ${MAX_NAME} characters and not blank` }]
    return { status: 422, type: 'validation', detail: 'The alliance name is invalid.', errors }
  }

  state.creations = state.creations.filter((at) => at + HOUR_MS > now.getTime())
  if (state.creations.length >= state.limits.alliancesPerHour) {
    return {
      status: 429,
      type: 'too-many-requests',
      detail: 'Too many alliances were created from this address within the last hour.',
      retryAfter: Math.ceil((state.creations[0]! + HOUR_MS - now.getTime()) / 1000),
    }
  }
  state.creations.push(now.getTime())

  const alliance = { id: ulid(now), name, created_at: now.toISOString() }
  const memberToken = linkToken('uwm_')
  const adminToken = linkToken('uwa_')
  state.alliances.push(alliance)
  state.tokens.set(memberToken, { allianceId: alliance.id, role: 'member' })
  state.tokens.set(adminToken, { allianceId: alliance.id, role: 'admin' })
  return { status: 201, alliance: { ...alliance, member_url: `${origin}/#${memberToken}`, admin_url: `${origin}/#${adminToken}` } }
}
