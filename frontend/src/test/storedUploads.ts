import { SEED } from '../fake/seed'

/** Puts uploads into local storage, as earlier upload requests left them. They are of the first seeded alliance unless told otherwise. */
export const storeUploads = (...entries: { token: string | null; ids: string[]; editable?: boolean; allianceId?: string }[]) =>
  localStorage.setItem(
    'uw.editTokens',
    JSON.stringify(
      entries.map(({ token, ids, editable = true, allianceId = SEED.alliance.id }) => ({
        allianceId,
        token,
        observations: ids.map((id) => ({ id, editable })),
      })),
    ),
  )

/** The requests for a list of uploads. */
export const listRequests = (requests: Request[]) => requests.filter((r) => new URL(r.url).pathname === '/api/v1/observations')
