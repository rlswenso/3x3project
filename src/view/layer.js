// Display geometry only. A caller must supply an actual confirmed event
// and the corresponding two states. Neither value is inferred here.
import { FACES, turn } from '../cube.js'
import { normals, stickers, cross } from '../geometry.js'
import { dot } from '../tracking/pose.js'

export function planLayer(before, after, move, now, reduced) {
  if (
    reduced ||
    !before ||
    !move ||
    !/^[URFDLB]['2]?$/.test(move) ||
    !/^[URFDLB]{54}$/.test(before) ||
    turn(before, move) !== after
  )
    return null
  return { move, start: now, duration: move[1] === '2' ? 145 : 115 }
}

export function layerProgress(layer, now) {
  const t = Math.min(1, Math.max(0, (now - layer.start) / layer.duration))
  return t * t * (3 - 2 * t)
}

// For the orthographic inspection view the state was already projected to
// view order. A physical face keeps its clockwise sign under any regrip.
export function viewMove(move, pose) {
  return FACES[pose.indexOf(move[0])] + move.slice(1)
}

function span(axis, moving) {
  if (!axis) return [0, 3]
  if (axis > 0) return moving ? [2, 3] : [0, 2]
  return moving ? [0, 1] : [1, 3]
}

// Project two solid rectangular prisms, split at axis·point = 0.5.
// They never interpenetrate, so the plane itself gives an exact draw order.
// Each prism is convex and only its outward-facing surfaces can be visible.
export function layerFaces(camera, move, progress, arcSign = 1) {
  const { r, d, z, f, s, x, y, w, h } = camera
  const ox = f ? (x - w / 2) / f : 0,
    oy = f ? (y - h / 2) / f : 0,
    ratio = f ? s / f : 0
  const basis = (v) => [dot(r, v), dot(d, v), dot(z, v)]
  const toward = ([a, b, c]) => c - ox * a - oy * b
  const axis = normals[FACES.indexOf(move[0])]
  // A half turn has a single canonical token but two measured directions.
  const angle = progress * Math.PI * (move[1] === '2' ? arcSign : move[1] === "'" ? -0.5 : 0.5)
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  function rotate(v) {
    const tangent = cross(v, axis),
      parallel = dot(v, axis) * (1 - cos)
    return v.map((a, i) => a * cos + tangent[i] * sin + parallel * axis[i])
  }
  const result = []
  const movingNear = toward(basis(axis)) > 0.5 * ratio
  for (const moving of [!movingNear, movingNear]) {
    const transform = moving ? (v) => basis(rotate(v)) : basis
    for (const [index, n] of normals.entries()) {
      const axial = dot(axis, n)
      const cap = moving ? axial === -1 : axial === 1
      // Exposed joint surfaces are plain plastic, not an extra sticker face.
      const plane = cap ? 0.5 * axial : 1.5
      const normal = transform(n)
      const facing = toward(normal) - plane * ratio
      if (facing <= 1e-5) continue
      const { right, down } = stickers[9 * index + 4]
      const [u0, u1] = span(dot(axis, right), moving)
      const [v0, v1] = span(dot(axis, down), moving)
      const across = transform(right),
        vertical = transform(down)
      function point(u, v) {
        u -= 1.5
        v -= 1.5
        const depth = plane * normal[2] + u * across[2] + v * vertical[2]
        const perspective = 1 / (1 - ratio * depth)
        return [
          (plane * normal[0] + u * across[0] + v * vertical[0] + ox * depth) * perspective,
          (plane * normal[1] + u * across[1] + v * vertical[1] + oy * depth) * perspective,
        ]
      }
      result.push({ index, normal, point, moving, cap, u0, u1, v0, v1 })
    }
  }
  return result
}

// The rotating slab can protrude beyond the unturned silhouette. Retain
// the measured framing unless that would cut off the moving corners.
export function fitLayer(layout, faces) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const { point, u0, u1, v0, v1 } of faces) {
    for (const u of [u0 - 0.04, u1 + 0.04])
      for (const v of [v0 - 0.04, v1 + 0.04]) {
        const [a, b] = point(u, v)
        left = Math.min(left, a)
        right = Math.max(right, a)
        top = Math.min(top, b)
        bottom = Math.max(bottom, b)
      }
  }
  const scale = Math.min(layout.scale, 416 / (right - left), 336 / (bottom - top))
  return {
    faces,
    scale,
    cx: Math.max(2 - scale * left, Math.min(418 - scale * right, layout.cx)),
    cy: Math.max(2 - scale * top, Math.min(338 - scale * bottom, layout.cy)),
    floor: layout.floor,
  }
}
