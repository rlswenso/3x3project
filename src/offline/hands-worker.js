// Local timing helper. The caller transfers one RGBA buffer at a time and
// owns the returned buffer. No frames or landmarks enter the solve log.
let task
let previous = -Infinity
const base = '/vendor/mediapipe'
const gpu = self.name === 'warm-gpu'

// Upstream includes an optional periodic metrics sender. Refuse every
// fetch except the two exact local asset reads, including before import.
// The worker also has a same-origin connect-src policy from the server.
const readAsset = self.fetch.bind(self)
const allowed = new Set(
  ['hand_landmarker.task', 'vision_wasm_module_internal.wasm'].map(
    (name) => self.location.origin + base + '/' + name,
  ),
)
self.fetch = async (input, init) => {
  const request = new Request(input, init)
  if (request.method !== 'GET' || !allowed.has(request.url))
    throw new TypeError('Only bundled hand detection files may be loaded.')
  return readAsset(request, { redirect: 'error' })
}

function fail(error) {
  self.postMessage({ error: error.message || 'Hand detection unavailable.' })
}

function detect({ data, width, height, atMs }) {
  try {
    if (!Number.isFinite(atMs) || atMs <= previous)
      throw new Error('Hand frames need increasing timestamps.')
    const image = new ImageData(data, width, height)
    // Leave timestamps 0 and 1 for the two generated GPU startup probes.
    const { landmarks } = task.detectForVideo(image, atMs + (gpu ? 2 : 0))
    previous = atMs
    const hands = landmarks.map((points) => points.map(({ x, y, z }) => ({ x, y, z })))
    self.postMessage({ hands, atMs, data }, [data.buffer])
  } catch (error) {
    fail(error)
  }
}

try {
  const began = performance.now()
  const { FilesetResolver, HandLandmarker } = await import('../../vendor/mediapipe/vision_bundle.js')
  const files = await FilesetResolver.forVisionTasks(base, true)
  task = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: base + '/hand_landmarker.task', delegate: gpu ? 'GPU' : 'CPU' },
    runningMode: 'VIDEO',
    numHands: 2,
  })
  if (gpu) {
    // Compile shaders before the first real image. A slow implementation
    // (e.g. software WebGL) should leave the ordinary CPU path available.
    const blank = new ImageData(640, 360)
    task.detectForVideo(blank, 0)
    const probe = performance.now()
    task.detectForVideo(blank, 1)
    if (performance.now() - probe > 35) throw Error('GPU probe too slow.')
  }
  self.onmessage = ({ data }) => detect(data)
  self.postMessage({ ready: true, startupMs: performance.now() - began })
} catch (error) {
  fail(error)
}
