// Hue alone can collapse red and fluorescent orange into the same bin.
// Learn their relative exposure from *all* directly observed warm stickers.
// Lightness helps only if both groups exist and their brightness differs.
export function warmAngle(c) {
  return c.hue > 300 ? c.hue - 360 : c.hue
}

export function isWarm(c) {
  const a = warmAngle(c)
  return c.sat >= 0.35 && c.hi >= 50 && a >= -27 && a <= 41
}

function coordinate(c, weight) {
  return warmAngle(c) + weight * Math.log2((c.hi * Math.sqrt(c.sat)) / 150)
}

export function warmPair(red, orange) {
  if (!isWarm(red) || !isWarm(orange)) return null
  const difference = warmAngle(orange) - warmAngle(red)
  const exposure = Math.log2(orange.hi / red.hi) + 0.5 * Math.log2(orange.sat / red.sat)
  // With broad hue separation, stay independent of exposure.
  const weight = difference < 18 && exposure > (difference >= 10 ? 0.16 : 0.36) ? 17 : 0
  const low = coordinate(red, weight),
    high = coordinate(orange, weight)
  if (difference < 5 || high - low < 12) {
    // Fluorescent orange can contain much more green than red plastic
    // even when their hues are close. (R-G)/peak survives exposure changes.
    // Require two saturated modes and leave the middle unassigned.
    const gap = red.rg - orange.rg
    if (difference < 4 || gap < 0.1 || exposure < 0.2 || Math.min(red.sat, orange.sat) < 0.65) return null
    const near = (c, ref) =>
      Math.abs(c.rg - ref.rg) < gap / 3 && Math.abs(warmAngle(c) - warmAngle(ref)) < difference * 0.45
    return (c) => {
      if (!isWarm(c) || c.sat < 0.65) return -1
      return near(c, red) ? 0 : near(c, orange) ? 1 : -1
    }
  }
  const mid = (low + high) / 2
  const margin = Math.max(2, (high - low) * 0.1)
  return (c) => {
    if (!isWarm(c)) return -1
    const value = coordinate(c, weight)
    if (value < low - 21 || value > high + 18) return -1
    // On adjacent planes the same sticker pigment can differ by a stop.
    // Keep exposure as a tie-breaker when hues overlap, but do not let it
    // reverse a saturated sample very close to a well-separated center.
    if (weight && difference >= 14 && c.sat >= 0.55) {
      if (Math.abs(warmAngle(c) - warmAngle(red)) < difference / 4) return 0
      if (Math.abs(warmAngle(c) - warmAngle(orange)) < difference / 4) return 1
    }
    if (value < mid - margin && warmAngle(c) < warmAngle(orange) - 2) return 0
    if (value > mid + margin && warmAngle(c) > warmAngle(red) + 1) return 1
    return -1
  }
}

