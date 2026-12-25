import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { MAP_SIZE, moveBy, startView, within, zoomBy, type Point, type Size, type Viewport } from './mapViewport'

/** A pointer that moved less than this, in pixels, is a tap. */
const TAP_DISTANCE = 4
const WHEEL_SPEED = 0.002
/** Browsers report a pinch on a trackpad as small turns of the wheel with Ctrl held. */
const TRACKPAD_PINCH_SPEED = 0.01
/** Firefox may count a wheel's turn in lines instead of pixels. */
const PIXELS_PER_LINE = 33

const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
/** Where the inside of an element begins, in the window: behind its border. */
function cornerOf(element: HTMLElement): Point {
  const { left, top } = element.getBoundingClientRect()
  return { x: left + element.clientLeft, y: top + element.clientTop }
}
const placeOf = ({ clientX, clientY }: MouseEvent | PointerEvent) => ({ x: clientX, y: clientY })

/**
 * Moves and zooms the map in an element: one finger or the mouse moves it, two
 * fingers and the wheel zoom it. A tap stays a click on what is under it. `start`
 * is what it shows first, and after a reset.
 */
export function usePanZoom(element: RefObject<HTMLElement | null>, start: (frame: Size) => Viewport = startView) {
  /** The size of the element; that of the map until it was measured. */
  const [frame, setFrame] = useState<Size>(MAP_SIZE)
  /** Null: where the map starts. */
  const [chosen, setChosen] = useState<Viewport | null>(null)
  const view = within(chosen ?? start(frame), frame)
  /** Several events may come before the next render. */
  const latest = useRef({ view, frame })
  latest.current = { view, frame }
  const change = useCallback((next: (view: Viewport, frame: Size) => Viewport) => {
    const { view, frame } = latest.current
    latest.current = { view: next(view, frame), frame }
    setChosen(latest.current.view)
  }, [])
  const reset = useCallback(() => setChosen(null), [])

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      // Nothing can be placed in a frame that isn't shown.
      if (width > 0 && height > 0) setFrame({ width, height })
    })
    observer.observe(element.current!)
    return () => observer.disconnect()
  }, [element])

  /** Where each finger, or the mouse while its button is down, was last. */
  const pointers = useRef(new Map<number, Point>())
  /** The map follows the pointers: they are not a tap any more. */
  const moving = useRef(false)

  // Not as a prop: React listens to the wheel passively, and then the page would scroll too.
  useEffect(() => {
    const target = element.current
    if (!target) return
    const onWheel = (event: WheelEvent) => {
      const pixels = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? PIXELS_PER_LINE : 1)
      const factor = Math.exp(-pixels * (event.ctrlKey ? TRACKPAD_PINCH_SPEED : WHEEL_SPEED))
      const { view, frame } = latest.current
      const next = zoomBy(view, frame, factor, minus(placeOf(event), cornerOf(target)))
      // Where the zoom ends, the page scrolls again.
      if (next.zoom === view.zoom && !event.ctrlKey) return
      event.preventDefault()
      change(() => next)
    }
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [element, change])

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || pointers.current.size === 2) return
    if (pointers.current.size === 0) moving.current = false
    pointers.current.set(event.pointerId, placeOf(event))
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const before = pointers.current.get(event.pointerId)
    if (!before) return
    // The button was released outside.
    if (event.buttons === 0) return void pointers.current.delete(event.pointerId)
    const now = placeOf(event)
    if (!moving.current) {
      if (between(before, now) < TAP_DISTANCE) return
      moving.current = true
    }
    // From here on the pointer belongs to the map: no click follows on a marker.
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, now)

    const corner = cornerOf(event.currentTarget)
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    change((view, frame) => {
      if (!other) return moveBy(view, frame, minus(now, before))
      const [from, to] = [middle(before, other), middle(now, other)]
      const zoomed = zoomBy(view, frame, between(now, other) / Math.max(1, between(before, other)), minus(from, corner))
      return moveBy(zoomed, frame, minus(to, from))
    })
  }

  const onPointerEnd = (event: PointerEvent<HTMLElement>) => void pointers.current.delete(event.pointerId)

  return { view, frame, change, reset, handlers: { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd } }
}
