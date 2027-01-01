import type { ObservationSummary } from '../api/types'
import { languageName } from '../lib/rules'
import { hasNoKnownScreen } from '../uploads/uploadStatus'
import { Badge } from './Badge'

/** The language an upload was read in, or that it shows no known screen. Nothing while it isn't done. */
export function LanguageBadge({ upload }: { upload: ObservationSummary }) {
  if (hasNoKnownScreen(upload)) return <Badge tone="neutral">No known screen</Badge>
  if (upload.status !== 'done' || !upload.language) return null
  return <Badge tone="neutral">{languageName(upload.language)}</Badge>
}
