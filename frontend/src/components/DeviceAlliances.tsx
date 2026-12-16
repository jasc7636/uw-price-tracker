import { useState, useSyncExternalStore } from 'react'
import { useAccess } from '../access/AccessProvider'
import type { StoredAlliance } from '../access/tokenStore'
import { Badge } from './Badge'
import { Button } from './Button'
import styles from './DeviceAlliances.module.scss'
import { ForgetDialog } from './ForgetDialog'
import { Panel } from './Panel'

/** The alliances stored on this device, to switch to or to forget. */
export function DeviceAlliances() {
  const { alliances, activeId, activate, tokenStore } = useAccess()
  const editTokens = useSyncExternalStore(tokenStore.subscribe, tokenStore.editTokens)
  const [forgetting, setForgetting] = useState<StoredAlliance | null>(null)

  const correctable = (allianceId: string) => tokenStore.myUploads(allianceId).filter((id) => editTokens.has(id)).length

  return (
    <Panel title="This device" text="The alliances whose link was opened here. Forget them on a device that isn't yours.">
      <ul className={styles.list}>
        {alliances.map((alliance) => {
          const { allianceId, name, role, invalid } = alliance
          return (
            <li key={allianceId} className={styles.alliance}>
              <div className={styles.about}>
                <div className={styles.name}>
                  {name} <Badge tone={role === 'admin' ? 'accent' : 'neutral'}>{role === 'admin' ? 'Admin' : 'Member'}</Badge>{' '}
                  {allianceId === activeId && <Badge tone="ok">In use</Badge>}
                </div>
                {invalid && <p className={styles.detail}>The link no longer works. Ask your admin for the new one.</p>}
                <p className={styles.detail}>{correctable(allianceId) || 'None'} of your own uploads can still be corrected from this device.</p>
              </div>
              <div className={styles.actions}>
                {allianceId !== activeId && !invalid && (
                  <Button size="sm" aria-label={`Switch to ${name}`} onClick={() => activate(allianceId)}>
                    Switch
                  </Button>
                )}
                <Button size="sm" aria-label={`Forget ${name}`} onClick={() => setForgetting(alliance)}>
                  Forget
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      {forgetting && <ForgetDialog alliance={forgetting} onClose={() => setForgetting(null)} />}
    </Panel>
  )
}
