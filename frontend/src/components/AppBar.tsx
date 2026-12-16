import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'wouter'
import { useAccess } from '../access/AccessProvider'
import { useStartUpload } from '../uploads/useStartUpload'
import styles from './AppBar.module.scss'
import { Button } from './Button'
import { Select } from './Field'
import { Icon } from './Icon'
import { useLeave } from './LeaveGuard'

const NAV = [
  { label: 'Prices', href: '/prices' },
  { label: 'Uploads', href: '/uploads' },
  { label: 'Analyzer', href: '/routes' },
  { label: 'Map', href: '/map' },
  { label: 'Alliance', href: '/alliance' },
]

/** A nav entry is current on its own page and on the pages below it (/uploads/:id). */
const isCurrent = (location: string, href: string) => location === href || location.startsWith(`${href}/`)

function UploadButton() {
  const startUpload = useStartUpload()
  return (
    <Button variant="primary" icon="upload" aria-label="Upload screenshots" onClick={startUpload}>
      <span className={styles.uploadLabel}>Upload</span>
    </Button>
  )
}

/** The app's header. Its links need an alliance, so they show only with one. */
export function AppBar() {
  const { alliance, alliances, activeId, activate } = useAccess()
  const [location] = useLocation()
  const leave = useLeave()
  const switcher = alliances.length > 1
  const bar = useRef<HTMLElement>(null)
  // The header stays in view, and how many rows it has depends on the screen and the
  // alliances. `$header-height` is for what must fit below it.
  useEffect(() => {
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty('--header-height', `${bar.current!.offsetHeight}px`))
    observer.observe(bar.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <header ref={bar} className={styles.bar}>
      <div className={styles.inner}>
        <div className={styles.brand}>
          <Icon name="compass" className={styles.mark} />
          <div>
            <div className={styles.title}>Market Ledger</div>
            <div className={styles.alliance}>{alliance && !switcher ? `${alliance.name} · Uncharted Waters` : 'Uncharted Waters'}</div>
          </div>
        </div>
        {switcher && (
          <div className={styles.switcher}>
            <Select
              label="Alliance"
              value={activeId}
              onChange={(id) => id && leave(() => activate(id))}
              options={alliances.map((a) => ({ value: a.allianceId, label: a.invalid ? `${a.name} (link no longer works)` : a.name }))}
            />
          </div>
        )}
        {alliance && (
          <>
            <nav className={styles.nav} aria-label="Main">
              {NAV.map(({ label, href }) => (
                <Link key={href} className={styles.link} href={href} aria-current={isCurrent(location, href) ? 'page' : undefined}>
                  {label}
                </Link>
              ))}
            </nav>
            <UploadButton />
          </>
        )}
      </div>
    </header>
  )
}
