import { MiB } from './epub-limits'
import { el, notify } from './ui'

let requested = false

export async function storageUsage(imported: boolean) {
  const output = el('storage-usage')
  const fallback = 'Your browser may remove books to free up space. Keep a backup.'
  try {
    if (!('storage' in navigator)) { output.textContent = fallback; return }
    const storage: Partial<StorageManager> = navigator.storage
    let persistent = await storage.persisted?.().catch(() => undefined)
    if (imported && !persistent && !requested && typeof storage.persist === 'function') {
      requested = true
      persistent = await storage.persist().catch(() => false)
      if (!persistent) {
        const warning = 'Persistent storage was not granted. ' + fallback
        if (!el('shelf', HTMLDialogElement).open && !el('notice').textContent) notify(warning)
      }
    }
    const estimate = await storage.estimate?.().catch(() => undefined)
    const used = estimate?.usage
    const quota = estimate?.quota
    const usage = typeof used === 'number' && typeof quota === 'number'
      ? `Estimated site storage: ${(used / MiB).toFixed(1)} of ${(quota / MiB).toFixed(1)} MiB. `
      : 'Storage estimate unavailable. '
    output.textContent = usage + (persistent ? 'Persistent storage granted.' :
      (persistent === false ? 'Persistent storage not granted. ' : 'Persistence unavailable. ') + fallback)
  } catch {
    output.textContent = fallback
  }
}
