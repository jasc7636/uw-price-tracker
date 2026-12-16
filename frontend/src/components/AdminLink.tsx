import { useState } from 'react'
import { linkOf } from '../access/link'
import { AllianceLink } from './AllianceLink'
import { Button } from './Button'
import { Panel } from './Panel'

/** The admin link this device has, to take to another one. Hidden until the user asks for it: someone may be looking on. */
export function AdminLink({ token }: { token: string }) {
  const [shown, setShown] = useState(false)
  return (
    <Panel title="Your admin link" text="Open it on another device to be an admin there too. Don't share it: whoever has it can do all you can.">
      {shown && <AllianceLink kind="admin" url={linkOf(token)} />}
      <div>
        <Button aria-label={`${shown ? 'Hide' : 'Show'} the admin link`} onClick={() => setShown(!shown)}>
          {shown ? 'Hide' : 'Show'}
        </Button>
      </div>
    </Panel>
  )
}
