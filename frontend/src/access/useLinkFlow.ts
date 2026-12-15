import { useEffect, useState } from 'react'
import { ApiError, createApi } from '../api/client'
import { findToken } from './link'
import type { StoredAlliance, TokenStore } from './tokenStore'

export type LinkStep =
  | { step: 'idle' }
  /** Asking the server which alliance the token belongs to. */
  | { step: 'checking'; token: string }
  /** `rejected`: the server doesn't know the token. `unreachable`: it gave no usable answer. */
  | { step: 'failed'; token: string; reason: 'rejected' | 'unreachable' }
  /** A member link of an alliance this device has an admin link of: the user decides. */
  | { step: 'downgrade'; stored: StoredAlliance; opened: StoredAlliance }

export interface LinkFlow {
  link: LinkStep
  /** Checks a link's token with the server and stores its alliance. */
  openLink(token: string): void
  /** Answers a `downgrade`: take the member link, or keep the admin link. Either way its alliance becomes active. */
  resolveDowngrade(useMemberLink: boolean): void
  /** Forgets about a `failed` link. */
  dismiss(): void
}

const IDLE: LinkStep = { step: 'idle' }

const fromUrl = (url: string): LinkStep => {
  const token = findToken(new URL(url).hash)
  return token ? { step: 'checking', token } : IDLE
}

/** Takes a link from the address bar or from openLink() into the token store. */
export function useLinkFlow(store: TokenStore): LinkFlow {
  const [link, setLink] = useState(() => fromUrl(location.href))

  // The token leaves the address bar at once, before it is checked. Opening a
  // link in a tab that already shows the app changes only the fragment.
  useEffect(() => {
    const clean = () => {
      if (findToken(location.hash)) history.replaceState(history.state, '', location.pathname + location.search)
    }
    // The event's URL: a redirect may have replaced the address since.
    const onHashChange = ({ newURL }: HashChangeEvent) => {
      const opened = fromUrl(newURL)
      if (opened.step === 'idle') return
      clean()
      setLink(opened)
    }
    clean()
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const token = link.step === 'checking' ? link.token : null
  useEffect(() => {
    if (!token) return
    let live = true
    createApi(token)
      .getAlliance()
      .then(
        ({ id, name, role }) => {
          if (!live) return
          const opened: StoredAlliance = { allianceId: id, name, role, token, invalid: false }
          const stored = store.merge(opened)
          setLink(stored ? { step: 'downgrade', stored, opened } : IDLE)
        },
        (error: unknown) => {
          if (!live) return
          const rejected = error instanceof ApiError && error.status === 401
          if (rejected) store.markInvalid(token)
          setLink({ step: 'failed', token, reason: rejected ? 'rejected' : 'unreachable' })
        },
      )
    return () => {
      live = false
    }
  }, [token, store])

  return {
    link,
    openLink: (token) => setLink({ step: 'checking', token }),
    resolveDowngrade: (useMemberLink) => {
      if (link.step !== 'downgrade') return
      if (useMemberLink) store.merge(link.opened, { downgrade: true })
      else store.activate(link.stored.allianceId)
      setLink(IDLE)
    },
    dismiss: () => setLink(IDLE),
  }
}
