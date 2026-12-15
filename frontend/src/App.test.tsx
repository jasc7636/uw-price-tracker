import { screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { SEED } from './fake/seed'
import { renderApp } from './test/renderApp'

test('the shell renders a page and navigates to another', async () => {
  const { user } = renderApp(`/prices#${SEED.memberToken}`)

  expect(await screen.findByRole('heading', { level: 1, name: 'Market prices' })).toBeInTheDocument()
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Prices' })).toHaveAttribute('aria-current', 'page')

  await user.click(within(nav).getByRole('link', { name: 'Uploads' }))

  expect(screen.getByRole('heading', { level: 1, name: 'Uploads' })).toBeInTheDocument()
  expect(location.pathname).toBe('/uploads')
  expect(within(nav).getByRole('link', { name: 'Uploads' })).toHaveAttribute('aria-current', 'page')
  expect(within(nav).getByRole('link', { name: 'Prices' })).not.toHaveAttribute('aria-current')
})
