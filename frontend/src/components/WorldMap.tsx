import { useEffect, useRef } from 'react'
import type { City } from '../api/types'
import coastline from '../assets/coastline.svg'
import { CITY_FACTS } from '../lib/cityFacts'
import { CHEAP_MAX_PCT, DEAR_MIN_PCT } from '../lib/format'
import type { CityMark } from '../lib/mapView'
import { detailAt, MAP_SIZE, MAX_ZOOM, MIN_ZOOM, placeIn, scaleOf, showing, zoomBy } from '../lib/mapViewport'
import { usePanZoom } from '../lib/usePanZoom'
import { Button } from './Button'
import type { IconName } from './Icon'
import styles from './WorldMap.module.scss'

/** How much a click on the zoom buttons zooms. On a phone, one click is enough for the %. */
const ZOOM_STEP = 1.5

/** What the badge of a city says when there is no % to show. */
const NO_PCT: Partial<Record<CityMark['level'], string>> = { none: '?', unknown: '–' }

/** How much larger than usual the font is that the browser is set to. Badges and names grow with it. */
const fontScale = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

interface WorldMapProps {
  marks: CityMark[]
  /** The city that is open. A new object, also for the same city, brings it into view. */
  opened: { city: City } | null
  /** `marker` is what was clicked. */
  onOpen: (city: City, marker: HTMLElement) => void
}

/** The map of the 40 cities: one marker each, which opens the city. */
export function WorldMap({ marks, opened, onOpen }: WorldMapProps) {
  const element = useRef<HTMLDivElement>(null)
  const { view, frame, change, reset, handlers } = usePanZoom(element)

  // It may have been opened from elsewhere on the page.
  useEffect(() => {
    if (!opened) return
    change((view, frame) => showing(view, frame, CITY_FACTS[opened.city].position))
    // Once the map has moved. A phone has no room for the whole map above the city's sheet, but for the city.
    const scrolling = requestAnimationFrame(() => {
      element.current?.scrollIntoView({ block: 'nearest' })
      element.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(scrolling)
  }, [opened, change])

  const scale = scaleOf(view, frame)
  const detail = detailAt((MAP_SIZE.width * scale) / fontScale())
  const hasBadges = detail === 'full' || detail === 'small'
  /** How much of the map is in view, in map units. */
  const seen = { width: frame.width / scale, height: frame.height / scale }
  // Less than a map unit is rounding.
  const fitsAcross = seen.width > MAP_SIZE.width - 1
  const fitsDown = seen.height > MAP_SIZE.height - 1

  return (
    <div className={styles.map}>
      <div
        ref={element}
        className={styles.frame}
        role="group"
        aria-label="Map of the cities"
        style={{ aspectRatio: `${MAP_SIZE.width} / ${MAP_SIZE.height}` }}
        data-detail={detail}
        data-fits={fitsDown ? (fitsAcross ? 'whole' : 'height') : undefined}
        {...handlers}
      >
        <svg
          className={styles.base}
          viewBox={`${view.center.x - seen.width / 2} ${view.center.y - seen.height / 2} ${seen.width} ${seen.height}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          <use href={`${coastline}#land`} className={styles.shallows} />
          <use href={`${coastline}#land`} className={styles.land} />
        </svg>
        {marks.map(({ city, level, pct, text, disputed }) => {
          const { position, nameSide } = CITY_FACTS[city]
          const { x, y } = placeIn(view, frame, position)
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
              onFocus={(event) => event.currentTarget.matches(':focus-visible') && change((view, frame) => showing(view, frame, position))}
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
        })}
      </div>
      <div className={styles.controls} role="group" aria-label="Zoom">
        <ZoomButton icon="plus" label="Zoom in" disabled={view.zoom >= MAX_ZOOM} onClick={() => change((view, frame) => zoomBy(view, frame, ZOOM_STEP))} />
        <ZoomButton icon="minus" label="Zoom out" disabled={view.zoom <= MIN_ZOOM} onClick={() => change((view, frame) => zoomBy(view, frame, 1 / ZOOM_STEP))} />
        <ZoomButton icon="reset" label="Reset view" onClick={reset} />
      </div>
    </div>
  )
}

/** `disabled` only says that a click does nothing more: the keyboard stays on the button. */
function ZoomButton({ label, disabled, ...props }: { label: string; icon: IconName; disabled?: boolean; onClick: () => void }) {
  return <Button size="sm" aria-label={label} title={label} aria-disabled={disabled} {...props} />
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
