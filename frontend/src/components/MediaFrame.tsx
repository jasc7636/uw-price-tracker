import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { BBox } from '../api/types'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './MediaFrame.module.scss'

type Frame = { url: string; width: number; height: number }
type FrameState = { status: 'loading' } | { status: 'error' } | ({ status: 'done' } & Frame)

/** The image, or the video frame at frameMs grabbed into an image, with its pixel size. */
function useFrame(src: string, kind: 'image' | 'video', frameMs: number | null): FrameState {
  const [state, setState] = useState<FrameState>({ status: 'loading' })
  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    if (kind === 'image') {
      const img = new Image()
      img.onload = () => live && setState({ status: 'done', url: src, width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => live && setState({ status: 'error' })
      img.src = src
      return () => {
        live = false
      }
    }
    let objectUrl: string | null = null
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    video.onloadedmetadata = () => {
      video.currentTime = (frameMs ?? 0) / 1000
    }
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
    video.onerror = () => live && setState({ status: 'error' })
    video.src = src
    return () => {
      live = false
      video.removeAttribute('src')
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, kind, frameMs])
  return state
}

type Marks = { focus: BBox; others: BBox[]; label: ReactNode }

/** The frame with the reading boxed, the rest dimmed and the values as a label. Fills its parent. */
function Overlay({ frame, focus, others, label }: { frame: Frame } & Marks) {
  const { width, height, url } = frame
  const [x, y, w, h] = focus
  const pct = (n: number) => `${n * 100}%`
  const below = (y + h) / height < 0.85
  const labelStyle: CSSProperties = {
    left: pct(x / width),
    ...(below ? { top: pct((y + h) / height) } : { bottom: pct((height - y) / height) }),
  }
  return (
    <>
      <svg className={styles.svg} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Source with the reading marked">
        <image href={url} x={0} y={0} width={width} height={height} />
        <path className={styles.dim} d={`M0 0H${width}V${height}H0Z M${x} ${y}h${w}v${h}h${-w}Z`} />
        {others.map(([ox, oy, ow, oh], i) => (
          <rect key={i} className={styles.other} x={ox} y={oy} width={ow} height={oh} rx={4} />
        ))}
        <rect className={styles.focus} x={x} y={y} width={w} height={h} rx={6} />
      </svg>
      <div className={styles.label} style={labelStyle}>
        {label}
      </div>
    </>
  )
}

/** The frame at its own pixel size (at most the screen width), scrolled to the reading. */
function FullSize({ frame, open, onOpenChange, ...marks }: { frame: Frame; open: boolean; onOpenChange: (open: boolean) => void } & Marks) {
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      const [, y, , h] = marks.focus
      if (!scroller.current || !sheet.current) return
      const centre = ((y + h / 2) / frame.height) * sheet.current.clientHeight
      scroller.current.scrollTop = centre - scroller.current.clientHeight / 2
    })
    return () => cancelAnimationFrame(id)
  }, [open, frame.height, marks.focus])
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Content className={styles.lightbox} aria-describedby={undefined}>
          <Dialog.Title className={styles.hidden}>Source at full size</Dialog.Title>
          <div className={styles.lightboxScroll} ref={scroller} onClick={() => onOpenChange(false)}>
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
  const frame = useFrame(src, kind, frameMs)
  const [fullSize, setFullSize] = useState(false)
  if (frame.status !== 'done') {
    return (
      <div className={styles.frame} style={{ '--aspect': 0.6 } as CSSProperties}>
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
      <button
        type="button"
        className={`${styles.frame} ${styles.zoomable}`}
        style={{ '--aspect': frame.width / frame.height } as CSSProperties}
        onClick={() => setFullSize(true)}
        aria-label="Open at full size"
      >
        <Overlay frame={frame} {...marks} />
        <span className={styles.hint}>
          <Icon name="expand" /> Full size
        </span>
      </button>
      <FullSize frame={frame} open={fullSize} onOpenChange={setFullSize} {...marks} />
    </>
  )
}
