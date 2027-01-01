import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Api } from '../api/client'
import { useApi } from '../api/context'
import type { BBox, Observation } from '../api/types'
import { formatFrameTime } from '../lib/format'
import { placeName, type ReadingBox } from '../lib/readings'
import { isPending } from '../uploads/myUploads'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './MediaFrame.module.scss'

type Size = { width: number; height: number }
type Frame = { url: string } & Size
type FrameState = { status: 'loading' } | { status: 'error' } | ({ status: 'done' } & Frame)

const LOADING: FrameState = { status: 'loading' }

/** The image, with its pixel size. */
function useImage(src: string): FrameState {
  const [loaded, setLoaded] = useState<{ src: string; state: FrameState } | null>(null)
  useEffect(() => {
    let live = true
    const set = (state: FrameState) => live && setLoaded({ src, state })
    const img = new Image()
    img.onload = () => set({ status: 'done', url: src, width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => set({ status: 'error' })
    img.src = src
    return () => {
      live = false
    }
  }, [src])
  // The last image never gets the boxes of the next one.
  return loaded?.src === src ? loaded.state : LOADING
}

/**
 * Where to load the picture of an upload from, with what to say when that
 * fails, or why there is none. Whether a recording has pictures doesn't
 * depend on its file.
 */
function pictureOf(api: Api, upload: Observation, frameMs: number | null): { src: string; unavailable: string } | { missing: string } {
  if (upload.kind === 'image') {
    if (!upload.media_url) return { missing: 'The file is no longer available.' }
    return { src: api.mediaUrl(upload.media_url), unavailable: 'The file is not available.' }
  }
  if (isPending(upload)) return { missing: 'The pictures will be here once the recording was read.' }
  if (frameMs === null) return { missing: 'There are no pictures of this recording.' }
  return { src: api.frameUrl(upload.id, frameMs), unavailable: 'The picture is not available.' }
}

interface Marks {
  /** The readings in this frame. */
  boxes: ReadingBox[]
  /** The ID of the reading that is marked: its box is drawn strongly, the rest is dimmed. One without a box marks nothing. */
  selected: string | null
  /** Shown at the marked reading. */
  label: string
  /** Makes the boxes buttons that select their reading. */
  onSelect?: (readingId: string) => void
  /** Where the marked reading's values were read, to go there when that isn't here. */
  readAt?: { frameMs: number; onOpen: () => void }
}

/** What makes the outline of a box dashed, if its reading's values are from another frame. */
const dashed = ({ matches }: ReadingBox) => (matches ? undefined : true)
const percent = (n: number) => `${n * 100}%`

interface OverlayProps extends Marks {
  frame: Frame
  /** "Read at …" led here: the keyboard goes on from the marked box. */
  followed: RefObject<boolean>
  children?: ReactNode
}

/** The frame with its boxes, and the marked reading's values as a label. Fills its parent. `children` go below the boxes. */
function Overlay({ frame, boxes, selected, label, onSelect, readAt, followed, children }: OverlayProps) {
  const { width, height, url } = frame
  const focus = boxes.find((b) => b.readingId === selected)
  const marked = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (followed.current) marked.current?.focus({ preventScroll: true })
    followed.current = false
  }, [followed])
  return (
    <>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={focus ? 'Source with the reading marked' : 'Source'}
      >
        <image href={url} x={0} y={0} width={width} height={height} />
        {focus && <Dimmed width={width} height={height} around={focus.bbox} />}
        {boxes.map((box) => {
          const [x, y, w, h] = box.bbox
          if (box === focus) return null
          return <rect key={box.readingId} className={focus ? styles.other : styles.plain} data-dashed={dashed(box)} x={x} y={y} width={w} height={h} rx={4} />
        })}
        {focus && <rect className={styles.focus} data-dashed={dashed(focus)} x={focus.bbox[0]} y={focus.bbox[1]} width={focus.bbox[2]} height={focus.bbox[3]} rx={6} />}
      </svg>
      {children}
      {onSelect &&
        boxes.map(({ readingId, title, matches, bbox: [x, y, w, h] }) => (
          <button
            key={readingId}
            ref={readingId === selected ? marked : undefined}
            type="button"
            className={`${styles.box} ${matches ? styles.front : ''}`}
            style={{ left: percent(x / width), top: percent(y / height), width: percent(w / width), height: percent(h / height) }}
            aria-label={placeName(`Select ${title}`, { matches })}
            aria-current={readingId === selected}
            onClick={() => onSelect(readingId)}
          />
        ))}
      {focus && label && (
        <div className={styles.label} style={labelPosition(focus.bbox, frame)}>
          {label}
          {readAt && !focus.matches && (
            <button
              type="button"
              className={styles.readAt}
              onClick={() => {
                followed.current = true
                readAt.onOpen()
              }}
            >
              Read at {formatFrameTime(readAt.frameMs)}
            </button>
          )}
        </div>
      )}
    </>
  )
}

