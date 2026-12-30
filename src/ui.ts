import {
  createElement, PanelLeft, Plus, Minus, Search, Bookmark, LibraryBig, Maximize, List,
  ChevronLeft, ChevronRight, X, BookOpen, Trash2, Minimize, type IconNode,
} from 'lucide'
import { defaults, fontSize, preferences, remember } from './storage'

export function el(id: string): HTMLElement
export function el<T extends HTMLElement>(id: string, type: new () => T): T
export function el(id: string, type: new () => HTMLElement = HTMLElement) {
  const element = document.getElementById(id)
  if (!(element instanceof type)) throw new Error(`Missing element: ${id}`)
  return element
}

export function textElement<K extends keyof HTMLElementTagNameMap>(tag: K, value: string) {
  const element = document.createElement(tag)
  element.textContent = value
  return element
}

export function icon(shape: IconNode) {
  return createElement(shape, { 'aria-hidden': 'true', 'stroke-width': 1.8, width: 21, height: 21 })
}

export function label(element: HTMLElement, value: string) {
  element.setAttribute('aria-label', value)
  element.title = value
}

export function removeButton(name: string, remove: () => void) {
  const button = document.createElement('button')
  label(button, name)
  button.append(icon(Trash2))
  button.onclick = remove
  return button
}

export function setCover(wrapper: HTMLElement, src: string | undefined) {
  wrapper.className = 'cover'
  if (src) {
    const img = new Image()
    img.alt = ''
    img.onerror = () => wrapper.replaceChildren(icon(BookOpen))
    img.src = src
    wrapper.replaceChildren(img)
  } else {
    wrapper.replaceChildren(icon(BookOpen))
  }
}

let timeout: number
export function notify(message: string, duration = 5000) {
  clearTimeout(timeout)
  el('notice').textContent = message
  if (duration) timeout = window.setTimeout(() => { el('notice').textContent = '' }, duration)
}

export function initControls() {
  const shapes = new Map<string, IconNode>(Object.entries({
    PanelLeft, Plus, Minus, Search, Bookmark, LibraryBig, Maximize, List, ChevronLeft, ChevronRight, X,
  }))
  for (const button of document.querySelectorAll('button')) {
    const shape = shapes.get(button.dataset.icon ?? '')
    if (shape) button.prepend(icon(shape))
    if (button.ariaLabel) button.title = button.ariaLabel
    if (button.hasAttribute('data-close')) button.onclick = () => button.closest('dialog')?.close()
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    let press: number | undefined
    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect()
      return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right
        || event.clientY < rect.top || event.clientY > rect.bottom)
    }
    dialog.onpointerdown = event => {
      press = event.isPrimary && event.button === 0 && outside(event) ? event.pointerId : undefined
    }
    dialog.onpointercancel = () => { press = undefined }
    dialog.onpointerup = event => {
      if (press === event.pointerId && outside(event)) dialog.close()
      press = undefined
    }
  }

  const expand = el('expand')
  expand.hidden = !document.fullscreenEnabled
  expand.onclick = () => {
    const action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    action.catch(() => notify('Full screen is unavailable. Try opening Folio in a new window.'))
  }
  document.onfullscreenchange = () => {
    expand.replaceChildren(icon(document.fullscreenElement ? Minimize : Maximize))
    label(expand, document.fullscreenElement ? 'Exit full screen' : 'Enter full screen')
  }
}

export function initAppearance(reflow: () => void) {
  let prefs = preferences()
  const themes = document.querySelectorAll<HTMLButtonElement>('.themes button')
  const smaller = el('smaller', HTMLButtonElement)
  const larger = el('larger', HTMLButtonElement)
  const layout = el('layout', HTMLSelectElement)
  const font = el('font', HTMLSelectElement)
  const leading = el('leading', HTMLSelectElement)
  function apply(save = true) {
    document.documentElement.dataset.theme = prefs.theme
    const chrome = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (chrome) chrome.content = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()
    const reader = el('reader')
    reader.dataset.layout = prefs.layout
    layout.value = prefs.layout
    reader.dataset.font = prefs.font
    reader.style.setProperty('--reading-size', `${prefs.size / 16}rem`)
    reader.style.setProperty('--leading', prefs.leading)
    font.value = prefs.font
    leading.value = prefs.leading
    el('size').textContent = `${prefs.size} px`
    smaller.disabled = prefs.size <= fontSize.min
    larger.disabled = prefs.size >= fontSize.max
    for (const button of themes) button.ariaPressed = String(button.dataset.theme === prefs.theme)
    if (save && !remember('appearance', prefs)) notify('Settings will reset when you close Folio. Allow browser storage to keep them.')
    if (save) reflow()
  }
  for (const button of themes) button.onclick = () => { prefs.theme = button.dataset.theme ?? 'paper'; apply() }
  smaller.onclick = () => { prefs.size--; apply() }
  larger.onclick = () => { prefs.size++; apply() }
  layout.onchange = () => { prefs.layout = layout.value; apply() }
  font.onchange = () => { prefs.font = font.value; apply() }
  leading.onchange = () => { prefs.leading = leading.value; apply() }
  el('reset').onclick = () => { prefs = { ...defaults }; apply() }
  apply(false)
  document.addEventListener('folio-preferences', () => { prefs = preferences(); apply(false); reflow() })
}

export function initPanel() {
  const narrow = matchMedia('(max-width: 860px)')
  const aside = el('sidebar')
  const drawer = el('drawer', HTMLDialogElement)
  const panel = el('panel')
  let collapsed = false
  function update() {
    const visible = narrow.matches ? drawer.open : !collapsed
    panel.ariaExpanded = String(visible)
    label(panel, visible ? 'Hide sidebar' : 'Show contents and bookmarks')
    document.body.classList.toggle('collapsed', !narrow.matches && collapsed)
  }
  function move() {
    const active = document.activeElement
    const focused = active instanceof HTMLElement && aside.contains(active) ? active : null
    if (narrow.matches) {
      drawer.append(aside)
      if (focused && !drawer.open) drawer.showModal()
    } else {
      if (drawer.open) collapsed = false
      drawer.close()
      el('reader').before(aside)
    }
    update()
    if (focused) {
      if (focused === el('close-drawer') && !narrow.matches) panel.focus()
      else focused.focus()
    }
  }
  panel.onclick = () => {
    if (narrow.matches) drawer.showModal()
    else collapsed = !collapsed
    update()
    if (narrow.matches) aside.scrollTop = 0
    else aside.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }
  el('close-drawer').onclick = () => drawer.close()
  drawer.onclose = update
  narrow.onchange = move
  move()
}
