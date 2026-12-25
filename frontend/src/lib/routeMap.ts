import type { City, Route } from '../api/types'
import { CITY_FACTS } from './cityFacts'
import { fontScale } from './mapFrame'
import { BUTTONS, fillingScale, MAP_SIZE, MIN_ZOOM, within, type Point, type Size, type Viewport } from './mapViewport'

/** The cities of a route's stops, in their order. */
export const citiesOf = (route: Route): City[] => route.stops.map((stop) => stop.city)

/** What a route is known by, also after the routes were loaded again: its cities. */
export const routeKey = (route: Route): string => citiesOf(route).join('|')
export const findRoute = (routes: Route[], key: string | null) => routes.find((route) => routeKey(route) === key) ?? null

/** A sailing on the map: a quadratic curve, in map units. */
export interface Arc {
  start: City
  destination: City
  from: Point
  control: Point
  to: Point
  /** The point halfway along it, where its number or label is. */
  middle: Point
}

/** How far the middle of an arc is from the straight line, as a part of the way. Each time the same sailing is made again, it is this much further. */
const BEND = 0.14
/** An arc's middle is at least this far inside the map, in map units, so that its number can be seen. */
const INSET = 28

/** How far a place can go in a direction, a unit vector, until it is `INSET` from the edge of the map. */
function roomFrom({ x, y }: Point, towards: Point): number {
  const along = (at: number, step: number, size: number) => (step === 0 ? Infinity : ((step > 0 ? size - INSET : INSET) - at) / step)
  return Math.max(0, Math.min(along(x, towards.x, MAP_SIZE.width), along(y, towards.y, MAP_SIZE.height)))
}

/** One arc for each sailing of a route. All are bent to the left of the way they go, so that there and back are two arcs. */
export function routeArcs(cities: City[]): Arc[] {
  const sailings = cities.slice(1).map((destination, i) => ({ start: cities[i]!, destination }))
  return sailings.map(({ start, destination }, i) => {
    const [from, to] = [CITY_FACTS[start].position, CITY_FACTS[destination].position]
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    const length = Math.hypot(dx, dy)
    const left = { x: dy / length, y: -dx / length }
    const straight = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }

    const isSame = (other: { start: City; destination: City }) => other.start === start && other.destination === destination
    const times = sailings.filter(isSame).length
    const time = sailings.slice(0, i + 1).filter(isSame).length
    // Near the edge of the map, all arcs of the same sailing get flatter, and stay apart.
    const step = Math.min(BEND * length, roomFrom(straight, left) / times)
    const away = (by: number) => ({ x: straight.x + left.x * by, y: straight.y + left.y * by })
    // A quadratic curve goes half as far as its control point.
    return { start, destination, from, to, middle: away(step * time), control: away(2 * step * time) }
  })
}

/**
 * The CSS transform for a label whose top left corner is at the middle of its arc, which is `at` in the frame. It moves
 * the label to the outer side of the bend, so that it covers little of the arc. While the middle is in the frame, all of the label is too, if it fits.
 */
