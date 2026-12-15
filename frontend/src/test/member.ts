import { SEED } from '../fake/seed'
import { renderApp } from './renderApp'
import { storeAlliances } from './storedAlliances'

/** The seeded alliance as a member's device stores it. */
export const NORTHERN = { allianceId: SEED.alliance.id, name: SEED.alliance.name, role: 'member', token: SEED.memberToken, invalid: false } as const

/** Opens a page as a member who has been here before. */
export function openAsMember(url: string, options?: Parameters<typeof renderApp>[1]) {
  storeAlliances(NORTHERN)
  return renderApp(url, options)
}
