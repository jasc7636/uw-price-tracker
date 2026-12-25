import { createContext, useContext, type RefObject } from 'react'
import type { Detail, Point, Size, Viewport } from './mapViewport'

/** How much larger than usual the font is that the browser is set to. Markers and names grow with it. */
export const fontScale = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

/** What the world map gives the layer on top of it, to place things. */
export interface MapFrame {
  view: Viewport
  /** The size of the frame, in pixels. */
  frame: Size
  /** What there is room for at a city. */
  detail: Detail
  /** Where a place of the map is in the frame, in pixels from its top left corner. */
  place: (position: Point) => Point
  /** Moves the map if the place can't be seen well. Stays the same function. */
  show: (position: Point) => void
  /** The frame itself, to scroll the page to it. */
  element: RefObject<HTMLElement | null>
}

export const MapFrameContext = createContext<MapFrame | null>(null)

export function useMapFrame(): MapFrame {
  const map = useContext(MapFrameContext)
  if (!map) throw new Error('MapFrameContext missing')
  return map
}
