import { findToken } from './link'
import type { StoredAlliance, TokenStore } from './tokenStore'

/**
 * Stores an admin link the server has just issued. It exists nowhere else, so
 * a device that can't store it is no error: false, and the link has to be shown.
 */
export function storeAdminLink(
  store: TokenStore,
  { allianceId, name }: Pick<StoredAlliance, 'allianceId' | 'name'>,
  adminUrl: string,
  options: { activate: boolean },
): boolean {
  try {
    store.merge({ allianceId, name, role: 'admin', token: findToken(adminUrl)!, invalid: false }, options)
    return true
  } catch {
    return false
  }
}
