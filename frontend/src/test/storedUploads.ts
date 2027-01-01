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

const allListRequests = (requests: Request[]) => requests.filter((r) => new URL(r.url).pathname === '/api/v1/observations')
/** Whether a request is for the uploads that need a review. The uploads page sends one by itself, for the number on their tab. */
export const isForReview = (request: Request) => new URL(request.url).searchParams.has('needs_review')

/** The requests for a list of uploads, without those for the ones that need a review. */
export const listRequests = (requests: Request[]) => allListRequests(requests).filter((r) => !isForReview(r))
/** The requests for the uploads that need a review. */
export const reviewRequests = (requests: Request[]) => allListRequests(requests).filter(isForReview)
