import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAccess } from '../access/AccessProvider'
import { findToken } from '../access/link'
import { ApiError, createAlliance } from '../api/client'
import type { AllianceCreated } from '../api/types'
import { AllianceLink } from '../components/AllianceLink'
import { Button, ButtonLink } from '../components/Button'
import { ErrorText } from '../components/ErrorText'
import { TextField } from '../components/Field'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import { Warning } from '../components/Warning'
import { formatClockAfter } from '../lib/format'
import styles from './NewAlliancePage.module.scss'

/** Starts an alliance, and then shows its links. Anyone may, also without a link of their own. */
export function NewAlliancePage() {
  const { tokenStore } = useAccess()
  const [created, setCreated] = useState<{ alliance: AllianceCreated; stored: boolean } | null>(null)
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  // The links exist nowhere else. So they are stored also when the user has left the page
  // meanwhile, without taking them to another alliance, and shown also when storing them fails.
  const receive = (alliance: AllianceCreated) => {
    const { id, name, admin_url } = alliance
    let stored = true
    try {
      tokenStore.merge({ allianceId: id, name, role: 'admin', token: findToken(admin_url)!, invalid: false }, { activate: here.current })
    } catch {
      stored = false
    }
    setCreated({ alliance, stored })
  }

  return created ? <Created {...created} /> : <NameForm onCreated={receive} />
}

const MAX_NAME = 64

/** Characters as the server counts them: an emoji may be two in a string's length. */
const isName = (name: string) => name !== '' && [...name].length <= MAX_NAME

/** What went wrong, in words: with the name, or otherwise. */
interface FormProblem {
  name?: string
  other?: string
}

function problemOf(error: unknown): FormProblem {
  if (!(error instanceof ApiError)) return { other: 'No answer came from the server. Make sure you are online, then try again.' }
  const { status, errors, message, retryAfter } = error
  if (status === 400 || status === 422) return { name: errors.map((e) => e.detail).join(' ') || message }
  if (status === 429) {
    return { other: `Too many alliances were started from your network. Try again ${retryAfter === null ? 'later' : `at ${formatClockAfter(retryAfter)}`}.` }
  }
  return { other: 'The server could not start the alliance. Try again later.' }
}

function NameForm({ onCreated }: { onCreated: (alliance: AllianceCreated) => void }) {
  const [name, setName] = useState('')
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<FormProblem>({})

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const chosen = name.trim()
    if (!isName(chosen)) return setProblem({ name: `Enter a name of 1 to ${MAX_NAME} characters.` })
    setProblem({})
    setSending(true)
    try {
      onCreated(await createAlliance(chosen))
    } catch (error) {
      setProblem(problemOf(error))
      setSending(false)
    }
  }

  const changeName = (value: string) => {
    setName(value)
    setProblem({})
  }

  return (
    <Page title="Start a new alliance" subtitle="Choose a name, and get a member link and an admin link.">
      <form className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <TextField label="Alliance name" value={name} onChange={changeName} error={problem.name} capitalize />
        <ErrorText>{problem.other}</ErrorText>
        <div>
          <Button type="submit" variant="primary" disabled={sending}>
            {sending ? 'Starting…' : 'Start the alliance'}
          </Button>
        </div>
      </form>
    </Page>
  )
}

/** `stored`: this device keeps the admin link. Otherwise it is only on this page. */
function Created({ alliance, stored }: { alliance: AllianceCreated; stored: boolean }) {
  return (
    <Page title={`${alliance.name} is ready`} subtitle={stored && 'You are its admin on this device.'}>
      <ErrorText>{!stored && 'The alliance could not be stored on this device. Copy both links now, and open the admin link to get in.'}</ErrorText>
      <div className={styles.links}>
        <Panel title="For you" text="Opens the alliance as an admin: to correct every upload, and to manage the alliance.">
          <div role="alert">
            <Warning>The admin link is shown only now. Save it in a safe place, and don't share it.</Warning>
          </div>
          <AllianceLink kind="admin" url={alliance.admin_url} />
        </Panel>
        <Panel title="For your members" text="Anyone with this link can see the prices and upload screenshots.">
          <AllianceLink kind="member" url={alliance.member_url} share={alliance.name} />
        </Panel>
      </div>
      {stored && (
        <div>
          <ButtonLink href="/prices" variant="primary" iconAfter="arrowRight">
            Continue
          </ButtonLink>
        </div>
      )}
    </Page>
  )
}
