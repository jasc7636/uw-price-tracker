import { useCallback, useState } from 'react'
import { ApiError } from '../api/client'
import { useApi } from '../api/context'
import type { Observation } from '../api/types'
import {
  changeCapturedAt,
  countChanges,
  EMPTY_DRAFT,
  missingValues,
  NO_PROBLEMS,
  problemsOf,
  toPatch,
  wasEdited,
  withoutRefused,
  type Draft,
  type DraftProblems,
} from '../lib/draft'
import { isPending } from './myUploads'
import { useUploads } from './UploadsProvider'

export interface UploadEditor {
  /** It can't be edited now, because it isn't read yet. */
  busy: boolean
  /** There is a draft, maybe still without changes: from the first card that was opened, or the first change, until it is saved or dropped. */
  editing: boolean
  /** The readings whose inputs are shown. */
  opened: string[]
  /** Whether the input of the capture time is shown. */
  timeOpened: boolean
  /** Shows the inputs of a reading, and starts to edit if that hasn't started yet. Always the same function. */
  open: (readingId: string) => void
  /** Shows the input of the capture time, and starts to edit if that hasn't started yet. */
  openTime: () => void
  /** Stops to edit, and drops the changes. */
  stop: () => void
  draft: Draft
  count: number
  saving: boolean
  problems: DraftProblems
  /** Why the changes could not be saved. */
  error: string | null
  /** Why editing ended without the changes being saved. It stays until the upload is edited again. */
  notice: string | null
  /**
   * Changes the draft, and starts to edit if that hasn't started yet. Always
   * the same function. `readingId`: the reading it is about, whose problems
   * are out of date then. Null: none.
   */
  change: (readingId: string | null, next: (draft: Draft) => Draft) => void
  changeCapturedAt: (value: string) => void
  save: () => void
}

const SOME_WRONG = 'Nothing was saved: some values are not right.'
const NO_ANSWER = 'The server did not answer. The changes may have been saved or not: Save checks that before it tries again.'
const PROCESSED_AGAIN = 'The upload is being processed again, so your changes could not be saved.'
const EDITED_SINCE = 'Nothing was saved: someone else has edited a reading that you wanted to confirm. This is how it is now. Your other changes are still here.'
const CHANGED_SINCE = 'The upload has changed since you tried to save. This is how it is now: check whether your changes are there.'

interface Outcome {
  /** The upload as it is now. */
  onLoaded: (upload: Observation) => void
  /** The server may have it in another state than the page, or not at all. */
  onOutdated: () => void
  /** Nothing was saved, because of these problems. */
  onProblems: (problems: DraftProblems) => void
}

/** The changes to an upload while it is edited, and saving them all with one request. */
export function useUploadEditor(upload: Observation, { onLoaded, onOutdated, onProblems }: Outcome): UploadEditor {
  const api = useApi()
  const { updateUpload } = useUploads()
  const [editing, setEditing] = useState(false)
  const [opened, setOpened] = useState<string[]>([])
  const [timeOpened, setTimeOpened] = useState(false)
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [problems, setProblems] = useState(NO_PROBLEMS)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** How the last try to save these changes went wrong. */
  const [failure, setFailure] = useState<'refused' | 'unanswered' | null>(null)
  /** The upload that the server says is being processed, against what the page has. Not the same once it is loaded again. */
  const [busyUpload, setBusyUpload] = useState<Observation | null>(null)

  const restart = (edit: boolean, why: string | null = null) => {
    setEditing(edit)
    setOpened([])
    setTimeOpened(false)
    setDraft(EMPTY_DRAFT)
    setProblems(NO_PROBLEMS)
    setError(null)
    setNotice(why)
    setSaving(false)
    setFailure(null)
  }
  const stop = () => {
    restart(false)
    // It may have been refused because someone else changed the upload.
    if (failure) onOutdated()
  }

  // Without a draft, the draft is empty: starting to edit only needs to say so. What became of the last one is history then.
  const begin = useCallback(() => {
    setEditing(true)
    setNotice(null)
  }, [])
  const open = useCallback(
    (readingId: string) => {
      begin()
      setOpened((before) => (before.includes(readingId) ? before : [...before, readingId]))
    },
    [begin],
  )
  const openTime = () => {
    begin()
    setTimeOpened(true)
  }

  const change = useCallback<UploadEditor['change']>((readingId, next) => {
    setEditing(true)
    setNotice(null)
    setDraft(next)
    setError(null)
    if (readingId !== null) setProblems((old) => ({ ...old, readings: { ...old.readings, [readingId]: undefined } }))
  }, [])
  const changeTime = (value: string) => {
    setDraft((d) => changeCapturedAt(d, upload, value))
    setError(null)
    setProblems((old) => ({ ...old, capturedAt: null }))
  }

  const showProblems = (found: DraftProblems) => {
    setProblems(found)
    // A reading can be confirmed without opening its inputs, but only they have a place for its problems.
    const refused = Object.keys(draft.confirmed).filter((id) => found.readings[id] && !draft.deleted.includes(id))
    setOpened((before) => [...new Set([...before, ...refused])])
    setError([SOME_WRONG, ...found.other].join(' '))
    onProblems(found)
  }

  const handle = (reason: unknown, ids: string[]) => {
    setSaving(false)
    if (!(reason instanceof ApiError) || reason.status >= 500) {
      setFailure('unanswered')
      setError(NO_ANSWER)
    } else if (reason.status === 404) {
      restart(false)
      onOutdated()
    } else if (reason.type === '/problems/reading-edited') {
      setDraft((d) => withoutRefused(d, reason.errors, ids))
      setFailure('refused')
      setError(EDITED_SINCE)
      onOutdated()
    } else if (reason.status === 409) {
      // Its readings will be other ones, so the changes have no use any more.
      restart(false, PROCESSED_AGAIN)
      setBusyUpload(upload)
      onOutdated()
    } else {
      setFailure('refused')
      if (reason.errors.length > 0) showProblems(problemsOf(reason.errors, ids))
      else setError(`Nothing was saved. ${reason.detail ?? ''}`)
    }
  }

  const save = async () => {
    const missing = missingValues(draft)
    if (missing) return showProblems(missing)
    const { patch, ids } = toPatch(draft)
    setSaving(true)
    setError(null)
    setProblems(NO_PROBLEMS)
    try {
      if (failure === 'unanswered') {
        // The changes may have arrived. Sent again, they would add their readings twice.
        const now = await api.getObservation(upload.id)
        if (wasEdited(upload, now)) {
          restart(false, CHANGED_SINCE)
          return onLoaded(now)
        }
      }
      const saved = await updateUpload(upload.id, patch)
      restart(false)
      if (saved) onLoaded(saved)
      else onOutdated()
    } catch (reason) {
      handle(reason, ids)
    }
  }

  return {
    busy: isPending(upload) || busyUpload === upload,
    editing,
    opened,
    timeOpened,
    open,
    openTime,
    stop,
    draft,
    count: countChanges(draft),
    saving,
    problems,
    error,
    notice,
    change,
    changeCapturedAt: changeTime,
    save: () => void save(),
  }
}
