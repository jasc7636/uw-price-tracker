// The area the map shows, and where a place is on it. scripts/generate-coastline.mjs
// draws the coastline with it too, so generate that again after a change. No
// imports here: Node runs this file as it is.

/** The area of the 40 cities, in degrees. */
export const MAP_AREA = { west: -98, east: 156, south: -47, north: 71 }

/** Fine enough for whole numbers to do in the coastline file, also when zoomed in. */
const UNITS_PER_DEGREE = 20

export interface Point {
  x: number
  y: number
}

/** The Mercator projection's degrees north of the equator: it keeps shapes, and gives crowded Europe more room. */
const northing = (latitude: number) => (Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360)) * 180) / Math.PI

/** A place on the map, in map units from its top left corner. */
export const project = (longitude: number, latitude: number): Point => ({
  x: (longitude - MAP_AREA.west) * UNITS_PER_DEGREE,
  y: (northing(MAP_AREA.north) - northing(latitude)) * UNITS_PER_DEGREE,
})

const corner = project(MAP_AREA.east, MAP_AREA.south)
/** The size of the map in map units. */
export const MAP_SIZE = { width: Math.round(corner.x), height: Math.round(corner.y) }
