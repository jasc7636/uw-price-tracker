import { SEED } from '../fake/seed'
import { renderApp } from './renderApp'
import { storeAlliances } from './storedAlliances'

/** The seeded alliance as a member's device stores it. */
export const NORTHERN = { allianceId: SEED.alliance.id, name: SEED.alliance.name, role: 'member', token: SEED.memberToken, invalid: false } as const

/** The second seeded alliance, which has no uploads, as a member's device stores it. */
export const SOUTHERN = {
  allianceId: SEED.secondAlliance.id,
  name: SEED.secondAlliance.name,
  role: 'member',
  token: SEED.secondMemberToken,
  invalid: false,
} as const

/** Opens a page as a member who has been here before. */
export function openAsMember(url: string, options?: Parameters<typeof renderApp>[1]) {
  storeAlliances(NORTHERN)
  return renderApp(url, options)
}

/** Opens a page as an admin who has been here before. */
export function openAsAdmin(url: string, options?: Parameters<typeof renderApp>[1]) {
  storeAlliances({ ...NORTHERN, role: 'admin', token: SEED.adminToken })
  return renderApp(url, options)
}
