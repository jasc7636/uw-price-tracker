import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { City } from '../api/types'
import coastline from '../assets/coastline.svg'
import { CITY_FACTS, REGIONS } from '../lib/cityFacts'
import { CHEAP_MAX_PCT, DEAR_MIN_PCT } from '../lib/format'
import { MAP_SIZE, project, type Point } from '../lib/mapProjection'
import type { CityMark } from '../lib/mapView'
import { bestSide, fittingLabels, placeIn, showing, viewOf, WHOLE_MAP } from '../lib/mapViewport'
import { CITIES } from '../lib/rules'
import { usePanZoom } from '../lib/usePanZoom'
import { Button } from './Button'
import styles from './WorldMap.module.scss'

const POSITIONS = Object.fromEntries(CITIES.map((city) => [city, project(CITY_FACTS[city].longitude, CITY_FACTS[city].latitude)])) as Record<City, Point>

/** The map's width, in pixels, below which the markers are small. */
const NEAR_WIDTH = 1000

const percent = (share: number) => `${share * 100}%`

interface WorldMapProps {
  marks: CityMark[]
  /** The city that is open. A new object, also for the same city, brings it into view. */
  opened: { city: City } | null
  /** `marker` is what was clicked. */
  onOpen: (city: City, marker: HTMLElement) => void
}

/** The map of the 40 cities: one marker each, which opens the city. */
export function WorldMap({ marks, opened, onOpen }: WorldMapProps) {
  const frame = useRef<HTMLDivElement>(null)
  const { view, setView, handlers } = usePanZoom(frame)
  /** The width of the frame in pixels; 0 until it was measured. */
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])

  // It may have been opened from elsewhere on the page.
  useEffect(() => {
    if (!opened) return
    frame.current?.scrollIntoView({ block: 'nearest' })
    setView((view) => showing(view, POSITIONS[opened.city]))
  }, [opened, setView])

  const mapWidth = width * view.zoom
  const sides = useMemo(() => {
    const labels = marks.map(({ city, pct }) => ({ key: city, at: POSITIONS[city], text: pct === null ? city : `${city} ${pct}%`, known: pct !== null }))
    // Where both don't fit, a price is worth more than a name.
    return fittingLabels(labels.sort((a, b) => Number(b.known) - Number(a.known)), mapWidth / MAP_SIZE.width)
  }, [marks, mapWidth])

  return (
    <div className={styles.map}>
      <div className={styles.regions} role="group" aria-label="Zoom to">
        <Button size="sm" onPage onClick={() => setView(WHOLE_MAP)}>
          Whole map
        </Button>
        {REGIONS.map((region) => (
          <Button
            key={region}
            size="sm"
            onPage
            onClick={() => setView(viewOf(CITIES.filter((city) => CITY_FACTS[city].region === region).map((city) => POSITIONS[city])))}
          >
            {region}
          </Button>
        ))}
      </div>
      <div
        ref={frame}
        className={styles.frame}
        role="group"
        aria-label="Map of the cities"
        style={{ aspectRatio: `${MAP_SIZE.width} / ${MAP_SIZE.height}` }}
        data-whole={view.zoom === 1 || undefined}
        data-far={mapWidth < NEAR_WIDTH || undefined}
        {...handlers}
      >
        <svg
          className={styles.base}
          viewBox={`${view.left} ${view.top} ${MAP_SIZE.width / view.zoom} ${MAP_SIZE.height / view.zoom}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          <use href={`${coastline}#grid`} className={styles.grid} />
          <use href={`${coastline}#land`} className={styles.shallows} />
          <use href={`${coastline}#land`} className={styles.land} />
        </svg>
        {marks.map(({ city, level, pct, text, disputed }) => {
          const at = placeIn(view, POSITIONS[city])
          const position: CSSProperties = { left: percent(at.x), top: percent(at.y) }
          const side = sides.get(city)
          return (
            <button
              key={city}
              type="button"
              className={styles.marker}
              style={position}
              data-level={level}
              aria-label={`${city}: ${text}${disputed ? ', disputed prices' : ''}`}
              aria-haspopup="dialog"
              aria-expanded={city === opened?.city}
              onClick={(event) => onOpen(city, event.currentTarget)}
              // The keyboard also reaches the cities outside the view.
              onFocus={(event) => event.currentTarget.matches(':focus-visible') && setView((view) => showing(view, POSITIONS[city]))}
            >
              <span className={styles.dot} data-level={level} />
              {disputed && <span className={styles.flag} />}
              <span className={styles.label} data-side={side ?? bestSide(POSITIONS[city])} data-fits={side !== undefined || undefined}>
                {city}
                {pct !== null && <span className={styles.pct}> {pct}%</span>}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** What the markers mean. */
export function MapLegend({ chosenGood }: { chosenGood: boolean }) {
  const levels: [CityMark['level'], string][] = [
    ['buy', `Cheap, ${CHEAP_MAX_PCT}% or less`],
    ['neutral', 'In between'],
    ['sell', `Dear, ${DEAR_MIN_PCT}% or more`],
    ...(chosenGood ? [] : [['unknown', 'Nothing known to be in stock'] as [CityMark['level'], string]]),
    ['none', chosenGood ? 'No price for it' : 'No prices yet'],
  ]
  return (
    <ul className={styles.legend} aria-label="What the markers mean">
      {levels.map(([level, label]) => (
        <li key={level}>
          <span className={styles.dot} data-level={level} /> {label}
        </li>
      ))}
      <li>
        <span className={styles.flag} /> Disputed prices
      </li>
    </ul>
  )
}
