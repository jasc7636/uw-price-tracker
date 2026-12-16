import { useEffect, useRef } from 'react'
import { useLocation } from 'wouter'
import { useAccess } from '../access/AccessProvider'
import type { RotationStep } from '../access/useRotation'
import { Button } from '../components/Button'
import { ErrorText } from '../components/ErrorText'
import { NewLinks } from '../components/NewLinks'
import { Page } from '../components/Page'
import { Panel } from '../components/Panel'
import styles from './RotationPage.module.scss'

const PROBLEM = {
  rejected: {
    title: 'The links have changed already',
    text: 'The admin link on this device no longer works. The links were rotated before, perhaps by another admin or in another tab. When this device does not have the new admin link, ask another admin or the operator of this site for it.',
  },
  forbidden: {
    title: 'The links were not rotated',
    text: 'Only an admin can rotate the links. The link on this device has no admin rights.',
  },
  unknown: {
    title: 'It is not known whether the links were rotated',
    text: 'No usable answer came from the server, so the links may have changed or not. Make sure you are online, then try again. If they did change, only another admin or the operator of this site can give you the new admin link.',
  },
}

/** In place of every page, from when the links of an alliance are being rotated until the user is done with the new ones. */
export function RotationPage({ rotation }: { rotation: Exclude<RotationStep, { step: 'idle' }> }) {
  const { rotateLinks, closeRotation } = useAccess()
  // Not while the only copy of the new admin link is here.
  useCloseOnNavigation(rotation.step === 'failed' || (rotation.step === 'done' && rotation.stored))
  const { alliance } = rotation

  if (rotation.step === 'running') {
    return (
      <Page title={`Rotating the links of ${alliance.name}…`}>
        <Panel title="Don't close this page" text="The old links may have stopped working already. The new ones show here in a moment." />
      </Page>
    )
  }
  if (rotation.step === 'failed') {
    const { title, text } = PROBLEM[rotation.reason]
    return (
      <Page title={title} subtitle={alliance.name}>
        <Panel title="What happened">
          <ErrorText>{text}</ErrorText>
          <div className={styles.actions}>
            {rotation.reason === 'unknown' && (
              <Button variant="primary" onClick={() => void rotateLinks(alliance)}>
                Try again
              </Button>
            )}
            <Button onClick={closeRotation}>Back</Button>
          </div>
        </Panel>
      </Page>
    )
  }
  return (
    <Page title={`New links for ${alliance.name}`} subtitle="The old links no longer work. Send your members the new member link.">
      <ErrorText>
        {!rotation.stored && 'The new admin link could not be stored on this device. Copy both links now, and open the admin link to get back in.'}
      </ErrorText>
      <NewLinks name={alliance.name} links={rotation.links} />
      <div>
        <Button variant="primary" onClick={closeRotation}>
          {rotation.stored ? 'Done' : 'I saved both links'}
        </Button>
      </div>
    </Page>
  )
}

/** While `closes`, going to another page ends the rotation, as its buttons do. */
function useCloseOnNavigation(closes: boolean) {
  const { closeRotation } = useAccess()
  const [location] = useLocation()
  const here = useRef(location)
  useEffect(() => {
    const left = here.current !== location
    here.current = location
    if (left && closes) closeRotation()
  }, [location, closes, closeRotation])
}
