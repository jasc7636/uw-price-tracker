import { setupServer } from 'msw/node'

/** The network of every test. renderApp() puts a fake backend's handlers on it. */
export const server = setupServer()
