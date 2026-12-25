import * as Dialog from '@radix-ui/react-dialog'
import type { Route } from '../api/types'
import { citiesOf, routeView } from '../lib/routeMap'
import { Button } from './Button'
import { RouteLayer } from './RouteLayer'
import styles from './RoutePreview.module.scss'
import { RouteGains, RouteName } from './RouteSummary'
import { WorldMap } from './WorldMap'

interface RoutePreviewProps {
  route: Route
  /** What opened it: it gets the focus back. */
  button: HTMLElement
  onClose: () => void
}

/** A large dialog with a route on the map. */
export function RoutePreview({ route, button, onClose }: RoutePreviewProps) {
  const cities = citiesOf(route)
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scrim} />
        <Dialog.Content className={styles.dialog} aria-describedby={undefined} onCloseAutoFocus={() => button.focus()}>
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
            <WorldMap fill start={(frame) => routeView(cities, frame)}>
              <RouteLayer cities={cities} />
            </WorldMap>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
