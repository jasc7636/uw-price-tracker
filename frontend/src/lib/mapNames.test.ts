// The names on the map: at every zoom that shows them, none covers another one or a marker.
// Disputed prices make a marker 2 or 3 pixels larger. That is left out: where cities are
// close, its points may touch the empty space around a name. This is checked here and not in the app, because jsdom has no layout.
import { expect, test } from 'vitest'
import type { City } from '../api/types'
import { CITY_FACTS } from './cityFacts'
import { detailAt, MAP_SIZE, type Detail } from './mapViewport'
import { CITIES } from './rules'

/** How wide the names are in the font of the map, as multiples of the font size. Measured in a browser. */
// prettier-ignore
const NAME_WIDTHS: Record<City, number> = {
  Aden: 2.12, Alexandria: 4.13, Amsterdam: 4.51, Athens: 2.76, Basrah: 2.56, Boston: 2.74, Brunei: 2.61, 'Buenos Aires': 5.03,
  Calicut: 2.84, 'Cape Town': 4.48, Cayenne: 3.35, Ceylon: 2.8, Copenhagen: 4.91, Darwin: 2.94, Edo: 1.54, Hamburg: 3.8,
  Hangzhou: 4.09, Istanbul: 3.19, Jamaica: 2.95, Kolkata: 2.98, 'Las Palmas': 4.15, Lisbon: 2.69, London: 3.14, Luanda: 2.94,
  Malacca: 3.1, Manila: 2.69, Marseille: 3.44, Mozambique: 5.11, Nantes: 2.75, Nassau: 2.76, 'Panama City': 4.91, Pinjarra: 3.02,
  Quanzhou: 4.13, 'Rio de Janeiro': 5.48, 'Santo Domingo': 6.13, Seville: 2.41, 'St. George’s': 4.54, Stockholm: 4.16, Tunis: 2.29,
  Venice: 2.51,
}

// The sizes in pixels that PriceMarkers.module.scss gives the markers, and `map-name` in _mixins.scss the names: change both.
// `point` is how far the pointed ends of a marker reach in; `pct` is how wide a % with three digits is.
const SIZES: Record<Exclude<Detail, 'dots'>, { font: number; marker: { width: number; height: number; point: number }; pct: number }> = {
  full: { font: 15, marker: { width: 40, height: 23, point: 7 }, pct: 30 },
  small: { font: 13, marker: { width: 36, height: 20, point: 6 }, pct: 28 },
  names: { font: 13, marker: { width: 18, height: 18, point: 9 }, pct: 0 },
}
/** A little more than the theme's. */
const LINE_HEIGHT = 1.2
/** From a marker to a name beside it, and to one above or below. */
const BESIDE = 4
const ABOVE = 2

interface Box {
  of: City
  x: number
  y: number
  width: number
  height: number
}
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

interface Marker {
  of: City
  x: number
  y: number
  width: number
  height: number
  point: number
}
/** Whether a box reaches into the pointed shape of a marker, whose middle is at x, y. The outermost pixel of a point may touch the empty space around a name. */
function covers(box: Box, { x, y, width, height, point }: Marker) {
  const away = { x: Math.max(0, box.x - x, x - box.x - box.width), y: Math.max(0, box.y - y, y - box.y - box.height) }
  return away.y < height / 2 && away.x < width / 2 - ((point + 1) * away.y) / (height / 2)
}

function boxesAt(mapWidth: number, detail: Exclude<Detail, 'dots'>) {
  const { font, marker } = SIZES[detail]
  const scale = mapWidth / MAP_SIZE.width
  const markers: Marker[] = []
  const names: Box[] = []
  for (const city of CITIES) {
    const { position, nameSide } = CITY_FACTS[city]
    const [x, y] = [position.x * scale, position.y * scale]
    markers.push({ of: city, x, y, ...marker })
    const width = NAME_WIDTHS[city] * font
    const height = font * LINE_HEIGHT
    const places = {
      right: { x: x + marker.width / 2 + BESIDE, y: y - height / 2 },
      left: { x: x - marker.width / 2 - BESIDE - width, y: y - height / 2 },
      above: { x: x - width / 2, y: y - marker.height / 2 - ABOVE - height },
      below: { x: x - width / 2, y: y + marker.height / 2 + ABOVE },
    }
    names.push({ of: city, ...places[nameSide], width, height })
  }
  return { markers, names }
}

test('the less room there is, the less the map shows: first the % goes, then all names', () => {
  expect([1200, 740, 739, 640, 639, 460, 459].map(detailAt)).toEqual(['full', 'full', 'small', 'small', 'names', 'names', 'dots'])
})

test('at no zoom does a name cover another name or marker, or leave the map', () => {
  const problems: string[] = []
  for (let width = 460; width < 5000; width += width < 1000 ? 2 : 20) {
    const detail = detailAt(width)
    if (detail === 'dots') throw new Error(`no names at ${width}px`)
    const { markers, names } = boxesAt(width, detail)
    const height = (width * MAP_SIZE.height) / MAP_SIZE.width
    names.forEach((name, i) => {
      const covered = [
        ...names.slice(i + 1).filter((other) => overlap(name, other)),
        ...markers.filter((marker) => marker.of !== name.of && covers(name, marker)),
      ]
      problems.push(...covered.map((other) => `${width}px: ${name.of} covers ${other.of}`))
      if (name.x < 0 || name.y < 0 || name.x + name.width > width || name.y + name.height > height) problems.push(`${width}px: ${name.of} leaves the map`)
    })
  }
  expect(problems).toEqual([])
})

test('no marker covers the % of another one', () => {
  const problems: string[] = []
  for (let width = 640; width < 1500; width += 5) {
    const detail = detailAt(width)
    if (detail !== 'full' && detail !== 'small') throw new Error(`no % at ${width}px`)
    const { markers } = boxesAt(width, detail)
    const { pct } = SIZES[detail]
    for (const { of, x, y } of markers) {
      // Figures are about 9 pixels high.
      const number = { of, x: x - pct / 2, y: y - 4.5, width: pct, height: 9 }
      problems.push(...markers.filter((other) => other.of !== of && covers(number, other)).map((other) => `${width}px: ${other.of} covers the % of ${of}`))
    }
  }
  expect(problems).toEqual([])
})
