// Keep just the latest waiting image behind one inference. The worker
// always returns the exact pixels and timestamp used for its landmarks.
export const MAX_AGE_MS = 180
const MAX_WAIT_MS = 40

export class HandFrames {
  // An unbound worker can warm the GPU using generated pixels during scan.
  // No camera frames are sent until an attempt claims the ready worker.
  static warm(host = globalThis) {
    return new HandFrames(null, () => {}, host)
  }
  constructor(onFrame, onFailure, host = globalThis) {
    this.host = host
    this.onFrame = onFrame
    this.onFailure = onFailure
    this.stats = { waitingForModel: 0, sent: 0, replaced: 0, expired: 0, late: 0, received: 0 }
    this.stats.delegate = onFrame ? 'CPU' : 'GPU'
    this.consecutiveLate = 0
    this.lastAt = -Infinity
    this.pending = this.next = null
    this.ready = false
    try {
      const worker = new host.Worker(new URL('./hands-worker.js', import.meta.url), {
        type: 'module',
        name: onFrame ? 'hands' : 'warm-gpu',
      })
      this.worker = worker
      this.timeout = host.setTimeout(() => this.fail(), 10000)
      worker.onerror = (event) => {
        event.preventDefault()
        this.fail()
      }
      worker.onmessageerror = () => this.fail()
      worker.onmessage = ({ data }) => this.receive(data)
    } catch {
      queueMicrotask(() => this.fail())
    }
  }
  static connect(onFrame, onFailure, warm) {
    if (warm?.ready && !warm.closed && !warm.onFrame) {
      warm.onFrame = onFrame
      warm.onFailure = onFailure
      return warm
    }
    warm?.close()
    return new HandFrames(onFrame, onFailure)
  }
  receive(data) {
    if (this.closed) return
    if (data?.error) return this.fail()
    this.host.clearTimeout(this.timeout)
    if (!this.ready && data?.ready) {
      this.ready = true
      this.stats.startupMs = data.startupMs
      return
    }
    const job = this.pending
    if (
      !job ||
      data?.atMs !== job.atMs ||
      !(data.data instanceof Uint8ClampedArray) ||
      data.data.length !== 4 * job.width * job.height ||
      !Array.isArray(data.hands)
    )
      return this.fail()
    const now = this.host.performance.now()
    const stale = now - job.atMs > MAX_AGE_MS
    if (stale) {
      this.stats.late++
      if (++this.consecutiveLate >= 6) return this.fail()
    } else this.consecutiveLate = 0

    // Overlap recognition with the main thread's desk check. Do not
    // spend another inference on an image that waited through a stall.
    const next = this.next
    this.pending = this.next = null
    if (next) {
      if (now - next.atMs > MAX_WAIT_MS) this.stats.expired++
      else this.dispatch(next)
    }
    if (stale || this.closed) return
    this.stats.received++
    this.onFrame(data.data, job.width, job.height, job.atMs, data.hands)
  }
  send(data, width, height, atMs) {
    if (!this.onFrame || !this.ready || this.closed || !Number.isFinite(atMs) || atMs <= this.lastAt) return
    this.lastAt = atMs
    const frame = { data, width, height, atMs }
    if (!this.pending) return this.dispatch(frame)
    if (this.next) this.stats.replaced++
    this.next = frame
  }
  dispatch(frame) {
    this.pending = frame
    this.timeout = this.host.setTimeout(() => this.fail(), 2000)
    try {
      this.worker.postMessage(frame, [frame.data.buffer])
      this.stats.sent++
    } catch {
      this.fail()
    }
  }
  fail() {
    if (this.closed) return
    this.close()
    this.onFailure()
  }
  close() {
    this.closed = true
    this.host.clearTimeout(this.timeout)
    this.worker?.terminate()
    this.pending = this.next = this.worker = null
  }
}
