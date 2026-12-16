import type { StoredAlliance } from '../access/tokenStore'

/** What local storage holds about access. */
export const stored = () => ({
  alliances: JSON.parse(localStorage.getItem('uw.alliances') ?? '[]') as StoredAlliance[],
  active: localStorage.getItem('uw.activeAlliance'),
})

/** Puts alliances into local storage, as an earlier visit left them. The first one is active. */
export function storeAlliances(...alliances: StoredAlliance[]) {
  localStorage.setItem('uw.alliances', JSON.stringify(alliances))
  localStorage.setItem('uw.activeAlliance', alliances[0]!.allianceId)
}
