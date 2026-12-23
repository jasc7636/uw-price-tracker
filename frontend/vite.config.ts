/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import { msw } from 'msw/vite'
import { defineConfig, loadEnv } from 'vite'

// `npm run dev` proxies /api to a running stack: the Compose stack with
// DOMAIN=localhost by default. API_PROXY_TARGET (in the environment or in
// .env.local) points it elsewhere.
const DEFAULT_API_TARGET = 'https://localhost'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const mock = mode === 'mock'
  return {
    plugins: [
      react(),
      // `npm run dev:mock`: serves the fake backend's service worker script.
      // Only in that mode, so the script never lands in a production build.
      mock && msw({ mode: 'worker-only' }),
    ],
    resolve: {
      alias: {
        // The fake backend serves the worker's tracked test media in dev:mock.
        '@testmedia': fileURLToPath(new URL('../worker/tests/imgs', import.meta.url)),
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      // The game rules and the test media live outside the frontend.
      fs: { allow: ['..'] },
      proxy: mock
        ? undefined
        : {
            '/api': {
              target: env.API_PROXY_TARGET || DEFAULT_API_TARGET,
              changeOrigin: true,
              // The local stack's certificate comes from Caddy's own CA.
              secure: false,
            },
          },
    },
    build: {
      // The app must work under a strict Content-Security-Policy: no data: URLs for assets.
      assetsInlineLimit: 0,
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
      // Room for waits of up to 5 s (see the setup) on a busy machine. Passing tests don't take longer.
      testTimeout: 20_000,
      restoreMocks: true,
      unstubGlobals: true,
    },
  }
})
