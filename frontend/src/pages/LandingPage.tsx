import { useState, type FormEvent } from 'react'
import { useAccess } from '../access/AccessProvider'
import { findToken } from '../access/link'
import type { StoredAlliance } from '../access/tokenStore'
import { Button, ButtonLink } from '../components/Button'
import { TextField } from '../components/Field'
import { ForgetDialog } from '../components/ForgetDialog'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { Steps } from '../components/Steps'
import styles from './LandingPage.module.scss'

/** What a visitor sees without an alliance whose link works. */
export function LandingPage() {
  return (
    <Page
      title="Shared market prices for your alliance"
      subtitle="Members upload screenshots of the markets in Uncharted Waters. The prices are read from them and shown to the whole alliance, until the next price reset."
    >
      <BrokenLinks />
      <section className={styles.steps} aria-label="How this works">
        <Steps />
      </section>
      <div className={styles.ways}>
        <OpenLink />
        <Panel title="No alliance yet?" text="Choose a name and you get a link to share with your members.">
          <div>
            <ButtonLink href="/new" iconAfter="arrowRight">
              Start a new alliance
            </ButtonLink>
          </div>
        </Panel>
      </div>
    </Page>
  )
}

/** The stored alliances whose link was replaced by their admin, or that were deleted. */
function BrokenLinks() {
  const { alliances } = useAccess()
  const [forgetting, setForgetting] = useState<StoredAlliance | null>(null)
  const broken = alliances.filter((a) => a.invalid)
  if (broken.length === 0) return null
  return (
    <Panel title="Links that no longer work" text="Ask your admin for the new link, then open it or paste it below.">
      <ul className={styles.broken}>
        {broken.map((alliance) => (
          <li key={alliance.allianceId} className={styles.brokenItem}>
            <span className={styles.name}>{alliance.name}</span>
            <Button size="sm" aria-label={`Forget ${alliance.name}`} onClick={() => setForgetting(alliance)}>
              Forget
            </Button>
          </li>
        ))}
      </ul>
      {forgetting && <ForgetDialog alliance={forgetting} onClose={() => setForgetting(null)} />}
    </Panel>
  )
}

function OpenLink() {
  const { openLink } = useAccess()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const token = findToken(text)
    if (token) openLink(token)
    else setError('There is no alliance link in this text. Copy the whole link, up to its end.')
  }

  return (
    <Panel title="Open your alliance" text="Open the link your alliance shares, or paste it here.">
      <form className={styles.form} onSubmit={submit} noValidate>
        <TextField
          label="Alliance link"
          value={text}
          onChange={(value) => {
            setText(value)
            setError(null)
          }}
          placeholder="https://…/#uwm_…"
          error={error}
        />
        <div>
          <Button type="submit" variant="primary" iconAfter="arrowRight">
            Open
          </Button>
        </div>
      </form>
    </Panel>
  )
}
