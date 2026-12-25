import { useEffect, useState } from 'react'

/**
 * The open one of a list, known by a key; null when none is open. It follows
 * its entry when the list is loaded again, and closes when the entry is gone,
 * so that a later one doesn't open it again. `find` gives the entry with a key.
 */
export function useFollowed<T, K>(list: T[], find: (list: T[], key: K | null) => T | null): [T | null, (opened: K | null) => void] {
  const [opened, setOpened] = useState<K | null>(null)
  const entry = find(list, opened)
  useEffect(() => {
    if (!entry) setOpened(null)
  }, [entry])
  return [entry, setOpened]
}
