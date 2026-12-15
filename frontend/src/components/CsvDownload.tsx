import { useState } from 'react'
import { useApi } from '../api/context'
import { formatFileTime } from '../lib/format'
import { saveFile } from '../lib/saveFile'
import { Button } from './Button'
import styles from './CsvDownload.module.scss'

/** Saves every current price as a CSV file, whatever the filters show. */
export function CsvDownload() {
  const api = useApi()
  const [step, setStep] = useState<'idle' | 'loading' | 'failed'>('idle')

  const download = async () => {
    setStep('loading')
    try {
      saveFile(`market-prices-${formatFileTime(new Date())}.csv`, await api.getPricesCsv())
      setStep('idle')
    } catch {
      setStep('failed')
    }
  }

  return (
    <div className={styles.download}>
      {step === 'failed' && (
        <p className={styles.error} role="alert">
          The CSV file could not be downloaded.
        </p>
      )}
      <Button size="sm" icon="download" onClick={download} disabled={step === 'loading'} onPage>
        Download CSV
      </Button>
    </div>
  )
}
