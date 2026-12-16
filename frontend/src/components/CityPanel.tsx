import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef } from 'react'
import type { City, Price } from '../api/types'
import { CITY_FACTS } from '../lib/cityFacts'
import { formatAgo } from '../lib/format'
import { cheapestFirst } from '../lib/mapView'
import { useStartUpload } from '../uploads/useStartUpload'
import { Badge } from './Badge'
import { Button, ButtonLink } from './Button'
import styles from './CityPanel.module.scss'
import { PriceRows } from './PriceTable'

interface CityPanelProps {
  city: City
  /** This cycle's prices of the city. */
  prices: Price[]
  /** When the city was last read in this cycle; null when it wasn't. */
  lastRead: string | null
  onOpenPrice: (price: Price) => void
  onClose: () => void
}

/**
 * One city of the map and its prices: a sheet at the bottom of a phone, a panel
 * beside the map on a wide screen. The map stays usable, so that another city
 * can be opened right away.
 */
export function CityPanel({ city, prices, lastRead, onOpenPrice, onClose }: CityPanelProps) {
  const startUpload = useStartUpload()
  const title = useRef<HTMLHeadingElement>(null)
  // Also when another city takes the place of this one. The map scrolls itself into view.
  useEffect(() => title.current?.focus({ preventScroll: true }), [city])

  const soldHere = prices.filter((p) => p.current_stock != null).length
  const disputed = prices.filter((p) => p.conflict).length
  return (
    <Dialog.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Content
        className={styles.panel}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <header className={styles.head}>
          <div>
            <Dialog.Title ref={title} tabIndex={-1} className={styles.title}>
              {city}
            </Dialog.Title>
            <p className={styles.specialty}>Specialty: {CITY_FACTS[city].specialty}</p>
          </div>
          <Dialog.Close asChild>
            <Button variant="ghost" icon="close" aria-label="Close" />
          </Dialog.Close>
        </header>
        {prices.length > 0 ? (
          <>
            <div className={styles.facts}>
              <p>
                {prices.length === 1 ? '1 price known' : `${prices.length} prices known`} · {soldHere} sold here
              </p>
              {disputed > 0 && (
                <Badge tone="conflict" icon="alert">
                  {disputed} disputed
                </Badge>
              )}
              {lastRead && <p>Last read {formatAgo(lastRead)}</p>}
            </div>
            <div className={styles.prices}>
              <PriceRows prices={cheapestFirst(prices)} onOpen={onOpenPrice} hideCity />
            </div>
            <ButtonLink href={`/prices?${new URLSearchParams({ city })}`} iconAfter="arrowRight">
              See in market list
            </ButtonLink>
          </>
        ) : (
          <>
            <p className={styles.empty}>No prices yet this cycle.</p>
            <Button variant="primary" icon="upload" onClick={startUpload}>
              Upload a screenshot
            </Button>
          </>
        )}
      </Dialog.Content>
    </Dialog.Root>
  )
}
