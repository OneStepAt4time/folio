import { el } from './ui'

type Turn = (step: -1 | 1) => void

function overlayOpen() {
  return document.querySelector('dialog[open], :popover-open') !== null
}

/** The page buttons remain a keyboard-accessible alternative to all gestures. */
export function initNavigation(turn: Turn, turnTo: (page: number) => void) {
  const viewport = el('viewport')
  const progress = el('progress', HTMLInputElement)
  el('prev').onclick = () => turn(-1)
  el('next').onclick = () => turn(1)
  progress.oninput = () => turnTo(progress.valueAsNumber - Number(progress.min))

  document.onkeydown = event => {
    if (overlayOpen() || event.altKey || event.ctrlKey || event.metaKey
      || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
    switch (event.key) {
      case 'ArrowRight': case 'PageDown': turn(1); break
      case 'ArrowLeft': case 'PageUp': turn(-1); break
      case 'Home': turnTo(0); break
      case 'End': turnTo(Number(progress.max) - Number(progress.min)); break
      default: return
    }
    event.preventDefault()
  }

  const continuous = () => el('reader').dataset.layout === 'scroll'
  let start: Touch | undefined
  viewport.ontouchstart = event => { start = event.touches.length === 1 ? event.touches[0] : undefined }
  viewport.ontouchend = event => {
    const end = event.changedTouches[0]
    const origin = start
    start = undefined
    if (continuous() || !origin || !end || window.getSelection()?.toString()) return
    const dx = end.clientX - origin.clientX
    if (Math.abs(dx) > 48 && Math.abs(dx) > 2 * Math.abs(end.clientY - origin.clientY)) turn(dx < 0 ? 1 : -1)
  }

  // Group a trackpad's inertial events into one page turn. Zoom gestures and
  // scrolling in the index or a dialog stay with the browser.
  let lastWheel = 0
  let wheelDistance = 0
  el('reader').addEventListener('wheel', event => {
    if (continuous() || event.ctrlKey || event.metaKey || overlayOpen()) return
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
    if (event.timeStamp - lastWheel > 180) wheelDistance = 0
    lastWheel = event.timeStamp
    if (Math.abs(wheelDistance) >= 48) return
    wheelDistance += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? delta : delta * 20
    if (Math.abs(wheelDistance) >= 48) turn(wheelDistance > 0 ? 1 : -1)
  }, { passive: true })
}
