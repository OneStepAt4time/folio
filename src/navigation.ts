import { el } from './ui'

type Turn = (step: -1 | 1) => void

function overlayOpen() {
  return document.querySelector('dialog[open], :popover-open') !== null
}

/** The page buttons remain a keyboard-accessible alternative to all gestures. */
export function initNavigation(turn: Turn, turnTo: (page: number, transient?: boolean) => void) {
  const reader = el('reader')
  const viewport = el('viewport')
  const progress = el('progress', HTMLInputElement)
  const rtl = () => el('content').dir === 'rtl'
  el('prev').onclick = () => turn(-1)
  el('next').onclick = () => turn(1)
  progress.oninput = () => turnTo(progress.valueAsNumber - Number(progress.min), true)

  document.onkeydown = event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
      || (event.shiftKey && event.key !== ' ') || overlayOpen()) return
    if (event.target !== document.body && event.target !== reader && event.target !== viewport) return
    switch (event.key) {
      case 'ArrowRight': turn(rtl() ? -1 : 1); break
      case 'ArrowLeft': turn(rtl() ? 1 : -1); break
      case ' ': turn(event.shiftKey ? -1 : 1); break
      case 'PageDown': turn(1); break
      case 'PageUp': turn(-1); break
      case 'Home': turnTo(0); break
      case 'End': turnTo(Number(progress.max) - Number(progress.min)); break
      default: return
    }
    event.preventDefault()
  }

  function canPage(event: Event) {
    return reader.dataset.layout === 'pages' && !event.defaultPrevented && !overlayOpen()
      && !(event.target instanceof Element && event.target.closest('button, a, input, select'))
      && window.getSelection()?.isCollapsed !== false
      && (window.visualViewport?.scale ?? 1) <= 1
  }

  let start: Touch | undefined
  viewport.addEventListener('touchstart', event => {
    start = event.touches.length === 1 && canPage(event) ? event.touches[0] : undefined
  }, { passive: true })
  viewport.addEventListener('touchmove', event => {
    if (event.touches.length !== 1) start = undefined
  }, { passive: true })
  viewport.addEventListener('touchcancel', () => { start = undefined })
  viewport.addEventListener('touchend', event => {
    const end = event.changedTouches[0]
    const origin = start
    start = undefined
    if (!origin || !end || end.identifier !== origin.identifier || event.touches.length || !canPage(event)) return
    const dx = end.clientX - origin.clientX
    if (Math.abs(dx) > 48 && Math.abs(dx) > 2 * Math.abs(end.clientY - origin.clientY)) {
      turn((dx < 0) !== rtl() ? 1 : -1)
    }
  })

  // Accumulate small trackpad events but turn only once per inertial burst.
  let lastWheel = 0
  let wheelDistance = 0
  viewport.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey || reader.dataset.layout !== 'pages') return
    const allowed = canPage(event)
    // Keep the native pan from moving the columns a second time.
    if (event.deltaX || event.shiftKey) event.preventDefault()
    if (!allowed) return
    if (event.timeStamp - lastWheel > 180) wheelDistance = 0
    lastWheel = event.timeStamp
    if (Math.abs(wheelDistance) >= 48) return
    const scale = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight
      : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    wheelDistance += scale * (horizontal ? event.deltaX * (rtl() ? -1 : 1) : event.deltaY)
    if (Math.abs(wheelDistance) >= 48) turn(wheelDistance > 0 ? 1 : -1)
  }, { passive: false })
}
