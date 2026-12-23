import { useEffect } from 'react'
import { Redirect, Route, Switch, useLocation, useRoute } from 'wouter'
import { AccessProvider, useAccess } from './access/AccessProvider'
import { LinkMessages } from './access/LinkMessages'
import { AppBar } from './components/AppBar'
import { ErrorBoundary } from './components/ErrorBoundary'
import { LeaveGuard } from './components/LeaveGuard'
import { Page } from './components/Page'
import { TooltipProvider } from './components/Tooltip'
import { AlliancePage } from './pages/AlliancePage'
import { LandingPage } from './pages/LandingPage'
import { MapPage } from './pages/MapPage'
import { NewAlliancePage } from './pages/NewAlliancePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { PricesPage } from './pages/PricesPage'
import { RotationPage } from './pages/RotationPage'
import { RoutesPage } from './pages/RoutesPage'
import { UploadDetailPage } from './pages/UploadDetailPage'
import { UploadsPage } from './pages/UploadsPage'
import { UploadsProvider } from './uploads/UploadsProvider'

/** Where an older version kept the user's ship. The analyzer keeps nothing on the device any more. */
const OLD_SHIP_KEY = 'uw.ship'

export function App() {
  useEffect(() => localStorage.removeItem(OLD_SHIP_KEY), [])
  return (
    <AccessProvider>
      <TooltipProvider>
        <UploadsProvider>
          <LeaveGuard>
            <AppBar />
            <LinkMessages />
            <PageOutlet />
          </LeaveGuard>
        </UploadsProvider>
      </TooltipProvider>
    </AccessProvider>
  )
}

function PageOutlet() {
  const [location] = useLocation()
  const [starting] = useRoute('/new')
  const { alliance, link, rotation } = useAccess()
  // First: an admin link that is only just replaced must be shown, whatever else happens.
  if (rotation.step !== 'idle') return <RotationPage rotation={rotation} />
  if (link.step === 'checking') return <Page title="Opening your alliance…" />
  return (
    // A page's data and open dialogs belong to one alliance: another one starts it afresh. Filters in the URL stay.
    // Not so /new: it makes its alliance the active one, and then still has to show the links.
    <ErrorBoundary key={starting ? 'new' : alliance?.allianceId} resetKey={location}>
      <Switch>
        <Route path="/">{alliance ? <Redirect to="/prices" replace /> : <LandingPage />}</Route>
        <Route path="/new" component={NewAlliancePage} />
        {!alliance && (
          <Route>
            <Redirect to="/" replace />
          </Route>
        )}
        <Route path="/prices" component={PricesPage} />
        <Route path="/uploads" component={UploadsPage} />
        <Route path="/uploads/:id" component={UploadDetailPage} />
        <Route path="/routes" component={RoutesPage} />
        <Route path="/map" component={MapPage} />
        <Route path="/alliance" component={AlliancePage} />
        <Route component={NotFoundPage} />
      </Switch>
    </ErrorBoundary>
  )
}
