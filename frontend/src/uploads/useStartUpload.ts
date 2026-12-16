import { useLocation } from 'wouter'
import { useLeave } from '../components/LeaveGuard'
import { useUploads } from './UploadsProvider'

/** Opens the file picker on the uploads page, where the files can be followed. Call it from a click. */
export function useStartUpload(): () => void {
  const { pickFiles } = useUploads()
  const [, navigate] = useLocation()
  const leave = useLeave()
  return () =>
    leave(() => {
      navigate('/uploads')
      pickFiles()
    })
}
