// Use the actual Chrome worker pipeline without editing the source clip.
// The wrapper below exists only inside this local Playwright session.
import { replay } from './replay.mjs'

async function setup(page, url) {
  await page.route(url + '/replay-worker.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src blob:" },
      body: `
        import { reconstructVideo } from '/src/offline/worker.js'
        self.onmessage = async ({ data: { blob, options, crops } }) => {
          try {
            const crop = (pts, frame) => {
              const [, x, y, w, h] = crops.findLast(([at]) => at <= pts) ?? crops[0]
              if (x + w > frame.displayWidth || y + h > frame.displayHeight)
                throw Error('Crop outside picture.')
              if (w === frame.displayWidth && h === frame.displayHeight) return
              return [x, y, w, h]
            }
            self.postMessage(await reconstructVideo(blob, options, crop))
          } catch (error) {
            self.postMessage({error: error.message})
          }
        }
      `,
    }),
  )
}

async function run({ initial, fromMs, toMs, source, crops, original }) {
  const script = original ? '/src/offline/worker.js' : '/replay-worker.js'
  const worker = new Worker(script, { type: 'module' })
  const blob = document.querySelector('#localClip').files[0]
  const options = {
    initialState: initial.state,
    colors: initial.colors,
    startMs: fromMs,
    endMs: toMs,
    source,
  }
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = () => reject(Error('Local reconstruction worker failed.'))
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error))
        else if (data.stats) {
          const { log, stats, media, wallMs, refinement } = data
          const { suggestions: unverified = [], ...counts } = stats
          resolve({ fromMs, toMs, media, wallMs, refinement, counts, events: log.events, unverified })
        }
      }
      worker.postMessage({ blob, options, crops })
    })
  } finally {
    worker.terminate()
  }
}

await replay(run, setup)
