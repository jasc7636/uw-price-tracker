import type { City } from '../api/types'
import { CITY_FACTS } from '../lib/cityFacts'
import { fontScale, useMapFrame } from '../lib/mapFrame'
import { scaleOf, type Point } from '../lib/mapViewport'
import { drawArc, routeArcs } from '../lib/routeMap'
import { CITIES } from '../lib/rules'
import styles from './RouteLayer.module.scss'
import { MapDrawing } from './WorldMap'

/** How far an arrow ends from the middle of a stop's marker and of the start's, in pixels at the usual font size: a little more than half their size in the style sheet. */
const STOP_GAP = 9
const START_GAP = 13
/** How long an arrowhead is, in pixels at the usual font size. */
const ARROWHEAD = 11

/** The layer of the world map with a route: its cities are marked and named, and each sailing is an arc with its number. The other cities are only dots. */
export function RouteLayer({ cities }: { cities: City[] }) {
  const { view, frame, place } = useMapFrame()
  const at = (position: Point) => {
    const { x, y } = place(position)
    return { left: x, top: y }
  }
  /** Map units per pixel, at the usual font size. */
  const unit = fontScale() / scaleOf(view, frame)
  const arcs = routeArcs(cities)
  const [start] = cities
  return (
    <>
      {CITIES.filter((city) => !cities.includes(city)).map((city) => (
        <span key={city} className={styles.dot} style={at(CITY_FACTS[city].position)} data-off-route aria-hidden />
      ))}
      <MapDrawing>
        {arcs.map((arc, i) => {
          const { line, arrowhead } = drawArc(arc, (arc.destination === start ? START_GAP : STOP_GAP) * unit, ARROWHEAD * unit)
          return (
            <g key={i} data-arc>
              <path className={styles.arc} d={line} />
              <polygon className={styles.arrowhead} points={arrowhead} data-arrowhead />
            </g>
          )
        })}
      </MapDrawing>
      {[...new Set(cities)].map((city) => (
        <span
          key={city}
          className={styles.stop}
          style={at(CITY_FACTS[city].position)}
          role="img"
          aria-label={city === start ? `${city}, start` : city}
          data-start={city === start || undefined}
        >
          <span className={styles.name} data-side={CITY_FACTS[city].nameSide}>
            {city}
          </span>
        </span>
      ))}
      {arcs.map(({ start, destination, middle }, i) => (
        <span key={i} className={styles.leg} style={at(middle)} role="img" aria-label={`Sailing ${i + 1}: ${start} to ${destination}`}>
          {i + 1}
        </span>
      ))}
    </>
  )
}
