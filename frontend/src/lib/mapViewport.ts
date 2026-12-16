import { MAP_SIZE, type Point } from './mapProjection'

/** The part of the map that is in view. It has the proportions of the map. */
export interface Viewport {
  /** Its top left corner, in map units. */
  left: number
  top: number
  /** 1: the whole map. */
  zoom: number
}

export const WHOLE_MAP: Viewport = { left: 0, top: 0, zoom: 1 }
const MAX_ZOOM = 16
/** Room around the places that are brought into view, as a share of the area they take. */
const PADDING = 0.15

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** The nearest viewport that shows nothing beyond the map. */
function within({ left, top, zoom }: Viewport): Viewport {
  const allowed = clamp(zoom, 1, MAX_ZOOM)
  return {
    left: clamp(left, 0, MAP_SIZE.width - MAP_SIZE.width / allowed),
    top: clamp(top, 0, MAP_SIZE.height - MAP_SIZE.height / allowed),
    zoom: allowed,
  }
}

/** Moves the map under the view. `by` is a share of the view's width and height. */
export const moveBy = ({ left, top, zoom }: Viewport, by: Point): Viewport =>
  within({ left: left - (by.x * MAP_SIZE.width) / zoom, top: top - (by.y * MAP_SIZE.height) / zoom, zoom })

/** Zooms, and keeps the place at `at` where it is. `at` is a share of the view's width and height. */
export function zoomAt(view: Viewport, factor: number, at: Point): Viewport {
  const zoom = clamp(view.zoom * factor, 1, MAX_ZOOM)
  const shrink = 1 / view.zoom - 1 / zoom
  return within({ left: view.left + at.x * MAP_SIZE.width * shrink, top: view.top + at.y * MAP_SIZE.height * shrink, zoom })
}

/** The closest view of all the places. */
export function viewOf(places: Point[]): Viewport {
  const xs = places.map((p) => p.x)
  const ys = places.map((p) => p.y)
  const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const room = 1 + 2 * PADDING
  const zoom = clamp(Math.min(MAP_SIZE.width / ((east - west) * room), MAP_SIZE.height / ((south - north) * room)), 1, MAX_ZOOM)
  return within({ left: (west + east - MAP_SIZE.width / zoom) / 2, top: (north + south - MAP_SIZE.height / zoom) / 2, zoom })
}

/** Where a place is in the view, as a share of its width and height. */
export const placeIn = ({ left, top, zoom }: Viewport, { x, y }: Point): Point => ({
  x: ((x - left) * zoom) / MAP_SIZE.width,
  y: ((y - top) * zoom) / MAP_SIZE.height,
})

/** The same view when the place is in it, or else one around the place. */
export function showing(view: Viewport, place: Point): Viewport {
  const { x, y } = placeIn(view, place)
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? view : moveBy(view, { x: 0.5 - x, y: 0.5 - y })
}

export type LabelSide = 'right' | 'left' | 'below' | 'above'

// Sizes in pixels that WorldMap.module.scss gives the markers and labels: change both.
/** About what a label takes. Too much is better than labels that overlap. */
const CHARACTER_WIDTH = 7.5
const LABEL_HEIGHT = 20
/** From the city's place to a label beside it, and to one above or below. */
const LABEL_BESIDE = 12
const LABEL_ABOVE = 9
/** Half of a marker, with some space around it. */
const MARKER_RADIUS = 9

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

function labelBox({ x, y }: Point, side: LabelSide, text: string): Box {
  const width = text.length * CHARACTER_WIDTH
  const height = LABEL_HEIGHT
  if (side === 'right') return { x: x + LABEL_BESIDE, y: y - height / 2, width, height }
  if (side === 'left') return { x: x - LABEL_BESIDE - width, y: y - height / 2, width, height }
  return { x: x - width / 2, y: side === 'below' ? y + LABEL_ABOVE : y - LABEL_ABOVE - height, width, height }
}

/** The sides a label may be on, the best one first. */
const SIDES: LabelSide[] = ['right', 'left', 'below', 'above']

/** The side a label shows on when it fits nowhere: not where the map ends. */
export const bestSide = ({ x }: Point): LabelSide => (x > MAP_SIZE.width * 0.9 ? 'left' : 'right')

/**
 * The labels that fit on the map without covering a marker or each other, and on which
 * side of its marker each is. Earlier labels go first. It depends on the zoom
 * only, so that labels don't come and go while the map is moved.
 */
export function fittingLabels<K>(labels: { key: K; at: Point; text: string }[], pixelsPerUnit: number): Map<K, LabelSide> {
  const sides = new Map<K, LabelSide>()
  if (pixelsPerUnit === 0) return sides
  const onMap = ({ x, y, width, height }: Box) =>
    x >= 0 && y >= 0 && x + width <= MAP_SIZE.width * pixelsPerUnit && y + height <= MAP_SIZE.height * pixelsPerUnit
  const inPixels = ({ x, y }: Point) => ({ x: x * pixelsPerUnit, y: y * pixelsPerUnit })
  const size = 2 * MARKER_RADIUS
  const taken: Box[] = labels.map(({ at }) => {
    const { x, y } = inPixels(at)
    return { x: x - MARKER_RADIUS, y: y - MARKER_RADIUS, width: size, height: size }
  })
  for (const { key, at, text } of labels) {
    for (const side of SIDES) {
      const box = labelBox(inPixels(at), side, text)
      if (!onMap(box) || taken.some((other) => overlap(box, other))) continue
      taken.push(box)
      sides.set(key, side)
      break
    }
  }
  return sides
}
