import { useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import type { AllianceLinks } from '../api/types'
import { askBeforeClosing } from '../lib/askBeforeClosing'
import { createAllianceApi } from './allianceApi'
import { storeAdminLink } from './storeAdminLink'
import type { StoredAlliance, TokenStore } from './tokenStore'

export type RotationStep =
  | { step: 'idle' }
  | { step: 'running'; alliance: StoredAlliance }
  /** `stored`: this device keeps the new admin link. Otherwise it is only here. */
  | { step: 'done'; alliance: StoredAlliance; links: AllianceLinks; stored: boolean }
  /**
   * `rejected`: the admin link doesn't work any more. `forbidden`: it has no admin rights.
   * `unknown`: no usable answer came, so the links may have changed or not.
   */
  | { step: 'failed'; alliance: StoredAlliance; reason: 'rejected' | 'forbidden' | 'unknown' }

export interface RotationFlow {
  rotation: RotationStep
  /** Replaces both links of an alliance, with the admin link this device has of it. */
  rotateLinks(alliance: StoredAlliance): Promise<void>
  /** Forgets about a rotation that is `done` or `failed`. */
  closeRotation(): void
}

function reasonOf(error: unknown) {
  const status = error instanceof ApiError ? error.status : null
  if (status === 401) return 'rejected'
  return status === 403 ? 'forbidden' : 'unknown'
}

/**
 * Rotates the links of an alliance. It belongs to no page: the old links stop
 * working before the answer with the new ones is here, and whatever becomes of
 * the page meanwhile, the new admin link must not get lost.
 */
export function useRotation(store: TokenStore): RotationFlow {
  const [rotation, setRotation] = useState<RotationStep>({ step: 'idle' })

  const losesLink = rotation.step === 'running' || (rotation.step === 'done' && !rotation.stored)
  useEffect(() => (losesLink ? askBeforeClosing() : undefined), [losesLink])

  const rotateLinks = async (alliance: StoredAlliance) => {
    setRotation({ step: 'running', alliance })
    // Another tab may have replaced the token since the page was rendered.
    const { token } = store.read().alliances.find((a) => a.allianceId === alliance.allianceId) ?? alliance
    let links: AllianceLinks
    try {
      links = await createAllianceApi(token, store).rotateLinks()
    } catch (error) {
      return setRotation({ step: 'failed', alliance, reason: reasonOf(error) })
    }
    const stored = storeAdminLink(store, alliance, links.admin_url, { activate: false })
    setRotation({ step: 'done', alliance, links, stored })
  }

  return { rotation, rotateLinks, closeRotation: () => setRotation({ step: 'idle' }) }
}
