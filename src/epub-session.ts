import EpubWorker from './epub-worker?worker&inline'
import { MiB } from './epub-limits'

async function sendRange(port: MessagePort, file: File | undefined, request: unknown) {
  try {
    if (!file || !request || typeof request !== 'object' ||
      !('offset' in request) || !('length' in request)) throw new Error()
    const { offset, length } = request
    if (typeof offset !== 'number' || typeof length !== 'number' ||
      !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
      offset < 0 || length < 0 || length > 4 * MiB || offset > file.size - length) throw new Error()
    const bytes = await file.slice(offset, offset + length).arrayBuffer()
    port.postMessage(bytes, [bytes])
  } catch {
    port.postMessage(null)
  } finally {
    port.close()
  }
}

type Request = File | { chapter: number; fragment?: string } | { image: string } | { note: string }

/** A terminated session requires a fresh worker, even for a valid chapter. */
export class SessionError extends Error {}

/**
 * One worker and one in-flight request per publication. Superseded tasks
 * leave the queue without reading. If a read has already started, drain its
 * reply before sending the next one so responses can never cross requests.
 */
export class EpubSession {
  private readonly worker = new EpubWorker()
  private pending = Promise.resolve()
  private stop: ((error: Error) => void) | undefined
  private closed = false
  private file: File | undefined
  private nextId = 0

  close = () => {
    this.closed = true
    this.file = undefined
    this.worker.terminate()
    this.stop?.(new SessionError('This book is closed. Reopen it from the library.'))
  }

  request(input: Request, signal?: AbortSignal): Promise<unknown> {
    const operation = this.pending.then(async () => {
      signal?.throwIfAborted()
      if (this.closed) throw new SessionError('Reopen the book from your library to continue reading.')
      const result = await this.exchange(input)
      signal?.throwIfAborted()
      return result
    })
    // An unreadable chapter must not block navigation to another one.
    this.pending = operation.then(() => undefined, () => undefined)
    return operation
  }

  private async exchange(input: Request) {
    const worker = this.worker
    if (input instanceof File) this.file = input
    const id = this.nextId++
    const timeout = window.setTimeout(() => {
      this.stop?.(new SessionError('Reading took too long. Reopen the book and try another chapter.'))
      this.close()
    }, 30_000)
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.stop = reject
        worker.onerror = worker.onmessageerror = () => {
          reject(new SessionError('Folio could not read this book. Try reopening it.'))
          this.close()
        }
        worker.onmessage = ({ data, ports }: MessageEvent<unknown>) => {
          if (ports[0]) {
            void sendRange(ports[0], this.file, data)
            return
          }
          if (!data || typeof data !== 'object' || !('id' in data) || data.id !== id) return
          if ('error' in data && typeof data.error === 'string') {
            reject(new Error(data.error))
          } else if ('result' in data) resolve(data.result)
          else reject(new SessionError('Invalid reply from the EPUB reader.'))
        }
        worker.postMessage(input instanceof File ? input : { ...input, id })
      })
    } finally {
      clearTimeout(timeout)
      this.stop = undefined
      worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
  }
}
