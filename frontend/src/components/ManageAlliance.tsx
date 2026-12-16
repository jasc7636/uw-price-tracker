import { useRef, useState } from 'react'
import { useAccess } from '../access/AccessProvider'
import type { StoredAlliance } from '../access/tokenStore'
import { ApiError } from '../api/client'
import { useApi } from '../api/context'
import { Button } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { ErrorText } from './ErrorText'
import { TextField } from './Field'
import styles from './ManageAlliance.module.scss'
import { Panel } from './Panel'

/** What an admin can do with the whole alliance. */
export function ManageAlliance({ alliance }: { alliance: StoredAlliance }) {
  return (
    <Panel title="Manage the alliance" text="Both concern every member.">
      <RotateLinks alliance={alliance} />
      <DeleteAlliance alliance={alliance} />
    </Panel>
  )
}

function RotateLinks({ alliance }: { alliance: StoredAlliance }) {
  const { rotateLinks } = useAccess()
  const [asking, setAsking] = useState(false)
  return (
    <div className={styles.action}>
      <p className={styles.text}>When a link got into the wrong hands, replace both with new ones. Prices and uploads stay.</p>
      <Button onClick={() => setAsking(true)}>Rotate links</Button>
      {asking && (
        <ConfirmDialog title="Rotate both links?" confirmLabel="Rotate links" danger onConfirm={() => void rotateLinks(alliance)} onCancel={() => setAsking(false)}>
          The member link and the admin link both change, and the old member link stops working for everyone. You have to send the new one to
          your members, and the new admin link to the other admins.
        </ConfirmDialog>
      )}
    </div>
  )
}

/** A name as it reads: a page shows several spaces as one, and phones add one after a word. */
const asRead = (name: string) => name.normalize().trim().replace(/\s+/g, ' ')

function DeleteAlliance({ alliance: { allianceId, name } }: { alliance: StoredAlliance }) {
  const { forget } = useAccess()
  const api = useApi()
  const [step, setStep] = useState<'idle' | 'asking' | 'deleting'>('idle')
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  /** An earlier try got no usable answer: it may have deleted the alliance. */
  const unsure = useRef(false)

  const ask = () => {
    setTyped('')
    setStep('asking')
  }

  const remove = async () => {
    setProblem(null)
    setStep('deleting')
    try {
      await api.deleteAlliance()
      // The page goes with it: to the next alliance on this device, or to the landing page.
      forget(allianceId)
    } catch (error) {
      const status = error instanceof ApiError ? error.status : null
      // No wonder that the link doesn't work any more: the earlier try did it.
      if (status === 401 && unsure.current) return forget(allianceId)
      unsure.current ||= status !== 403
      setProblem(
        status === 403
          ? 'Only an admin can delete the alliance. The link on this device has no admin rights.'
          : 'No usable answer came from the server, so the alliance may still be there. Make sure you are online, then try again.',
      )
      setStep('idle')
    }
  }

  return (
    <div className={styles.action}>
      <p className={styles.text}>When nobody needs the alliance any more, delete it with everything in it.</p>
      <Button variant="danger" disabled={step === 'deleting'} onClick={ask}>
        {step === 'deleting' ? 'Deleting…' : 'Delete alliance'}
      </Button>
      <ErrorText>{problem}</ErrorText>
      {step === 'asking' && (
        <ConfirmDialog
          title={`Delete ${name}?`}
          confirmLabel="Delete alliance"
          danger
          confirmDisabled={asRead(typed) !== asRead(name)}
          field={<TextField label="Type the name of the alliance to confirm" value={typed} onChange={setTyped} placeholder={name} capitalize />}
          onConfirm={() => void remove()}
          onCancel={() => setStep('idle')}
        >
          All its prices, uploads, screenshots and recordings are deleted for every member, and its links stop working. This can't be undone.
        </ConfirmDialog>
      )}
    </div>
  )
}
