import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { BBox } from '../api/types'
import type { ReadingBox } from '../lib/readings'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './MediaFrame.module.scss'

type Frame = { url: string; width: number; height: number }
type FrameState = { status: 'loading' } | { status: 'error' } | ({ status: 'done' } & Frame)

/** The image, with its pixel size. Null: there is none to load. */
function useImage(src: string | null): FrameState {
  const [state, setState] = useState<FrameState>({ status: 'loading' })
  useEffect(() => {
    if (src === null) return
    let live = true
    setState({ status: 'loading' })
    const img = new Image()
    img.onload = () => live && setState({ status: 'done', url: src, width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => live && setState({ status: 'error' })
    img.src = src
    return () => {
      live = false
    }
  }, [src])
  return state
}

/** The frame of the video at frameMs, grabbed into an image. The video is loaded once for all of its frames. Null: there is none to load. */
function useVideoFrame(src: string | null, frameMs: number): FrameState {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [state, setState] = useState<FrameState>({ status: 'loading' })

  useEffect(() => {
    if (src === null) return
    setState({ status: 'loading' })
    const loading = document.createElement('video')
    loading.muted = true
    loading.preload = 'auto'
    loading.onloadedmetadata = () => setVideo(loading)
    loading.onerror = () => {
      setVideo(null)
      setState({ status: 'error' })
    }
    loading.src = src
    return () => {
      loading.onloadedmetadata = loading.onerror = null
      loading.removeAttribute('src')
      setVideo(null)
    }
  }, [src])

  useEffect(() => {
    if (!video) return
    let live = true
    let objectUrl: string | null = null
    setState({ status: 'loading' })
    video.onseeked = () => {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d')?.drawImage(video, 0, 0)
      canvas.toBlob((blob) => {
        if (!blob || !live) return
        objectUrl = URL.createObjectURL(blob)
        setState({ status: 'done', url: objectUrl, width: canvas.width, height: canvas.height })
      })
    }
    // frameMs is rounded: the frame may start up to half a millisecond later.
    video.currentTime = (frameMs + 1) / 1000
    return () => {
      live = false
      video.onseeked = null
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [video, frameMs])

  return state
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

/** A screenshot, or one frame of a recording, with the readings taken from it. It opens at full size. */
export function MediaFrame({
  src,
  kind,
  frameMs,
  ...marks
}: {
  src: string
  kind: 'image' | 'video'
  frameMs: number | null
} & Marks) {
  const image = useImage(kind === 'image' ? src : null)
  const videoFrame = useVideoFrame(kind === 'video' ? src : null, frameMs ?? 0)
  const frame = kind === 'video' ? videoFrame : image
  const [fullSize, setFullSize] = useState(false)
  // Keeps the size while the next frame is looked for, so that nothing below it jumps.
  const aspect = useRef(0.6)
  if (frame.status === 'done') aspect.current = frame.width / frame.height
  const style = { '--aspect': aspect.current } as CSSProperties
  if (frame.status !== 'done') {
    return (
      <div className={styles.frame} style={style}>
        <div className={styles.placeholder}>
          {frame.status === 'loading' ? (
            <>
              <Icon name="spinner" className={styles.spin} /> {kind === 'video' ? 'Finding the frame…' : 'Loading…'}
            </>
          ) : (
            'The file is not available.'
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
