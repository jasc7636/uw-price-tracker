import { useRef, useState } from 'react'
import styles from './AllianceLink.module.scss'
import { Button } from './Button'
import { ErrorText } from './ErrorText'
import { ReadOnlyField } from './Field'

const PROBLEM = {
  copy: 'The link could not be copied. It is selected, so you can copy it yourself.',
  share: 'The link could not be shared. Copy it instead.',
}

/**
 * A link of an alliance, with Copy. `share` also offers the device's share
 * sheet, where there is one, with this title: only for links that are for others.
 */
export function AllianceLink({ kind, url, share }: { kind: 'member' | 'admin'; url: string; share?: string }) {
  const field = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<keyof typeof PROBLEM | null>(null)

  const copy = async () => {
    setProblem(null)
    setCopied(false)
    try {
      // Missing on a page that isn't served over https: that ends in the catch too.
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setProblem('copy')
      field.current?.focus()
      field.current?.select()
    }
  }

  const openShareSheet = async () => {
    setProblem(null)
    try {
      await navigator.share({ title: share, url })
    } catch (error) {
      // An AbortError: the user closed the sheet.
      if ((error as Error).name !== 'AbortError') setProblem('share')
    }
  }

  return (
    <div className={styles.link}>
      <ReadOnlyField ref={field} label={kind === 'member' ? 'Member link' : 'Admin link'} value={url} />
      <div className={styles.actions}>
        <Button icon="copy" aria-label={`Copy the ${kind} link`} onClick={() => void copy()}>
          Copy
        </Button>
        {share !== undefined && 'share' in navigator && (
          <Button icon="share" aria-label={`Share the ${kind} link`} onClick={() => void openShareSheet()}>
            Share
          </Button>
        )}
        <span className={styles.copied} role="status">
          {copied && 'Copied.'}
        </span>
      </div>
      <ErrorText>{problem && PROBLEM[problem]}</ErrorText>
    </div>
  )
}
