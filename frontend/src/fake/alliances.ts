// Creating an alliance on the fake backend, with the server's limit per hour,
// rotating its links, and deleting it. Everyone who calls the fake counts as
// the same client.
import type { AllianceCreated, AllianceLinks } from '../api/types'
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
  state.alliances.push(alliance)
  return { status: 201, alliance: { ...alliance, ...issueLinks(state, alliance.id, origin) } }
}

/** Gives an alliance a new member and a new admin token, and returns their links. */
function issueLinks(state: State, allianceId: string, origin: string): AllianceLinks {
  const memberToken = linkToken('uwm_')
  const adminToken = linkToken('uwa_')
  state.tokens.set(memberToken, { allianceId, role: 'member' })
  state.tokens.set(adminToken, { allianceId, role: 'admin' })
  return { member_url: `${origin}/#${memberToken}`, admin_url: `${origin}/#${adminToken}` }
}

/** Replaces the links of an alliance. Edit tokens stay. */
export function rotateLinks(state: State, allianceId: string, origin: string): AllianceLinks {
  for (const [token, principal] of state.tokens) {
    if (principal.allianceId === allianceId && principal.role !== 'edit') state.tokens.delete(token)
  }
  return issueLinks(state, allianceId, origin)
}

/** Deletes an alliance with its uploads and all its tokens. */
export function deleteAlliance(state: State, allianceId: string) {
  state.alliances = state.alliances.filter((a) => a.id !== allianceId)
  state.observations = state.observations.filter((o) => o.allianceId !== allianceId)
  state.chunkedUploads = state.chunkedUploads.filter((u) => u.allianceId !== allianceId)
  for (const [token, principal] of state.tokens) if (principal.allianceId === allianceId) state.tokens.delete(token)
}
