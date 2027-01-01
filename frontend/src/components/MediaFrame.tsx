import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Api } from '../api/client'
import { useApi } from '../api/context'
import type { BBox, Observation } from '../api/types'
import type { ReadingBox } from '../lib/readings'
import { isPending } from '../uploads/myUploads'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './MediaFrame.module.scss'

type Frame = { url: string; width: number; height: number }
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
}

const percent = (n: number) => `${n * 100}%`

/** The frame with its boxes, and the marked reading's values as a label. Fills its parent. `children` go below the boxes. */
function Overlay({ frame, boxes, selected, label, onSelect, children }: { frame: Frame; children?: ReactNode } & Marks) {
  const { width, height, url } = frame
  const focus = boxes.find((b) => b.readingId === selected)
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
        {boxes.map(({ readingId, bbox: [x, y, w, h] }) =>
          readingId === selected ? null : <rect key={readingId} className={focus ? styles.other : styles.plain} x={x} y={y} width={w} height={h} rx={4} />,
        )}
        {focus && <rect className={styles.focus} x={focus.bbox[0]} y={focus.bbox[1]} width={focus.bbox[2]} height={focus.bbox[3]} rx={6} />}
      </svg>
      {children}
      {onSelect &&
        boxes.map(({ readingId, title, bbox: [x, y, w, h] }) => (
          <button
            key={readingId}
            type="button"
            className={styles.box}
            style={{ left: percent(x / width), top: percent(y / height), width: percent(w / width), height: percent(h / height) }}
            aria-label={`Select ${title}`}
            aria-current={readingId === selected}
            onClick={() => onSelect(readingId)}
          />
        ))}
      {focus && label && (
        <div className={styles.label} style={labelPosition(focus.bbox, frame)}>
          {label}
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

/** The frame at its own pixel size (at most the screen width), scrolled to the marked reading when it opens. */
function FullSize({ frame, onClose, ...marks }: { frame: Frame; onClose: () => void } & Marks) {
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const focus = useRef(marks.boxes.find((b) => b.readingId === marks.selected)?.bbox)
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (!focus.current || !scroller.current || !sheet.current) return
      const [, y, , h] = focus.current
      const centre = ((y + h / 2) / frame.height) * sheet.current.clientHeight
      scroller.current.scrollTop = centre - scroller.current.clientHeight / 2
    })
    return () => cancelAnimationFrame(id)
  }, [frame.height])
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Content className={styles.lightbox} aria-describedby={undefined}>
          <Dialog.Title className={styles.hidden}>Source at full size</Dialog.Title>
          <div className={styles.lightboxScroll} ref={scroller} onClick={onClose}>
            <div
              ref={sheet}
              className={styles.lightboxFrame}
              style={{ '--aspect': frame.width / frame.height, '--natural-width': `${frame.width}px` } as CSSProperties}
              onClick={(e) => e.stopPropagation()}
            >
              <Overlay frame={frame} {...marks} />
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
  const aspect = useRef(0.6)
  if (frame.status === 'done') aspect.current = frame.width / frame.height
  const style = { '--aspect': aspect.current } as CSSProperties
  if (frame.status !== 'done') {
    return (
      <div className={styles.frame} style={style}>
        <div className={styles.placeholder}>
          {frame.status === 'loading' ? (
            <>
              <Icon name="spinner" className={styles.spin} /> Loading…
            </>
          ) : (
            unavailable
          )}
        </div>
      </div>
    )
  }
  return (
    <>
      <div className={styles.frame} style={style}>
        <Overlay frame={frame} {...marks}>
          <button type="button" className={styles.zoom} onClick={() => setFullSize(true)} aria-label="Open at full size">
            <span className={styles.hint}>
              <Icon name="expand" /> Full size
            </span>
          </button>
        </Overlay>
      </div>
      {fullSize && <FullSize frame={frame} onClose={() => setFullSize(false)} {...marks} />}
    </>
  )
}