function median(group, key) {
  const sorted = group.map((c) => c[key]).sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

function representative(group) {
  return {
    hue: median(group, 'angle'),
    sat: median(group, 'sat'),
    hi: median(group, 'hi'),
    rg: median(group, 'rg'),
  }
}

// A warm cast raises red above green as well as lowering blue. A
// washed-out yellow with similar red and green is not a white reference.
export function warmTint(c) {
  return c.sat < 0.35 && c.rg > 0.065 && c.bg < -0.1
}

function clusters(samples) {
  if (samples.length < 12) return
  if (samples.length > 320) samples.splice(0, samples.length - 320)
  const ordered = [...samples].sort((a, b) => a.position - b.position)
  // Otsu's between-class variance also works when the newly exposed
  // color has just a few samples against a long view of the other one.
  const total = ordered.reduce((sum, c) => sum + c.position, 0)
  let sum = 0,
    best = 0,
    split = 0
  for (let i = 1; i <= ordered.length - 4; i++) {
    sum += ordered[i - 1].position
    if (i < 4) continue
    const rest = ordered.length - i
    const score = i * rest * (sum / i - (total - sum) / rest) ** 2
    if (score > best) {
      best = score
      split = i
    }
  }
  if (!split) return
  const a = representative(ordered.slice(0, split))
  const b = representative(ordered.slice(split))
  return { a, b, ordered }
}

export class Lighting {
  samples = []
  cool = []
  greens = null
  neutrals = []
  white = null
  pair = null

  // A color cast typically puts the green channel between red and
  // blue. Avoid using a washed-out green or a near-clipped reflection.
  observeWhite(colors) {
    const samples = colors.filter(
      (c) =>
        c.hi > 105 &&
        c.hi < 249 &&
        c.sat < 0.35 &&
        (c.sat < 0.14 ||
          (c.sat < 0.18 && Math.abs(c.rg) < 0.03 && c.bg > 0.09) ||
          (c.rg * c.bg < -0.0015 && Math.min(Math.abs(c.rg), Math.abs(c.bg)) > 0.036)),
    )
    // Under strong warm light the white pigment may be in the dead band
    // between neutral and chromatic. Require another patch of the same
    // tint in this frame. A solitary reflection cannot train this extension.
    const supported = samples.filter(
      (c) =>
        c.sat < 0.295 ||
        (warmTint(c) &&
          samples.some((other) => other !== c && Math.hypot(c.rg - other.rg, c.bg - other.bg) < 0.03)),
    )
    if (!supported.length) return
    this.neutrals.push(...supported)
    if (this.neutrals.length > 80) this.neutrals.splice(0, this.neutrals.length - 80)
    if (this.neutrals.length < 6) return
    const rg = median(this.neutrals, 'rg'),
      bg = median(this.neutrals, 'bg')
    const consistent = this.neutrals.filter((c) => Math.hypot(c.rg - rg, c.bg - bg) < 0.052)
    if (consistent.length >= 6 && consistent.length >= this.neutrals.length * 0.6)
      this.white = { rg, bg, sat: median(consistent, 'sat'), yellow: median(consistent, 'yellow') }
  }

  // A cool light source can shift green toward cyan. Name a
  // near-cyan center only if two well separated modes back it up.
  observeCool(colors) {
    const usable = colors.filter((c) => c.sat > 0.45 && c.hi > 60 && c.hue > 83 && c.hue < 266)
    if (!usable.length) return
    for (const c of usable) this.cool.push({ ...c, angle: c.hue, position: c.hue })
    const pair = clusters(this.cool)
    if (!pair) return
    const { a, b } = pair
    if (a.hue > 188 || b.hue - a.hue < 20) return
    // A single side changing its hue under a highlight is not a pair.
    // Require a second, unambiguously blue cluster for the cyan case.
    if (b.hue < 194) return
    this.greens = [a.hue, b.hue]
  }

  coolIndex(c) {
    if (!this.greens || c.sat < 0.35 || c.hi < 55 || c.hue < 165 || c.hue > 195) return -1
    const [green, blue] = this.greens
    const radius = Math.min(10, (blue - green) * 0.35)
    if (Math.abs(green - c.hue) < radius) return 2
    if (Math.abs(blue - c.hue) < radius) return 5
    return -1
  }

  observe(colors) {
    this.observeWhite(colors)
    this.observeCool(colors)
    let fresh = false
    for (const c of colors) {
      if (!isWarm(c) || c.sat <= 0.45) continue
      this.samples.push({ ...c, angle: warmAngle(c), position: coordinate(c, 10) })
      fresh = true
    }
    if (!fresh) return false
    const found = clusters(this.samples)
    if (!found) return false
    const { a, b, ordered } = found
    if (a.hue > 13 || b.hue < 5 || b.hue > 40) return
    const pair = warmPair(a, b)
    if (!pair) return
    // Do not move the boundary on the strength of a few outliers.
    if (ordered.filter((c) => pair(c) < 0).length > ordered.length * 0.2) return
    this.orange = b.hue
    this.pair = pair
    return true
  }
}
