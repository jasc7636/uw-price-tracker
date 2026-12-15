const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const uint32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]

const PNG_SIGNATURE = [0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a]

/** A PNG as far as the server looks at one: its signature and header. Files with the same `content` are the same file. */
export function pngFile(name: string, content = name): File {
  const header = [...uint32(13), ...ascii('IHDR'), ...uint32(1080), ...uint32(2400)]
  return new File([new Uint8Array([...PNG_SIGNATURE, ...header]), content], name, { type: 'image/png' })
}

/** A PNG that ends after its signature. */
export const cutOffPngFile = (name: string) => new File([new Uint8Array(PNG_SIGNATURE)], name, { type: 'image/png' })

/** An MP4 as far as the server looks at one: its brand, and its length in the movie header. */
export function mp4File(name: string, seconds = 20): File {
  const brand = [...uint32(16), ...ascii('ftypisom'), ...uint32(0)]
  // Version and flags, creation and modification time, time scale, duration.
  const movieHeader = [...uint32(28), ...ascii('mvhd'), ...uint32(0), ...uint32(0), ...uint32(0), ...uint32(1000), ...uint32(seconds * 1000)]
  return new File([new Uint8Array([...brand, ...uint32(8 + movieHeader.length), ...ascii('moov'), ...movieHeader]), name], name, { type: 'video/mp4' })
}
