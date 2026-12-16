import { useCallback } from 'react'
import { useAccess } from '../access/AccessProvider'
import { useApi } from '../api/context'
import { AdminLink } from '../components/AdminLink'
import { AllianceLink } from '../components/AllianceLink'
import { ButtonLink } from '../components/Button'
import { CycleBar } from '../components/CycleBar'
import { DeviceAlliances } from '../components/DeviceAlliances'
import { LoadState } from '../components/LoadState'
import { ManageAlliance } from '../components/ManageAlliance'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { formatDate } from '../lib/format'
import { useCycleData } from '../lib/useCycleData'
import styles from './AlliancePage.module.scss'

/** The active alliance: how complete its prices are, the link for its members, what only admins can do, and the alliances on this device. */
export function AlliancePage() {
  const api = useApi()
  const { alliance: stored } = useAccess()
  const load = useCallback(async () => {
    const [alliance, coverage] = await Promise.all([api.getAlliance(), api.getCoverage()])
    return { alliance, coverage }
  }, [api])
  const { data, tryAgain } = useCycleData(load, ({ coverage }) => coverage.valid_until)

  const role = stored?.role === 'admin' ? 'You are an admin.' : 'You are a member.'
  return (
    <Page
      title={stored?.name ?? 'Alliance'}
      subtitle={data.status === 'done' ? `Started on ${formatDate(data.value.alliance.created_at)}. ${role}` : role}
    >
      <LoadState status={data.status} loading="Loading the alliance…" failed="The alliance could not be loaded." onTryAgain={tryAgain} />
      {data.status === 'done' && (
        <>
          <CycleBar validUntil={data.value.coverage.valid_until} stats={data.value.alliance.stats} detailed />
          <div className={styles.panels}>
            <Panel title="Coverage" text="A screenshot of a city's market adds its prices, until the next reset.">
              <p className={styles.coverage}>
                {data.value.coverage.summary.with_prices} of {data.value.coverage.summary.cities_total} cities have prices
              </p>
              <div>
                <ButtonLink href="/map" iconAfter="arrowRight">
                  See the map
                </ButtonLink>
              </div>
            </Panel>
            <Panel title="Invite members" text="Anyone with this link can see the prices and upload screenshots.">
              <AllianceLink kind="member" url={data.value.alliance.member_url} share={data.value.alliance.name} />
            </Panel>
          </div>
        </>
      )}
      {stored?.role === 'admin' && (
        <div className={styles.panels}>
          <AdminLink key={stored.token} token={stored.token} />
          <ManageAlliance alliance={stored} />
        </div>
      )}
      <DeviceAlliances />
    </Page>
  )
}
