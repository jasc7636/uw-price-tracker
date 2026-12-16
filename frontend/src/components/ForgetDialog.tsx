import { useAccess } from '../access/AccessProvider'
import type { StoredAlliance } from '../access/tokenStore'
import { ConfirmDialog } from './ConfirmDialog'

/** Asks before an alliance is forgotten on this device, and does it. */
export function ForgetDialog({ alliance, onClose }: { alliance: StoredAlliance; onClose: () => void }) {
  const { forget } = useAccess()
  return (
    <ConfirmDialog
      title={`Forget ${alliance.name}?`}
      confirmLabel="Forget"
      onConfirm={() => {
        onClose()
        forget(alliance.allianceId)
      }}
      onCancel={onClose}
    >
      This removes the alliance from this device.{' '}
      {alliance.role === 'admin' ? 'You need its admin link to get back in as an admin' : 'You need its link to get back in'}, and you won't
      be able to correct your uploads from here any more.
    </ConfirmDialog>
  )
}
