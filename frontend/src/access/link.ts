/** The member or admin token in `text`: a bare token, or a link with one in it. Null when there is none. */
export function findToken(text: string): string | null {
  return text.match(/\buw[ma]_[A-Za-z0-9_-]+/)?.[0] ?? null
}

/** The link that carries `token`, as the server writes it. */
export const linkOf = (token: string) => `${location.origin}/#${token}`
