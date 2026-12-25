// Synthetic times begin at frame zero and include repeat presentations.
// Wall-clock validation is only the resolving call on accepted scans.
function percentiles(values) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  const rank = (p) => Number(values[Math.ceil(p * values.length) - 1].toFixed(2))
  return { median: rank(0.5), p95: rank(0.95) }
}

export class ScanScore {
  accepted = []
  validation = []
  timeouts = []
  wrong = 0

  record(scanner, reference, frameMs) {
    if (!scanner.result) {
      this.timeouts.push(frameMs)
      return 'incomplete'
    }
    this.accepted.push(frameMs + scanner.validationMs)
    this.validation.push(scanner.validationMs)
    if (reference === scanner.result.state) return 'exact'
    this.wrong++
    console.error('Wrong acceptance', { reference, actual: scanner.result.state })
    return 'wrong'
  }

  report() {
    console.log({
      total: this.accepted.length + this.timeouts.length,
      exact: this.accepted.length - this.wrong,
      wrong: this.wrong,
      incomplete: this.timeouts.length,
      acceptedMs: percentiles(this.accepted),
      validationMs: percentiles(this.validation),
      incompleteMs: percentiles(this.timeouts),
    })
    if (this.wrong) process.exitCode = 1
  }
}
