import { vi } from 'vitest'

/** Lets `new Image()` load: jsdom never requests images. The request goes to the fake backend, as a browser's would. */
export function loadImages() {
  class LoadingImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 1080
    naturalHeight = 2400
    set src(url: string) {
      fetch(url).then(
        (response) => (response.ok ? this.onload?.() : this.onerror?.()),
        () => this.onerror?.(),
      )
    }
  }
  vi.stubGlobal('Image', LoadingImage)
}
