/** An absolute URL on the app's origin: Node's fetch doesn't resolve relative ones. */
export function appUrl(path: string): string {
  return new URL(path, location.origin).href
}
