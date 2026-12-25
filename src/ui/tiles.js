import { FACES } from '../cube.js'
import { DEFAULT, names } from '../vision/colors.js'
import { $, text } from './dom.js'

export function initTiles(rescan) {
  for (const key of FACES) {
    const btn = document.createElement('button')
    const grid = document.createElement('canvas')
    grid.width = grid.height = 60
    const label = document.createElement('span')
    label.textContent = key + ' ' + names[FACES.indexOf(key)]
    btn.append(grid, label)
    btn.onclick = () => rescan(key)
    $('tiles').append(btn)
  }
}
let lastTiles
export function progress(scanner) {
  const count = Object.keys(scanner.faces).length
  const key = JSON.stringify([scanner.faces, scanner.partial, scanner.suspect])
  if (key === lastTiles) return
  lastTiles = key
  text($('scanCount'), count + ' / 6')
  for (const [i, btn] of Array.from($('tiles').children).entries()) {
    const face = FACES[i],
      cells = scanner.faces[face] ?? scanner.partial[face]
    btn.disabled = !scanner.faces[face]
    btn.dataset.partial = String(!!cells && btn.disabled)
    btn.title = !btn.disabled ? 'Rescan ' + face : 'Waiting for ' + face
    btn.setAttribute('aria-label', btn.title)
    const c = btn.firstChild.getContext('2d')
    for (let j = 0; j < 9; j++) {
      const value = FACES.indexOf(cells?.[j] ?? '?')
      c.fillStyle = value >= 0 ? 'rgb(' + DEFAULT[value].join(',') + ')' : cells ? '#926333' : '#444647'
      const x = (j % 3) * 20,
        y = Math.floor(j / 3) * 20
      c.fillRect(x, y, 17, 17)
      if (scanner.suspect?.key === face && scanner.suspect.index === j) {
        c.fillStyle = '#151515'
        c.fillRect(x + 1, y + 1, 15, 15)
        c.fillStyle = '#ffbf70'
        c.fillRect(x + 3, y + 3, 11, 11)
      }
    }
  }
}
