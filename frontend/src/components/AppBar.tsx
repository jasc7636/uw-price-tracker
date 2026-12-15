import { Link, useLocation } from 'wouter'
import styles from './AppBar.module.scss'
import { ButtonLink } from './Button'
import { Icon } from './Icon'

const NAV = [
  { label: 'Prices', href: '/prices' },
  { label: 'Uploads', href: '/uploads' },
  { label: 'Analyzer', href: '/routes' },
  { label: 'Map', href: '/map' },
  { label: 'Alliance', href: '/alliance' },
]

/** A nav entry is current on its own page and on the pages below it (/uploads/:id). */
const isCurrent = (location: string, href: string) => location === href || location.startsWith(`${href}/`)

export function AppBar({ alliance = null }: { alliance?: string | null }) {
  const [location] = useLocation()
  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <div className={styles.brand}>
          <Icon name="compass" className={styles.mark} />
          <div>
            <div className={styles.title}>Market Ledger</div>
            <div className={styles.alliance}>{alliance ? `${alliance} · Uncharted Waters` : 'Uncharted Waters'}</div>
          </div>
        </div>
        <nav className={styles.nav} aria-label="Main">
          {NAV.map(({ label, href }) => (
            <Link key={href} className={styles.link} href={href} aria-current={isCurrent(location, href) ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <ButtonLink href="/uploads" variant="primary" icon="upload" aria-label="Upload screenshots">
          <span className={styles.uploadLabel}>Upload</span>
        </ButtonLink>
      </div>
    </header>
  )
}
