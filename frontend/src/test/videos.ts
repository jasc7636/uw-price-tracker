import { vi } from 'vitest'

/**
 * Lets videos load and seek, and canvases take pictures of them: jsdom does
 * neither. They have 30 frames a second, and the picture of the one that starts
 * at 11500 ms, rounded as the API rounds it, has the address `blob:frame-11500`.
 * Returns how often a video was loaded. Undo it with `vi.restoreAllMocks()`.
 */
export function loadVideos() {
  const times = new WeakMap<HTMLMediaElement, number>()
  const loads = { count: 0 }
  const video = HTMLVideoElement.prototype
  const media = HTMLMediaElement.prototype
  vi.spyOn(media, 'src', 'set').mockImplementation(function (this: HTMLMediaElement) {
    loads.count++
    queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
  })
  vi.spyOn(media, 'currentTime', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return times.get(this) ?? 0
  })
  vi.spyOn(media, 'currentTime', 'set').mockImplementation(function (this: HTMLMediaElement, time: number) {
    times.set(this, time)
    queueMicrotask(() => this.dispatchEvent(new Event('seeked')))
  })
  vi.spyOn(video, 'videoWidth', 'get').mockReturnValue(1080)
  vi.spyOn(video, 'videoHeight', 'get').mockReturnValue(2400)

  let drawn = 0
  const context = { drawImage: (source: HTMLVideoElement) => (drawn = Math.round((Math.floor(source.currentTime * 30) * 1000) / 30)) }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([String(drawn)])))
  URL.createObjectURL = () => `blob:frame-${drawn}`
  URL.revokeObjectURL = () => {}
  return loads
}
