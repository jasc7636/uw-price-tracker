/** What a screen reader says for an element's content: its text and labels, without what is hidden from it. Descriptions, such as a `title`, are left out. */
export function spoken(element: Element): string {
  const copy = element.cloneNode(true) as Element
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  copy.querySelectorAll('[aria-label]').forEach((labelled) => labelled.replaceChildren(labelled.getAttribute('aria-label')!))
  return copy.textContent.replace(/\s+/g, ' ').trim()
}

/** An element's text with its icons by name, like "[crate]20". The words only a screen reader says are in it too. */
export function withIcons(element: Element): string {
  const copy = element.cloneNode(true) as Element
  copy.querySelectorAll('svg').forEach((icon) => icon.replaceWith(`[${icon.dataset.icon}]`))
  return copy.textContent.replace(/\s+/g, ' ').trim()
}
