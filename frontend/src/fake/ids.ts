// What the fake backend hands out: IDs and tokens in the server's form.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const base32 = (n: number, length: number) =>
  Array.from({ length }, (_, i) => CROCKFORD[Math.floor(n / 32 ** (length - 1 - i)) % 32]).join('')

let created = 0
/** A new ID. Later ones sort after earlier ones. */
export const ulid = (now: Date) => base32(now.getTime(), 10) + base32(++created, 16)

/** A new member or admin token: the prefix, then 32 random bytes in base64url. */
export function linkToken(prefix: 'uwm_' | 'uwa_'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return prefix + btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
