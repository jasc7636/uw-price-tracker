interface Waiting {
  grant: () => void
}

/**
 * The part of the Web Locks API the app uses, which jsdom doesn't have:
 * exclusive locks, with `steal` and `signal`. Apps rendered in the same window
 * compete for them as tabs do.
 */
export function createLocks(): Pick<LockManager, 'request'> {
  const held = new Map<string, { lose: () => void }>()
  const queues = new Map<string, Waiting[]>()
  const aborted = () => new DOMException('The request was aborted.', 'AbortError')

  function request(name: string, options: LockOptions, callback: LockGrantedCallback<unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const queue = queues.get(name) ?? []
      queues.set(name, queue)
      const entry: Waiting = {
        grant: () => {
          const lock = { lose: () => reject(aborted()) }
          held.set(name, lock)
          const release = () => {
            if (held.get(name) !== lock) return
            held.delete(name)
            queue.shift()?.grant()
          }
          Promise.resolve(callback({ name, mode: 'exclusive' })).then(resolve, reject).finally(release)
        },
      }
      options.signal?.addEventListener('abort', () => {
        const at = queue.indexOf(entry)
        if (at < 0) return
        queue.splice(at, 1)
        reject(aborted())
      })
      if (options.steal) held.get(name)?.lose()
      if (options.steal || !held.has(name)) entry.grant()
      else queue.push(entry)
    })
  }
  return { request: request as LockManager['request'] }
}