export function besideArc({ control, middle }: Arc, at: Point, frame: Size): string {
  const [dx, dy] = [control.x - middle.x, control.y - middle.y]
  const longer = Math.max(Math.abs(dx), Math.abs(dy)) || 1
  /** Along one axis: `outwards` is from -1 to 1, and `before` and `after` are the pixels on both sides of the middle. */
  const shift = (outwards: number, before: number, after: number) =>
    `clamp(${-Math.max(0, before)}px, ${(outwards - 1) * 50}%, calc(${Math.max(0, after)}px - 100%))`
  return `translate(${shift(dx / longer, at.x, frame.width - at.x)}, ${shift(dy / longer, at.y, frame.height - at.y)})`
}

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** Draws an arc that ends `gap` before its destination, with an arrowhead as long as `head`. All in map units. */
export function drawArc({ from, control, to }: Arc, gap: number, head: number): { line: string; arrowhead: string } {
  // Near its end, the curve goes at twice the distance from its control point. Of a very short arc, half is left.
  const speed = 2 * Math.hypot(to.x - control.x, to.y - control.y)
  const before = (distance: number) => 1 - Math.min(0.5, distance / speed)
  const at = (t: number) => between(between(from, control, t), between(control, to, t), t)
  const tip = at(before(gap))
  const end = before(gap + head)
  const base = at(end)

  const size = Math.hypot(tip.x - base.x, tip.y - base.y) || 1
  const side = { x: ((tip.y - base.y) / size) * head * 0.5, y: ((base.x - tip.x) / size) * head * 0.5 }
  const bend = between(from, control, end)
  return {
    line: `M${from.x} ${from.y}Q${bend.x} ${bend.y} ${base.x} ${base.y}`,
    arrowhead: `${tip.x},${tip.y} ${base.x + side.x},${base.y + side.y} ${base.x - side.x},${base.y - side.y}`,
  }
}

/** What the names and the labels around a route need, in pixels, at the usual font size. */
const MARGIN: Size = { width: 110, height: 60 }
/** A margin takes no more than this part of the frame. */
const MAX_MARGIN = 0.25
/** What a marker needs, in pixels. */
const LEAST_MARGIN: Size = { width: 14, height: 14 }

/** The largest scale at which `low` to `high` and a margin on both sides fit in `room` pixels. Beyond the edges of the map, no margin is needed. */
function largestScale(low: number, high: number, size: number, room: number, margin: number): number {
  return Math.max(
    (room - 2 * margin) / Math.max(1, high - low),
    // Up to one edge of the map, or up to both.
    (room - margin) / high,
    (room - margin) / (size - low),
    room / size,
  )
}

/** The middle of these places, and the largest scale at which they and the margin fit in `room`. */
function fit(places: Point[], room: Size, margin: Size): { center: Point; scale: number } {
  const [xs, ys] = [places.map((p) => p.x), places.map((p) => p.y)]
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return {
    center: { x: (left + right) / 2, y: (top + bottom) / 2 },
    scale: Math.min(
      largestScale(left, right, MAP_SIZE.width, room.width, margin.width),
      largestScale(top, bottom, MAP_SIZE.height, room.height, margin.height),
    ),
  }
}

/**
 * The view a route's map opens with: the smallest one with all of the route and
 * room for its names. Where that is more than the map can show, the margin gets
 * smaller first. Then only the start and as many of the first stops as fit are in view.
 */
export function routeView(cities: City[], frame: Size): Viewport {
  const stops = cities.map((city) => CITY_FACTS[city].position)
  const middles = routeArcs(cities).map((arc) => arc.middle)
  const least = fillingScale(frame)

  const grown = fontScale()
  const whole = fit([...stops, ...middles], frame, {
    width: Math.min(MARGIN.width * grown, frame.width * MAX_MARGIN),
    height: Math.min(MARGIN.height * grown, frame.height * MAX_MARGIN),
  })
  if (whole.scale >= least) return within({ center: whole.center, zoom: whole.scale / least }, frame)

  let count = stops.length
  while (count > 1 && fit(stops.slice(0, count), frame, LEAST_MARGIN).scale < least) count--
  const shown = stops.slice(0, count)
  const numbered = [...shown, ...middles.slice(0, count - 1)]
  // Next to the zoom buttons and with the numbers of the arcs, where there is room for that.
  for (const covered of [BUTTONS.width, 0]) {
    for (const places of [numbered, shown]) {
      const { center, scale } = fit(places, { ...frame, width: frame.width - covered }, LEAST_MARGIN)
      if (scale >= least) return within({ center: { ...center, x: center.x + covered / 2 / least }, zoom: MIN_ZOOM }, frame)
    }
  }
  return within({ center: shown[0]!, zoom: MIN_ZOOM }, frame)
}
