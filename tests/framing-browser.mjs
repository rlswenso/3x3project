// Exercise Chrome's actual format selection. A canvas stream would bypass it.
// The fake camera loops a single generated YUV frame with a bright border.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../server.js'

function picture(width, height) {
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F30:1 Ip A1:1 C420\nFRAME\n`)
  const pixels = Buffer.alloc((width * height * 3) / 2, 128)
  pixels.fill(235, 0, width * height)
  const edge = Math.round(height / 20)
  for (let y = edge; y < height - edge; y++) pixels.fill(16, y * width + edge, (y + 1) * width - edge)
  return Buffer.concat([header, pixels])
}

async function measure({ screenshot, aspect }) {
  const { Capture, decode } = await import('/src/offline/media.js')
  const video = document.querySelector('#camera')
  const context = new OffscreenCanvas(320, 180).getContext('2d', { willReadFrequently: true })
  function border(image, inset = 0) {
    context.drawImage(image, 0, 0, 320, 180)
    const bright = (x, y) => context.getImageData(x, y, 1, 1).data[0] > 160
    return (
      bright(160, 4) &&
      bright(160, 175) &&
      bright(inset + 5, 90) &&
      bright(314 - inset, 90) &&
      !bright(160, 90)
    )
  }
  // The 16:9 preview fits a taller image by leaving space on either side.
  const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(screenshot)]))
  const displayed = border(bitmap, Math.round((320 - 180 * aspect) / 2))
  bitmap.close()
  const live = border(video)
  const recorder = new Capture(video.srcObject)
  await recorder.start()
  await new Promise((resolve) => setTimeout(resolve, 350))
  let intact = 0
  const { width, height, frames } = await decode(await recorder.stop(), (frame) => {
    if (border(frame)) intact++
  })
  const { resizeMode } = video.srcObject.getVideoTracks()[0].getSettings()
  return { width, height, resizeMode, displayed, live, intact, frames }
}

async function check(root, file, width, height) {
  await writeFile(file, picture(width, height))
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-video-capture=' + file,
    ],
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(root)
    await page.click('#openCam')
    await page.waitForSelector('#device')
    const screenshot = await page.locator('#camera').screenshot()
    const result = await page.evaluate(measure, {
      screenshot: screenshot.toString('base64'),
      aspect: width / height,
    })
    console.log(browser.version(), width + '×' + height, result)
    assert.equal(result.resizeMode, 'none')
    assert.ok(result.live && result.displayed)
    assert.deepEqual([result.width, result.height], [width, height])
    assert.ok(result.frames > 0 && result.frames === result.intact)
    await page.waitForFunction(() =>
      document.querySelector('#diagnostics').textContent.includes('Browser resize none'),
    )
    await page.click('#closeCam')
  } finally {
    await browser.close()
  }
}

const dir = await mkdtemp(join(tmpdir(), 'framing-'))
const server = serve(0)
try {
  await once(server, 'listening')
  const root = 'http://127.0.0.1:' + server.address().port
  for (const [width, height] of [
    [1280, 960],
    [1280, 720],
    [2560, 1920],
  ])
    await check(root, join(dir, 'input.y4m'), width, height)
} finally {
  server.close()
  await rm(dir, { recursive: true })
}
