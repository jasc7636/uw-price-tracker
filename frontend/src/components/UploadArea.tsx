import { useEffect, useState } from 'react'
import { useUploads } from '../uploads/UploadsProvider'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './UploadArea.module.scss'

/** Where files are added: picked, dropped anywhere on the page, or pasted. */
export function UploadArea() {
  const { queue, pickFiles } = useUploads()
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const add = (event: Event, data: DataTransfer | null) => {
      if (!data || data.files.length === 0) return
      event.preventDefault()
      queue.add([...data.files])
    }
    const onPaste = (event: ClipboardEvent) => add(event, event.clipboardData)
    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      // Without this the browser opens the dropped file instead.
      event.preventDefault()
      setDragging(true)
    }
    const onDragLeave = (event: DragEvent) => {
      // Null when the pointer leaves the window, not just an element.
      if (!event.relatedTarget) setDragging(false)
    }
    const onDrop = (event: DragEvent) => {
      setDragging(false)
      add(event, event.dataTransfer)
    }
    window.addEventListener('paste', onPaste)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [queue])

  return (
    <section className={`${styles.area} ${dragging ? styles.dragging : ''}`} aria-label="Add files">
      <Icon name="image" className={styles.icon} />
      <Button variant="primary" icon="upload" onClick={pickFiles}>
        Choose files
      </Button>
      <p className={styles.hint}>
        Screenshots (PNG, JPG, WebP) and screen recordings (MP4, MOV), several at once.
        <span className={styles.desktop}> You can also drop files on this page, or paste a screenshot.</span>
      </p>
    </section>
  )
}
