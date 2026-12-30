import type { Book } from './epub'

/**
 * Only visible illustrations get a blob URL. Remember their dimensions after
 * eviction so scrolling back across CSS columns does not change pagination.
 */
export function watchImages(book: Book, viewport: HTMLElement, reflow: () => void) {
  let closed = false
  const active = new Map<HTMLImageElement, AbortController>()
  function release(img: HTMLImageElement) {
    active.get(img)?.abort()
    active.delete(img)
    img.onload = img.onerror = null
    if (img.hasAttribute('src')) {
      URL.revokeObjectURL(img.src)
      img.removeAttribute('src')
    }
  }

  function unavailable(img: HTMLImageElement) {
    observer.unobserve(img)
    release(img)
    img.removeAttribute('data-image')
    reflow()
  }

  function show(img: HTMLImageElement) {
    const path = img.dataset.image
    if (!path || !book.image || active.has(img)) return
    const task = new AbortController()
    active.set(img, task)
    book.image(path, task.signal).then(blob => {
      if (task.signal.aborted) return
      if (!blob) {
        unavailable(img)
        return
      }
      img.onload = () => {
        if (!img.hasAttribute('width')) img.width = img.naturalWidth
        if (!img.hasAttribute('height')) img.height = img.naturalHeight
        // A src-less image can grow to fit its alt text and move later
        // columns out of view. Preserve its box even while it is unloaded.
        img.style.aspectRatio = `${img.getAttribute('width')} / ${img.getAttribute('height')}`
        reflow()
      }
      img.onerror = () => unavailable(img)
      img.src = URL.createObjectURL(blob)
    }).catch(() => {
      if (!task.signal.aborted) unavailable(img)
    })
  }

  const observer = new IntersectionObserver(entries => {
    if (closed) return
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLImageElement)) continue
      if (entry.isIntersecting) show(entry.target)
      else release(entry.target)
    }
  }, { root: viewport })
  for (const img of viewport.querySelectorAll('img[data-image]')) observer.observe(img)

  return () => {
    closed = true
    observer.disconnect()
    for (const img of active.keys()) release(img)
  }
}
