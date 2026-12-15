import { createApi, type Api } from '../api/client'
import type { TokenStore } from './tokenStore'

/** The API called with a stored alliance's token. What its answers say about stored tokens and uploads goes into the token store. */
export function createAllianceApi(token: string, tokenStore: TokenStore): Api {
  return createApi(token, {
    onUnauthorized: () => tokenStore.markInvalid(token),
    onMissing: (uploadId) => tokenStore.removeUploads([uploadId]),
  })
}
