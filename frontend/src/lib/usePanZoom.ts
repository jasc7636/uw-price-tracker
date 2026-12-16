import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { Point } from './mapProjection'
import { moveBy, WHOLE_MAP, zoomAt, type Viewport } from './mapViewport'

/** A pointer that moved less than this, in pixels, is a tap. */
const TAP_DISTANCE = 4
const WHEEL_SPEED = 0.002
/** Browsers report a pinch on a trackpad as small turns of the wheel with Ctrl held. */
const TRACKPAD_PINCH_SPEED = 0.01
/** Firefox may count a wheel's turn in lines instead of pixels. */
const PIXELS_PER_LINE = 33

const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
/** A distance, or with `from` a place, in pixels, as a share of the element's size. */
const share = ({ width, height }: DOMRect, { x, y }: Point, from: Point = { x: 0, y: 0 }) => ({
  x: (x - from.x) / width,
  y: (y - from.y) / height,
})

/**
 * Moves and zooms the map in an element: one finger or the mouse moves it, two
 * fingers and the wheel zoom it. A tap stays a click on what is under it.
 */
export function usePanZoom(element: RefObject<HTMLElement | null>) {
  const [view, setView] = useState<Viewport>(WHOLE_MAP)
  const latest = useRef(view)
  latest.current = view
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
      const rect = target.getBoundingClientRect()
      const factor = Math.exp(-pixels * (event.ctrlKey ? TRACKPAD_PINCH_SPEED : WHEEL_SPEED))
      const next = zoomAt(latest.current, factor, share(rect, { x: event.clientX, y: event.clientY }, rect))
      // Where the zoom ends, the page scrolls again.
      if (next.zoom === latest.current.zoom && !event.ctrlKey) return
      event.preventDefault()
      latest.current = next
      setView(next)
    }
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [element])

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || pointers.current.size === 2) return
    if (pointers.current.size === 0) moving.current = false
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const before = pointers.current.get(event.pointerId)
    if (!before) return
    // The button was released outside.
    if (event.buttons === 0) return void pointers.current.delete(event.pointerId)
    const now = { x: event.clientX, y: event.clientY }
    if (!moving.current) {
      if (between(before, now) < TAP_DISTANCE) return
      moving.current = true
    }
    // From here on the pointer belongs to the map: no click follows on a marker.
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, now)

    const rect = event.currentTarget.getBoundingClientRect()
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    setView((view) => {
      if (!other) return moveBy(view, share(rect, now, before))
      const [from, to] = [middle(before, other), middle(now, other)]
      const zoomed = zoomAt(view, between(now, other) / Math.max(1, between(before, other)), share(rect, from, rect))
      return moveBy(zoomed, share(rect, to, from))
    })
  }

  const onPointerEnd = (event: PointerEvent<HTMLElement>) => void pointers.current.delete(event.pointerId)

  return { view, setView, handlers: { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd } }
}
