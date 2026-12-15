import { vi } from 'vitest'

/** Records the files the app saves: jsdom has no object URLs and follows no download links. */
export function recordDownloads() {
  const files: { name: string; content: Blob }[] = []
  const blobs = new Map<string, Blob>()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL(blob: Blob) {
        const url = `blob:${location.origin}/${blobs.size}`
        blobs.set(url, blob)
        return url
      }
      static override revokeObjectURL() {}
    },
  )
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const content = blobs.get(this.href)
    if (this.download && content) files.push({ name: this.download, content })
  })
  return files
}
