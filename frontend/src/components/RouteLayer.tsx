import type { City } from '../api/types'
import { isEmpty, type Sailing } from '../lib/analyzerView'
import { CITY_FACTS } from '../lib/cityFacts'
import { fontScale, useMapFrame } from '../lib/mapFrame'
import { hasRoomForLabels, scaleOf, type Point } from '../lib/mapViewport'
import { besideArc, drawArc, routeArcs } from '../lib/routeMap'
import { CITIES } from '../lib/rules'
import { LegLabel, LegNumber } from './LegLabel'
import styles from './RouteLayer.module.scss'
import { MapDrawing } from './WorldMap'

/** How far an arrow ends from the middle of a stop's marker and of the start's, in pixels at the usual font size: a little more than half their size in the style sheet. */
const STOP_GAP = 9
const START_GAP = 13
/** How long an arrowhead is, in pixels at the usual font size. */
const ARROWHEAD = 11

interface RouteLayerProps {
  cities: City[]
  sailings: Sailing[]
}

/**
 * The layer of the world map with a route: its cities are marked and named, and each sailing is an arc with its number
 * and, where there is room, its cargo. The other cities are only dots.
 */
export function RouteLayer({ cities, sailings }: RouteLayerProps) {
  const { view, frame, detail, place } = useMapFrame()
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
            <g key={i} data-arc data-empty={isEmpty(sailings[i]!) || undefined}>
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
      {arcs.map((arc, i) =>
        hasRoomForLabels(detail) ? (
          <div key={i} className={styles.label} style={{ ...at(arc.middle), transform: besideArc(arc, place(arc.middle), frame) }} data-leg aria-hidden>
            <LegLabel leg={i + 1} sailing={sailings[i]!} />
          </div>
        ) : (
          <div key={i} className={styles.leg} style={at(arc.middle)} data-leg aria-hidden>
            <LegNumber leg={i + 1} />
          </div>
        ),
      )}
    </>
  )
}
