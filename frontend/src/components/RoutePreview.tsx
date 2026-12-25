import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import type { Route, RouteQuestion } from '../api/types'
import { sailingsOf } from '../lib/analyzerView'
import { hasRoomForLabels, type Detail } from '../lib/mapViewport'
import { citiesOf, routeView } from '../lib/routeMap'
import { Button } from './Button'
import { LegLabel } from './LegLabel'
import { RouteLayer } from './RouteLayer'
import styles from './RoutePreview.module.scss'
import { RouteGains, RouteName } from './RouteSummary'
import { WorldMap } from './WorldMap'

interface RoutePreviewProps {
  route: Route
  /** The goods on board before the route. */
  onBoard: RouteQuestion['onBoard']
  onClose: () => void
  /** Moves the focus to where it belongs once the dialog is gone, whoever closed it. */
  onReturnFocus: () => void
}

/** A large dialog with a route on the map. What each sailing carries is on its arc, or in a list under the map where there is no room for that. */
export function RoutePreview({ route, onBoard, onClose, onReturnFocus }: RoutePreviewProps) {
  const cities = citiesOf(route)
  const sailings = sailingsOf(route, onBoard)
  const [detail, setDetail] = useState<Detail>('full')
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scrim} />
        <Dialog.Content className={styles.dialog} aria-describedby={undefined} onCloseAutoFocus={onReturnFocus}>
          <header className={styles.head}>
            <Dialog.Title className={styles.title}>
              <RouteName route={route} />
            </Dialog.Title>
            <div className={styles.gains}>
              <RouteGains route={route} />
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" icon="close" aria-label="Close" />
            </Dialog.Close>
          </header>
          <div className={styles.map}>
            <WorldMap fill start={(frame) => routeView(cities, frame)} onDetail={setDetail}>
              <RouteLayer cities={cities} sailings={sailings} />
            </WorldMap>
          </div>
          {/* Always there for screen readers, which hear nothing of the arcs. */}
          <ol className={styles.sailings} aria-label="Sailings" data-hidden={hasRoomForLabels(detail) || undefined}>
            {sailings.map((sailing, i) => (
              <li key={i} className={styles.sailing}>
                <span className={styles.spoken}>{`Sailing ${i + 1}: ${sailing.start} to ${sailing.destination}`}</span> <LegLabel leg={i + 1} sailing={sailing} />
              </li>
            ))}
          </ol>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