/** Covers everything but the box. */
function Dimmed({ width, height, around: [x, y, w, h] }: { width: number; height: number; around: BBox }) {
  return <path className={styles.dim} d={`M0 0H${width}V${height}H0Z M${x} ${y}h${w}v${h}h${-w}Z`} />
}

/** Below the box, or above it when it is at the bottom of the frame. It starts or ends with the box, where there is more room. */
function labelPosition([x, y, w, h]: BBox, { width, height }: Frame): CSSProperties {
  const below = (y + h) / height < 0.85
  const start = x / width
  const end = (x + w) / width
  return {
    ...(1 - start >= end ? { left: percent(start), maxWidth: percent(1 - start) } : { right: percent(1 - end), maxWidth: percent(end) }),
    ...(below ? { top: percent((y + h) / height) } : { bottom: percent((height - y) / height) }),
  }
}

interface LoadingOverlayProps extends Marks {
  frame: FrameState
  /** What to say when the frame can't be loaded. */
  unavailable: string
  children?: ReactNode
}

/** The frame with its boxes, or why it isn't there. */
function LoadingOverlay({ frame, unavailable, ...overlay }: LoadingOverlayProps) {
  // Outlives the overlay, which goes away until the next frame is loaded: the new one then takes the focus.
  const followed = useRef(false)
  if (frame.status === 'done') return <Overlay frame={frame} followed={followed} {...overlay} />
  if (frame.status === 'error') followed.current = false
  return (
    <div className={styles.placeholder}>
      {frame.status === 'loading' ? (
        <>
          <Icon name="spinner" className={styles.spin} /> Loading…
        </>
      ) : (
        unavailable
      )}
    </div>
  )
}

/**
 * The frame at its own pixel size (at most the screen width), scrolled to the
 * marked reading when it opens and when the next frame is there. Until then it
 * keeps the `size` of the last one.
 */
function FullSize({ size, onClose, ...overlay }: { size: Size; onClose: () => void } & LoadingOverlayProps) {
  const { frame, boxes, selected } = overlay
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const focus = useRef<BBox | undefined>(undefined)
  focus.current = boxes.find((b) => b.readingId === selected)?.bbox
  const url = frame.status === 'done' ? frame.url : null
  useEffect(() => {
    if (!url) return
    const id = requestAnimationFrame(() => {
      if (!focus.current || !scroller.current || !sheet.current) return
      const [, y, , h] = focus.current
      const centre = ((y + h / 2) / size.height) * sheet.current.clientHeight
      scroller.current.scrollTop = centre - scroller.current.clientHeight / 2
    })
    return () => cancelAnimationFrame(id)
  }, [url, size.height])
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Content className={styles.lightbox} aria-describedby={undefined}>
          <Dialog.Title className={styles.hidden}>Source at full size</Dialog.Title>
          <div className={styles.lightboxScroll} ref={scroller} onClick={onClose}>
            <div
              ref={sheet}
              className={styles.lightboxFrame}
              style={{ '--aspect': size.width / size.height, '--natural-width': `${size.width}px` } as CSSProperties}
              onClick={(e) => e.stopPropagation()}
            >
              <LoadingOverlay {...overlay} />
            </div>
          </div>
          <Dialog.Close asChild>
            <Button variant="primary" size="sm" icon="close" className={styles.lightboxClose}>
              Close
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

interface MediaFrameProps extends Marks {
  upload: Observation
  /** The frame of a recording that is shown. Null for a screenshot, and when no reading has a frame. */
  frameMs: number | null
}

/**
 * A screenshot, or the picture of one frame of a recording, with the boxes of
 * the readings on it. It opens at full size. Without one, it says why.
 */
export function MediaFrame({ upload, frameMs, ...marks }: MediaFrameProps) {
  const picture = pictureOf(useApi(), upload, frameMs)
  if ('missing' in picture) return <p className={styles.missing}>{picture.missing}</p>
  return <Picture {...picture} {...marks} />
}

/** The picture with its boxes, or `unavailable` when it can't be loaded. */
function Picture({ src, unavailable, ...marks }: { src: string; unavailable: string } & Marks) {
  const frame = useImage(src)
  const [fullSize, setFullSize] = useState(false)
  // Keeps the size while the next frame is loaded, so that nothing below it jumps.
  const size = useRef<Size>({ width: 3, height: 5 })
  if (frame.status === 'done') size.current = frame
  const { width, height } = size.current
  const overlay = { frame, unavailable, ...marks }
  return (
    <>
      <div className={styles.frame} style={{ '--aspect': width / height } as CSSProperties}>
        <LoadingOverlay {...overlay}>
          <button type="button" className={styles.zoom} onClick={() => setFullSize(true)} aria-label="Open at full size">
            <span className={styles.hint}>
              <Icon name="expand" /> Full size
            </span>
          </button>
        </LoadingOverlay>
      </div>
      {fullSize && <FullSize size={size.current} onClose={() => setFullSize(false)} {...overlay} />}
    </>
  )
}
