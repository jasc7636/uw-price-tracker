import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ApiError, isOutdated } from '../api/client'
import { useApi } from '../api/context'
import type { Observation } from '../api/types'
import {
  changeCapturedAt,
  countChanges,
  deleteReading,
  EMPTY_DRAFT,
  enterReading,
  missingValues,
  NO_PROBLEMS,
  problemsOf,
  toPatch,
  type Draft,
  type DraftProblems,
} from '../lib/draft'
import { addMeanwhile, merge, NOTHING_MEANWHILE, refusedDelete, refusedSave, type Meanwhile } from '../lib/merge'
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
  /** What others changed since the page was loaded, as far as it is known. */
  meanwhile: Meanwhile
  /** What one has to know about it now. */
  toast: EditorToast | null
  dismissToast: () => void
  /** Makes what one had wanted for a reading, which someone else changed first, an unsaved change again. */
  takeMine: (readingId: string) => void
  takeMyTime: () => void
  /** The upload wasn't deleted, because it was changed meanwhile: shows how it is now. `asked`: the upload as it was when one wanted to delete it. Fails when that can't be loaded. */
  showChangedBeforeDelete: (asked: Observation) => Promise<void>
}

export interface EditorToast {
  text: string
  /** It is about changes that weren't saved, which can be saved again. */
  aboutSaving: boolean
}

