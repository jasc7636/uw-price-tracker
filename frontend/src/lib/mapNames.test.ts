// The names on the map: at every zoom that shows them, none covers another one or a marker.
// The dot of disputed prices is left out: where cities are close, it may touch the space
// under a name. This is checked here and not in the app, because jsdom has no layout.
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

// The sizes in pixels that WorldMap.module.scss gives the markers and names: change both.
const SIZES: Record<Exclude<Detail, 'dots'>, { font: number; marker: { width: number; height: number } }> = {
  full: { font: 15, marker: { width: 38, height: 20 } },
  small: { font: 13, marker: { width: 34, height: 18 } },
  names: { font: 13, marker: { width: 16, height: 16 } },
}
/** A little more than the theme's. */
const LINE_HEIGHT = 1.2
/** From a marker to a name beside it, and to one above or below. */
const BESIDE = 4
const ABOVE = 1

interface Box {
  of: City
  x: number
  y: number
  width: number
  height: number
}
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

function boxesAt(mapWidth: number, detail: Exclude<Detail, 'dots'>) {
  const { font, marker } = SIZES[detail]
  const scale = mapWidth / MAP_SIZE.width
  const markers: Box[] = []
  const names: Box[] = []
  for (const city of CITIES) {
    const { position, nameSide } = CITY_FACTS[city]
    const [x, y] = [position.x * scale, position.y * scale]
    markers.push({ of: city, x: x - marker.width / 2, y: y - marker.height / 2, ...marker })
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
  expect([1200, 650, 649, 550, 549, 460, 459].map(detailAt)).toEqual(['full', 'full', 'small', 'small', 'names', 'names', 'dots'])
})

test('at no zoom does a name cover another name or marker, or leave the map', () => {
  const problems: string[] = []
  for (let width = 460; width < 5000; width += width < 1000 ? 2 : 20) {
    const detail = detailAt(width)
    if (detail === 'dots') throw new Error(`no names at ${width}px`)
    const { markers, names } = boxesAt(width, detail)
    const height = (width * MAP_SIZE.height) / MAP_SIZE.width
    names.forEach((name, i) => {
      const covered = [...names.slice(i + 1), ...markers.filter((m) => m.of !== name.of)].filter((other) => overlap(name, other))
      problems.push(...covered.map((other) => `${width}px: ${name.of} covers ${other.of}`))
      if (name.x < 0 || name.y < 0 || name.x + name.width > width || name.y + name.height > height) problems.push(`${width}px: ${name.of} leaves the map`)
    })
  }
  expect(problems).toEqual([])
})
