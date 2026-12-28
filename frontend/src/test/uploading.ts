import { act, screen, within } from '@testing-library/react'
import { vi } from 'vitest'

/** The file input that every way to pick files ends in. */
export const picker = () => screen.getByLabelText<HTMLInputElement>('Screenshots and recordings to upload')

export const myUploads = () => screen.findByRole('tabpanel', { name: 'My uploads' })

/** The row of an upload in "My uploads". */
export const row = async (file: string) => within(await myUploads()).findByRole('listitem', { name: file })

/** What the page says about a file that was not uploaded. */
export async function notUploaded(file: string) {
  const list = await screen.findByRole('list', { name: 'Files that were not uploaded' })
  return (await within(list).findByText(file)).closest('li')!
}

/** A promise to wait for, and the function that ends the wait. */
export function holdAnswer() {
  let answer = () => {}
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  return { held, answer }
}

/** Reports the progress of the app's newest upload request: the mock network does that only once it answers. */
export function recordUploads() {
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send')
  return (loaded: number, total: number) =>
    act(() => {
      const { upload } = send.mock.contexts.at(-1) as XMLHttpRequest
      upload.dispatchEvent(new ProgressEvent('progress', { lengthComputable: true, loaded, total }))
    })
}