const SOME_WRONG = 'Nothing was saved: some values are not right.'
const NO_ANSWER = 'The server did not answer. The changes may have been saved or not. You can save again: nothing is saved twice.'
const PROCESSED_AGAIN = 'The upload is being processed again, so your changes could not be saved.'
const NOT_LOADED = 'The upload was changed meanwhile, and how it is now could not be loaded. Save again to try it once more.'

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
  /** The upload as it was at the first of these changes. They are saved only on top of that one, also when the page has a newer one by then. */
  const [base, setBase] = useState<Observation | null>(null)
  const shown = useRef(upload)
  useLayoutEffect(() => {
    shown.current = upload
  }, [upload])
  const keepBase = useCallback(() => {
    const now = shown.current
    setBase((before) => before ?? now)
  }, [])
  const [problems, setProblems] = useState(NO_PROBLEMS)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Whether the last try to save these changes went wrong. */
  const [failed, setFailed] = useState(false)
  /** The upload that the server says is being processed, against what the page has. Not the same once it is loaded again. */
  const [busyUpload, setBusyUpload] = useState<Observation | null>(null)

  const [meanwhile, setMeanwhile] = useState(NOTHING_MEANWHILE)
  const [toast, setToast] = useState<EditorToast | null>(null)

  const restart = (edit: boolean, why: string | null = null) => {
    setEditing(edit)
    setOpened([])
    setTimeOpened(false)
    setDraft(EMPTY_DRAFT)
    setBase(null)
    setProblems(NO_PROBLEMS)
    setError(null)
    setNotice(why)
    setSaving(false)
    setFailed(false)
    setToast(null)
  }
  const stop = () => {
    restart(false)
    setMeanwhile((m) => ({ ...m, mine: {}, myTime: null }))
    // It may have been refused because someone else changed the upload.
    if (failed) onOutdated()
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
    keepBase()
    setDraft(next)
    setError(null)
    if (readingId !== null) setProblems((old) => ({ ...old, readings: { ...old.readings, [readingId]: undefined } }))
  }, [keepBase])
  const changeTime = (value: string) => {
    keepBase()
    setDraft((d) => changeCapturedAt(d, upload, value))
    setError(null)
    setProblems((old) => ({ ...old, capturedAt: null }))
  }

  const { readings } = upload
  const takeMine = useCallback(
    (readingId: string) => {
      const mine = meanwhile.mine[readingId]
      const reading = readings.find((r) => r.id === readingId)
      if (!mine || !reading) return
      if (mine.kind !== 'delete') open(readingId)
      change(readingId, (d) => (mine.kind === 'delete' ? deleteReading(d, readingId) : enterReading(d, reading, mine.input)))
      setMeanwhile((m) => ({ ...m, mine: { ...m.mine, [readingId]: undefined } }))
    },
    [meanwhile.mine, readings, open, change],
  )
  const takeMyTime = () => {
    if (meanwhile.myTime === null) return
    openTime()
    changeTime(meanwhile.myTime)
    setMeanwhile((m) => ({ ...m, myTime: null }))
  }

  /** The changes were refused because the upload was changed meanwhile: shows both, as far as they differ. */
  const mergeWithNewest = async (madeOn: Observation) => {
    let now: Observation
    try {
      now = await api.getObservation(upload.id)
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 404) throw reason
      setSaving(false)
      setFailed(true)
      return setError(NOT_LOADED)
    }
    if (isPending(now)) {
      restart(false, PROCESSED_AGAIN)
      return onLoaded(now)
    }
    const merged = merge(draft, madeOn, now, meanwhile)
    const left = countChanges(merged.draft) > 0
    setDraft(merged.draft)
    setBase(left ? now : null)
    setEditing(left)
    // The saved values of a reading are easier to see without its inputs.
    setOpened((before) => (left ? before.filter((id) => !merged.mine[id] && now.readings.some((r) => r.id === id)) : []))
    setTimeOpened((before) => before && merged.draft.capturedAt !== null)
    setSaving(false)
    setFailed(false)
    setMeanwhile((m) => addMeanwhile(m, merged))
    const text = refusedSave(merged)
    setToast(text === null ? null : { text, aboutSaving: true })
    onLoaded(now)
  }
  const showChangedBeforeDelete = async (asked: Observation) => {
    const now = await api.getObservation(asked.id)
    if (isPending(asked)) {
      // All of it is new.
      setToast({ text: 'This upload was finished meanwhile. It was not deleted.', aboutSaving: false })
    } else {
      // There were no unsaved changes then. Those made since have their own base.
      const merged = merge(EMPTY_DRAFT, asked, now, meanwhile)
      setMeanwhile((m) => addMeanwhile(m, merged))
      setToast({ text: refusedDelete(merged), aboutSaving: false })
    }
    onLoaded(now)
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
      setFailed(true)
      setError(NO_ANSWER)
    } else if (reason.status === 404) {
      restart(false)
      onOutdated()
    } else if (reason.status === 409) {
      // Its readings will be other ones, so the changes have no use any more.
      restart(false, PROCESSED_AGAIN)
      setBusyUpload(upload)
      onOutdated()
    } else {
      setFailed(true)
      if (reason.errors.length > 0) showProblems(problemsOf(reason.errors, ids))
      else setError(`Nothing was saved. ${reason.detail ?? ''}`)
    }
  }

  const save = async () => {
    const missing = missingValues(draft)
    if (missing) return showProblems(missing)
    const { patch, ids } = toPatch(draft)
    const madeOn = base ?? upload
    setSaving(true)
    setError(null)
    setProblems(NO_PROBLEMS)
    setToast(null)
    try {
      const saved = await updateUpload(madeOn, patch)
      restart(false)
      setMeanwhile((m) => ({
        ...m,
        mine: Object.fromEntries(Object.entries(m.mine).filter(([id]) => !ids.includes(id))),
        myTime: patch.captured_at ? null : m.myTime,
      }))
      if (saved) onLoaded(saved)
      else onOutdated()
    } catch (reason) {
      // Also when the changes had arrived before, but not the answer.
      if (isOutdated(reason)) await mergeWithNewest(madeOn).catch((why: unknown) => handle(why, ids))
      else handle(reason, ids)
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
    meanwhile,
    toast,
    dismissToast: () => setToast(null),
    takeMine,
    takeMyTime,
    showChangedBeforeDelete,
  }
}
