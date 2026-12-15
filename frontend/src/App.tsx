import { Route, Switch, useLocation } from 'wouter'
import { AppBar } from './components/AppBar'
import { ErrorBoundary } from './components/ErrorBoundary'
import { TooltipProvider } from './components/Tooltip'
import { AlliancePage } from './pages/AlliancePage'
import { LandingPage } from './pages/LandingPage'
import { MapPage } from './pages/MapPage'
import { NewAlliancePage } from './pages/NewAlliancePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { PricesPage } from './pages/PricesPage'
import { RoutesPage } from './pages/RoutesPage'
import { UploadDetailPage } from './pages/UploadDetailPage'
import { UploadsPage } from './pages/UploadsPage'

export function App() {
  return (
    <TooltipProvider>
      <AppBar />
      <PageOutlet />
    </TooltipProvider>
  )
}

function PageOutlet() {
  const [location] = useLocation()
  return (
    <ErrorBoundary resetKey={location}>
      <Switch>
        <Route path="/" component={LandingPage} />
        <Route path="/new" component={NewAlliancePage} />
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
