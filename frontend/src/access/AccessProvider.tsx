import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ApiContext } from '../api/context'
import { createAllianceApi } from './allianceApi'
import { createTokenStore, type StoredAlliance, type TokenStore } from './tokenStore'
import { useLinkFlow, type LinkFlow } from './useLinkFlow'
import { useRotation, type RotationFlow } from './useRotation'

interface Access extends LinkFlow, RotationFlow {
  /** The alliance the app works with: the active one, or null when its link doesn't work. */
  alliance: StoredAlliance | null
  /** The ID of the active alliance, whether or not its link works. */
  activeId: string | null
  /** Every alliance stored on this device. */
  alliances: StoredAlliance[]
  activate(allianceId: string): void
  forget(allianceId: string): void
  tokenStore: TokenStore
}

const AccessContext = createContext<Access | null>(null)

export function useAccess(): Access {
  const access = useContext(AccessContext)
  if (!access) throw new Error('AccessProvider missing')
  return access
}

/** Who uses the app: the stored alliances, the links opened to get in or being rotated, and the API client of the active alliance. */
export function AccessProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createTokenStore)
  const { alliances, active } = useSyncExternalStore(store.subscribe, store.read)
  const alliance = active && !active.invalid ? active : null
  const linkFlow = useLinkFlow(store)
  const rotationFlow = useRotation(store)

  const token = alliance?.token
  const api = useMemo(() => (token ? createAllianceApi(token, store) : null), [token, store])

  return (
    <AccessContext.Provider
      value={{
        alliance,
        activeId: active?.allianceId ?? null,
        alliances,
        activate: store.activate,
        forget: store.forget,
        tokenStore: store,
        ...linkFlow,
        ...rotationFlow,
      }}
    >
      <ApiContext.Provider value={api}>{children}</ApiContext.Provider>
    </AccessContext.Provider>
  )
}
