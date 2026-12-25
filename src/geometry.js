// Cube-local coordinates in cubies, indexed by URFDLB facelet.
const zero = [0, 0, 0]
export const normals = [
  [0, 1, 0],
  [1, 0, 0],
  [0, 0, 1],
  [0, -1, 0],
  [-1, 0, 0],
  [0, 0, -1],
]
export const add = (p, a, s) => p.map((v, i) => v + s * a[i])
export const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]

export const stickers = normals.flatMap((normal, face) => {
  const down = normals[face === 0 ? 2 : face === 3 ? 5 : 3]
  const right = cross(normal, down)
  return Array.from({ length: 9 }, (_, i) => {
    const center = add(add(add(zero, normal, 1.5), right, (i % 3) - 1), down, Math.floor(i / 3) - 1)
    return { normal, center, right, down }
  })
})

export function faceCorners(id, halfWidth = 1.5) {
  const { center, right, down } = stickers[9 * id + 4]
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) => add(add(center, right, halfWidth * x), down, halfWidth * y))
}
