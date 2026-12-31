import type { Book, Illustration } from './epub'
import { MiB } from './epub-limits'

/**
 * Only visible illustrations get a blob URL. Remember their dimensions after
 * eviction so scrolling back across CSS columns does not change pagination.
 */
export function watchImages(book: Book, viewport: HTMLElement, reflow: () => void) {
  let closed = false
  const active = new Map<HTMLImageElement, AbortController>()
  const visible = new Set<HTMLImageElement>()
  const retained = new Map<HTMLImageElement, Illustration>()
  function fill() {
    for (const img of visible) {
      if (active.size >= 16) break
      show(img)
    }
  }
  function release(img: HTMLImageElement) {
    active.get(img)?.abort()
    active.delete(img)
    retained.delete(img)
    img.onload = img.onerror = null
    if (img.hasAttribute('src')) {
      URL.revokeObjectURL(img.src)
      img.removeAttribute('src')
    }
  }

  function unavailable(img: HTMLImageElement) {
    observer.unobserve(img)
    visible.delete(img)
    release(img)
    img.removeAttribute('data-image')
    fill()
    reflow()
  }

  function show(img: HTMLImageElement) {
    const path = img.dataset.image
    if (!path || !book.image || active.has(img)) return
    const task = new AbortController()
    active.set(img, task)
    book.image(path, task.signal).then(image => {
      if (task.signal.aborted) return
      if (!image) {
        unavailable(img)
        return
      }
      const { blob } = image
      let bytes = blob.size
      let pixels = image.pixels
      for (const item of retained.values()) {
        bytes += item.blob.size
        pixels += item.pixels
      }
      if (bytes > 24 * MiB || pixels > 24_000_000) {
        unavailable(img)
        return
      }
      retained.set(img, image)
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
      if (entry.isIntersecting) visible.add(entry.target)
      else {
        visible.delete(entry.target)
        release(entry.target)
      }
    }
    fill()
  }, { root: viewport })
  for (const img of viewport.querySelectorAll('img[data-image]')) observer.observe(img)

  return () => {
    closed = true
    observer.disconnect()
    visible.clear()
    for (const img of active.keys()) release(img)
  }
}
