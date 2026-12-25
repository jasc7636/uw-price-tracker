export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

/** The size of the map, in map units: the pixels of the picture that scripts/trace-coastline.py traces. `$map-ratio` in _sizes.scss has its proportions. */
export const MAP_SIZE: Size = { width: 1798, height: 1450 }

/** The part of the map that is in view, in a frame of any proportions. */
export interface Viewport {
  /** What is in the middle of the frame, in map units. */
  center: Point
  /** 1: the map just fills the frame. */
  zoom: number
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 6
/** What is in the middle first, on a narrow screen, in map units: halfway from St. George’s to Edo. Only the Americas are left out. */
const START_X = 1015
/** A place this near to the edge of the frame, in pixels, can't be seen well. */
const EDGE = 10
/** What the zoom buttons cover in the bottom right corner, in pixels. */
export const BUTTONS: Size = { width: 40, height: 104 }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** How many pixels a map unit takes when the map just fills the frame. */
export const fillingScale = (frame: Size) => Math.max(frame.width / MAP_SIZE.width, frame.height / MAP_SIZE.height)

/** How many pixels a map unit takes. */
export const scaleOf = ({ zoom }: Viewport, frame: Size) => zoom * fillingScale(frame)

/** The nearest viewport that shows nothing beyond the map. */
export function within({ center, zoom }: Viewport, frame: Size): Viewport {
  const allowed = { center, zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) }
  const scale = scaleOf(allowed, frame)
  const [halfWidth, halfHeight] = [frame.width / scale / 2, frame.height / scale / 2]
  return {
    ...allowed,
    center: {
      x: clamp(center.x, halfWidth, MAP_SIZE.width - halfWidth),
      y: clamp(center.y, halfHeight, MAP_SIZE.height - halfHeight),
    },
  }
}

/** What the map shows first, and after a reset, unless the caller has another start view: as much of it as fits. */
export function startView(frame: Size): Viewport {
  return within({ center: { x: START_X, y: MAP_SIZE.height / 2 }, zoom: MIN_ZOOM }, frame)
}

/** How much of the map is in view, in map units. */
export function seenIn(view: Viewport, frame: Size): Size {
  const scale = scaleOf(view, frame)
  return { width: frame.width / scale, height: frame.height / scale }
}

/** Where a place of the map is in the frame, in pixels from its top left corner. */
export function placeIn(view: Viewport, frame: Size, { x, y }: Point): Point {
  const scale = scaleOf(view, frame)
  return { x: (x - view.center.x) * scale + frame.width / 2, y: (y - view.center.y) * scale + frame.height / 2 }
}

/** Moves the map under the view, by pixels. */
export function moveBy(view: Viewport, frame: Size, by: Point): Viewport {
  const scale = scaleOf(view, frame)
  return within({ ...view, center: { x: view.center.x - by.x / scale, y: view.center.y - by.y / scale } }, frame)
}

/** Zooms, and keeps what is at `at` where it is. `at` is in pixels from the frame's top left corner; without it, it is the middle. */
export function zoomBy(view: Viewport, frame: Size, factor: number, at: Point = { x: frame.width / 2, y: frame.height / 2 }): Viewport {
  const zoomed = { ...view, zoom: clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM) }
  const shrink = 1 / scaleOf(view, frame) - 1 / scaleOf(zoomed, frame)
  const center = { x: view.center.x + (at.x - frame.width / 2) * shrink, y: view.center.y + (at.y - frame.height / 2) * shrink }
  return within({ ...zoomed, center }, frame)
}

/** The same view when the place can be seen in it, or else one around the place. */
export function showing(view: Viewport, frame: Size, place: Point): Viewport {
  const { x, y } = placeIn(view, frame, place)
  const inFrame = x >= EDGE && x <= frame.width - EDGE && y >= EDGE && y <= frame.height - EDGE
  const underButtons = x > frame.width - BUTTONS.width - EDGE && y > frame.height - BUTTONS.height - EDGE
  return inFrame && !underButtons ? view : within({ ...view, center: place }, frame)
}

/**
 * What there is room for at a city: a badge with the % and the name, the same but
 * small, a dot and the name, or only a dot.
 */
export type Detail = 'full' | 'small' | 'names' | 'dots'

/**
 * Names show all at once or not at all: from the width of the whole map, in pixels,
 * at which all 40 fit. mapNames.test.ts checks that. The widths are for the usual
 * font size of 16 pixels.
 */
export function detailAt(mapWidth: number): Detail {
  if (mapWidth >= 740) return 'full'
  if (mapWidth >= 640) return 'small'
  if (mapWidth >= 460) return 'names'
  return 'dots'
}

/** Whether there is room for more than the names of the cities: for their %, and for the labels of a route's arcs. */
export const hasRoomForLabels = (detail: Detail) => detail === 'full' || detail === 'small'
