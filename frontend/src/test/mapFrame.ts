import { screen } from '@testing-library/react'
import { vi } from 'vitest'

/** jsdom has no layout: says how large the map's frame is, in pixels. */
export function frameOf(width: number, height: number) {
  const size = { contentRect: { width, height } } as ResizeObserverEntry
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        this.callback([size], this)
      }
      unobserve() {}
      disconnect() {}
    },
  )
}

export const findMap = () => screen.findByRole('group', { name: 'Map of the cities' })

/** Where something on the map is in the frame, in pixels from its top left corner. */
export const placeOf = ({ style }: HTMLElement) => ({ x: parseFloat(style.left), y: parseFloat(style.top) })

/** Whether the place of something on the map is in a frame of this size. */
export function isInFrame(element: HTMLElement, width: number, height: number) {
  const { x, y } = placeOf(element)
  return x >= 0 && x <= width && y >= 0 && y <= height
}
