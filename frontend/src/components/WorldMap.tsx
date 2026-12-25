import { useCallback, useRef, type ReactNode } from 'react'
import coastline from '../assets/coastline.svg'
import { MapFrameContext, useMapFrame } from '../lib/mapFrame'
import { detailAt, MAP_SIZE, MAX_ZOOM, MIN_ZOOM, placeIn, scaleOf, seenIn, showing, zoomBy, type Point, type Size, type Viewport } from '../lib/mapViewport'
import { usePanZoom } from '../lib/usePanZoom'
import { Button } from './Button'
import type { IconName } from './Icon'
import styles from './WorldMap.module.scss'

/** How much a click on the zoom buttons zooms. On a phone, one click is enough for the %. */
const ZOOM_STEP = 1.5

/** How much larger than usual the font is that the browser is set to. Badges and names grow with it. */
const fontScale = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16

interface WorldMapProps {
  /** What the map shows first, and after "Reset view"; without it, as much of the map as fits. */
  start?: (frame: Size) => Viewport
  /** The layer on top of the coastline. Its components place HTML elements with `useMapFrame()`, and draw in map units in a `MapDrawing`. */
  children?: ReactNode
}

/** The map of the world, to pan and zoom. What is on it comes from the caller. */
export function WorldMap({ start, children }: WorldMapProps) {
  const element = useRef<HTMLDivElement>(null)
  const { view, frame, change, reset, handlers } = usePanZoom(element, start)
  const place = (position: Point) => placeIn(view, frame, position)
  const show = useCallback((position: Point) => change((view, frame) => showing(view, frame, position)), [change])

  const detail = detailAt((MAP_SIZE.width * scaleOf(view, frame)) / fontScale())
  const seen = seenIn(view, frame)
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
        <MapFrameContext value={{ view, frame, detail, place, show, element }}>
          <MapDrawing>
            <use href={`${coastline}#land`} className={styles.shallows} />
            <use href={`${coastline}#land`} className={styles.land} />
          </MapDrawing>
          {children}
        </MapFrameContext>
      </div>
      <div className={styles.controls} role="group" aria-label="Zoom">
        <ZoomButton icon="plus" label="Zoom in" disabled={view.zoom >= MAX_ZOOM} onClick={() => change((view, frame) => zoomBy(view, frame, ZOOM_STEP))} />
        <ZoomButton icon="minus" label="Zoom out" disabled={view.zoom <= MIN_ZOOM} onClick={() => change((view, frame) => zoomBy(view, frame, 1 / ZOOM_STEP))} />
        <ZoomButton icon="reset" label="Reset view" onClick={reset} />
      </div>
    </div>
  )
}

/** SVG shapes on the map, in map units: they pan and zoom with it. Hidden from screen readers. */
export function MapDrawing({ children }: { children: ReactNode }) {
  const { view, frame } = useMapFrame()
  const seen = seenIn(view, frame)
  return (
    <svg
      className={styles.drawing}
      viewBox={`${view.center.x - seen.width / 2} ${view.center.y - seen.height / 2} ${seen.width} ${seen.height}`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {children}
    </svg>
  )
}

/** `disabled` only says that a click does nothing more: the keyboard stays on the button. */
function ZoomButton({ label, disabled, ...props }: { label: string; icon: IconName; disabled?: boolean; onClick: () => void }) {
  return <Button size="sm" aria-label={label} title={label} aria-disabled={disabled} {...props} />
}
