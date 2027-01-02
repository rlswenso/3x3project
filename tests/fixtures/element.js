// The part of a browser's Element that the page code uses, for tests without a
// browser. One copy, so that a new DOM call in the page needs adding only here.
const drawing = new Proxy({}, { get: () => () => ({ addColorStop() {} }) })

export class Element {
  parent = null
  children = []
  dataset = {}
  textContent = ''
  value = ''
  hidden = false
  attributes = new Map()
  classes = new Set()
  classList = {
    contains: (name) => this.classes.has(name),
    toggle: (name, on = !this.classes.has(name)) => {
      this.classes[on ? 'add' : 'delete'](name)
      return on
    },
  }
  getContext() {
    return drawing
  }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Element) node.leave(this)
    this.children.push(...nodes)
  }
  replaceChildren(...nodes) {
    for (const node of this.children) if (node instanceof Element) node.parent = null
    this.children = []
    this.append(...nodes)
  }
  // As in a browser, a moved element loses focus and a hidden one cannot get
  // it, and nothing can follow an element that is not on the page.
  after(node) {
    if (!this.parent) return
    node.leave(this.parent)
    this.parent.children.splice(this.parent.children.indexOf(this) + 1, 0, node)
  }
  leave(next) {
    if (this.parent) {
      if (document.activeElement === this) document.activeElement = null
      this.parent.children = this.parent.children.filter((child) => child !== this)
    }
    this.parent = next
  }
  get nextElementSibling() {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  focus() {
    for (let el = this; el; el = el.parent) if (el.hidden) return
    document.activeElement = this
  }
  querySelector() {
    return null
  }
  getBoundingClientRect() {
    return { top: 0 }
  }
  addEventListener() {}
  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null
  }
  removeAttribute(name) {
    this.attributes.delete(name)
  }
  load() {}
  pause() {}
}
