import type { AllianceLinks } from '../api/types'
import { AllianceLink } from './AllianceLink'
import styles from './NewLinks.module.scss'
import { Panel } from './Panel'
import { Warning } from './Warning'

/** Both links of an alliance, fresh from the server, with the warning to save the admin link now. */
export function NewLinks({ name, links }: { name: string; links: AllianceLinks }) {
  return (
    <div className={styles.links}>
      <Panel title="For you" text="Opens the alliance as an admin: to correct every upload, and to manage the alliance.">
        <div role="alert">
          <Warning>The admin link is shown only now. Save it in a safe place, and don't share it.</Warning>
        </div>
        <AllianceLink kind="admin" url={links.admin_url} />
      </Panel>
      <Panel title="For your members" text="Anyone with this link can see the prices and upload screenshots.">
        <AllianceLink kind="member" url={links.member_url} share={name} />
      </Panel>
    </div>
  )
}
