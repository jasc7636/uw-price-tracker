import { vi } from 'vitest'

/** Records what is scrolled to, in order: jsdom has no layout. Undo it with `vi.restoreAllMocks()`. */
export function recordScrolling(): Element[] {
  const scrolledTo: Element[] = []
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrolledTo.push(this)
  })
  return scrolledTo
}
