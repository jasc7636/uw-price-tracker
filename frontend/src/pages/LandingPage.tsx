import { useState, type FormEvent } from 'react'
import { useAccess } from '../access/AccessProvider'
import { findToken } from '../access/link'
import type { StoredAlliance } from '../access/tokenStore'
import { Button, ButtonLink } from '../components/Button'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { TextField } from '../components/Field'
import { Page } from '../components/Page'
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
      <section className={styles.panel} aria-label="How this works">
        <Steps />
      </section>
      <div className={styles.ways}>
        <OpenLink />
        <section className={styles.panel}>
          <h2 className={styles.heading}>No alliance yet?</h2>
          <p className={styles.text}>Choose a name and you get a link to share with your members.</p>
          <div>
            <ButtonLink href="/new" iconAfter="arrowRight">
              Start a new alliance
            </ButtonLink>
          </div>
        </section>
      </div>
    </Page>
  )
}

/** The stored alliances whose link was replaced by their admin, or that were deleted. */
function BrokenLinks() {
  const { alliances, forget } = useAccess()
  const [forgetting, setForgetting] = useState<StoredAlliance | null>(null)
  const broken = alliances.filter((a) => a.invalid)
  if (broken.length === 0) return null
  return (
    <section className={styles.panel} aria-labelledby="broken-links">
      <h2 id="broken-links" className={styles.heading}>
        Links that no longer work
      </h2>
      <p className={styles.text}>Ask your admin for the new link, then open it or paste it below.</p>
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
      {forgetting && (
        <ConfirmDialog
          title={`Forget ${forgetting.name}?`}
          confirmLabel="Forget"
          onConfirm={() => {
            forget(forgetting.allianceId)
            setForgetting(null)
          }}
          onCancel={() => setForgetting(null)}
        >
          This removes the alliance from this device. You need its link to get back in, and you won't be able to correct your uploads
          from here any more.
        </ConfirmDialog>
      )}
    </section>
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
    <section className={styles.panel}>
      <h2 className={styles.heading}>Open your alliance</h2>
      <p className={styles.text}>Open the link your alliance shares, or paste it here.</p>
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
    </section>
  )
}
