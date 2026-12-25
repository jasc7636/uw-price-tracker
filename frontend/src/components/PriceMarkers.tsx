import { useEffect } from 'react'
import type { City } from '../api/types'
import { CITY_FACTS } from '../lib/cityFacts'
import { CHEAP_MAX_PCT, DEAR_MIN_PCT } from '../lib/format'
import { useMapFrame } from '../lib/mapFrame'
import type { CityMark } from '../lib/mapView'
import { hasRoomForLabels } from '../lib/mapViewport'
import styles from './PriceMarkers.module.scss'

/** What the badge of a city says when there is no % to show. */
const NO_PCT: Partial<Record<CityMark['level'], string>> = { none: '?', unknown: '–' }

interface PriceMarkersProps {
  marks: CityMark[]
  /** The city that is open. A new object, also for the same city, brings it into view. */
  opened: { city: City } | null
  /** `marker` is what was clicked. */
  onOpen: (city: City, marker: HTMLElement) => void
}

/** The layer of the world map with the prices: one marker for each city, which opens the city. */
export function PriceMarkers({ marks, opened, onOpen }: PriceMarkersProps) {
  const { detail, place, show, element } = useMapFrame()

  // It may have been opened from elsewhere on the page.
  useEffect(() => {
    if (!opened) return
    show(CITY_FACTS[opened.city].position)
    // Once the map has moved. A phone has no room for the whole map above the city's sheet, but for the city.
    const scrolling = requestAnimationFrame(() => {
      element.current?.scrollIntoView({ block: 'nearest' })
      element.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(scrolling)
  }, [opened, show, element])

  const hasBadges = hasRoomForLabels(detail)

  return marks.map(({ city, level, pct, text, disputed }) => {
    const { position, nameSide } = CITY_FACTS[city]
    const { x, y } = place(position)
    return (
      <button
        key={city}
        type="button"
        className={styles.marker}
        style={{ left: x, top: y }}
        aria-label={`${city}: ${text}${disputed ? ', disputed prices' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={city === opened?.city}
        onClick={(event) => onOpen(city, event.currentTarget)}
        // The keyboard also reaches the cities outside the view.
        onFocus={(event) => event.currentTarget.matches(':focus-visible') && show(position)}
      >
        <span className={styles.badge} data-level={level} data-disputed={disputed || undefined}>
          {hasBadges && (pct === null ? NO_PCT[level] : `${pct}%`)}
          {disputed && <span className={styles.tape} />}
        </span>
        <span className={styles.name} data-side={nameSide}>
          {city}
        </span>
      </button>
    )
  })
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
          <span className={styles.badge} data-level={level}>
            {NO_PCT[level] ?? '%'}
          </span>
          {label}
        </li>
      ))}
      <li>
        <span className={styles.badge} data-level="none" data-disputed>
          <span className={styles.tape} />
        </span>
        Disputed prices
      </li>
    </ul>
  )
}
