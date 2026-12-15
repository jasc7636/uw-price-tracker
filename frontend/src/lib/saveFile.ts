/** Long enough for the browser to have read the file. */
const KEEP_MS = 60_000

/** Saves `content` on the user's device, as if they had downloaded a file called `name`. */
export function saveFile(name: string, content: Blob) {
  const url = URL.createObjectURL(content)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS)
}
