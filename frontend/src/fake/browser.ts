// Runs the fake backend in the browser for `npm run dev:mock`, with the
// seeded observations' real media files, and the pictures the worker makes of
// the recording's frames.
import boston1 from '@testmedia/Screenshot_20250403-212831.png'
import boston2 from '@testmedia/Screenshot_20250403-214939.png'
import capeTown1 from '@testmedia/Screenshot_20251103-174706.png'
import capeTown2 from '@testmedia/Screenshot_20251103-175010.png'
import germanPurchase from '@testmedia/german_purchase.jpg'
import spanishPurchase from '@testmedia/spanish_purchase.jpg'
import recording from '@testmedia/screencapture_after_reset.mp4'
import productsInfo from '@testmedia/snapshot_201.jpg'
import { setupWorker } from 'msw/browser'
import { createFakeBackend } from './backend'
import sellGoods from './fixtures/sell_goods.jpg'
import { SEED, SEED_MEDIA } from './seed'

const MEDIA: Record<(typeof SEED_MEDIA)[number]['file'], string> = {
  'Screenshot_20250403-212831.png': boston1,
  'Screenshot_20250403-214939.png': boston2,
  'Screenshot_20251103-174706.png': capeTown1,
  'Screenshot_20251103-175010.png': capeTown2,
  'snapshot_201.jpg': productsInfo,
  'screencapture_after_reset.mp4': recording,
  'sell_goods.jpg': sellGoods,
  'german_purchase.jpg': germanPurchase,
  'spanish_purchase.jpg': spanishPurchase,
}

/** The addresses of the pictures, by their path in this folder. */
const FRAMES = import.meta.glob<string>('./fixtures/frames/*.jpg', { query: '?url', import: 'default', eager: true })

const load = async (url: string) => (await fetch(url)).arrayBuffer()

export async function startFakeBackend() {
  const backend = createFakeBackend({
    loadMedia: (file) => load(MEDIA[file as keyof typeof MEDIA]),
    loadFrame: (frameMs) => load(FRAMES[`./fixtures/frames/${frameMs}ms.jpg`]!),
  })
  await setupWorker(...backend.handlers).start({ onUnhandledFrame: 'bypass' })
  console.info(
    [
      'Fake backend running.',
      `Member link: ${location.origin}/#${SEED.memberToken}`,
      `Admin link: ${location.origin}/#${SEED.adminToken}`,
      `Member link of a second, empty alliance: ${location.origin}/#${SEED.secondMemberToken}`,
    ].join('\n'),
  )
}
