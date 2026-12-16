// Draws src/assets/coastline.svg, the land and the grid of the map, from the
// public-domain Natural Earth coastlines:
//
//   curl -LO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_land.geojson
//   node scripts/generate-coastline.mjs ne_50m_land.geojson
//
// Run it again after a change of src/lib/mapProjection.ts. Needs Node 22.18 or later.
import { readFileSync, writeFileSync } from 'node:fs'
import { CITY_FACTS } from '../src/lib/cityFacts.ts'
import { MAP_AREA, MAP_SIZE, project } from '../src/lib/mapProjection.ts'

/** How far, in map units, the drawing may be off. */
const TOLERANCE = 1.5
/** Islands smaller than this, in square map units, are left out, unless a city is near. */
const MIN_AREA = 60
/** How near, in map units. */
const NEAR = 25
/** Land is cut this far outside the map, in map units, where the cut can't be seen. */
const MARGIN = 60
/** Degrees between the lines of the grid. */
const GRID = 15

/** The part of a ring on one side of a line (Sutherland and Hodgman). */
function cut(ring, inside, crossing) {
  const out = []
  ring.forEach((b, i) => {
    const a = ring.at(i - 1)
    if (inside(a) !== inside(b)) out.push(crossing(a, b))
    if (inside(b)) out.push(b)
  })
  return out
}
const atX = (x) => (a, b) => ({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) })
const atY = (y) => (a, b) => ({ x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y })
const right = MAP_SIZE.width + MARGIN
const bottom = MAP_SIZE.height + MARGIN
function crop(ring) {
  const sides = [
    [(p) => p.x >= -MARGIN, atX(-MARGIN)],
    [(p) => p.x <= right, atX(right)],
    [(p) => p.y >= -MARGIN, atY(-MARGIN)],
    [(p) => p.y <= bottom, atY(bottom)],
  ]
  return sides.reduce((rest, [inside, crossing]) => cut(rest, inside, crossing), ring)
}

function distance(p, a, b) {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (length === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  return Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length
}
/** A line without the points that hardly change it (Douglas and Peucker). */
function simplify(line) {
  if (line.length < 3) return line
  let far = 0
  let most = 0
  for (let i = 1; i < line.length - 1; i++) {
    const d = distance(line[i], line[0], line.at(-1))
    if (d > most) [far, most] = [i, d]
  }
  if (most <= TOLERANCE) return [line[0], line.at(-1)]
  return [...simplify(line.slice(0, far + 1)).slice(0, -1), ...simplify(line.slice(far))]
}
/** A ring is simplified in two halves, since a line needs two ends. */
function simplifyRing(ring) {
  const half = Math.floor(ring.length / 2)
  return [...simplify(ring.slice(0, half + 1)).slice(0, -1), ...simplify([...ring.slice(half), ring[0]]).slice(0, -1)]
}

const area = (ring) => Math.abs(ring.reduce((sum, b, i) => sum + ring.at(i - 1).x * b.y - b.x * ring.at(i - 1).y, 0)) / 2

function toPath(ring) {
  const points = ring.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
  const steps = points.slice(1).map((p, i) => `${p.x - points[i].x} ${p.y - points[i].y}`)
  return `M${points[0].x} ${points[0].y}l${steps.join(' ')}z`.replaceAll(' -', '-')
}

const [source] = process.argv.slice(2)
if (!source) throw new Error('usage: node scripts/generate-coastline.mjs <ne_50m_land.geojson>')
const { features } = JSON.parse(readFileSync(source, 'utf8'))
const cities = Object.values(CITY_FACTS).map((c) => project(c.longitude, c.latitude))
const polygons = features.flatMap(({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates))
const land = polygons
  .flat()
  // The projection has no poles.
  .map((ring) => crop(ring.slice(0, -1).map(([longitude, latitude]) => project(longitude, Math.max(-85, Math.min(85, latitude))))))
  .filter((ring) => ring.length > 2)
  .filter((ring) => area(ring) >= MIN_AREA || cities.some((c) => ring.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < NEAR)))
  .map(simplifyRing)
  .filter((ring) => ring.length > 2)

const firstLine = (from) => Math.ceil(from / GRID) * GRID
const grid = []
for (let longitude = firstLine(MAP_AREA.west); longitude < MAP_AREA.east; longitude += GRID) {
  grid.push(`M${Math.round(project(longitude, 0).x)} 0V${MAP_SIZE.height}`)
}
for (let latitude = firstLine(MAP_AREA.south); latitude < MAP_AREA.north; latitude += GRID) {
  grid.push(`M0 ${Math.round(project(0, latitude).y)}H${MAP_SIZE.width}`)
}

// The lines keep their width when the map is zoomed. The page that uses the parts sets their colours.
const svg = `<!-- Made with Natural Earth (public domain) by scripts/generate-coastline.mjs. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAP_SIZE.width} ${MAP_SIZE.height}">
<path id="grid" vector-effect="non-scaling-stroke" d="${grid.join('')}"/>
<path id="land" vector-effect="non-scaling-stroke" fill-rule="evenodd" d="${land.map(toPath).join('\n')}"/>
</svg>
`
writeFileSync(new URL('../src/assets/coastline.svg', import.meta.url), svg)
console.log(`${land.length} coastlines, ${Math.round(svg.length / 1024)} KB, ${MAP_SIZE.width} × ${MAP_SIZE.height}`)
