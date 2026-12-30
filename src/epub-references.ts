import './epub-references.css'
import type { Book } from './epub'
import { watchImages } from './images'
import { textElement } from './ui'

/** Reading a note or copying an address never creates a chapter position.
 * The native modal restores focus to the reference when the reader closes it. */
export function initReferences(article: HTMLElement, current: () => Book,
  openChapter: (index: number, fragment?: string) => void) {
  const dialog = document.createElement('dialog')
  dialog.className = 'reference'
  const heading = document.createElement('h2')
  heading.id = 'reference-title'
  dialog.setAttribute('aria-labelledby', heading.id)
  const close = textElement('button', 'Close')
  const row = document.createElement('div')
  row.className = 'row'
  row.append(heading, close)
  const panel = document.createElement('div')
  panel.className = 'reference-body'
  dialog.append(row, panel)
  document.body.append(dialog)
  let task: AbortController | undefined
  let stopImages: (() => void) | undefined

  function clear() {
    task?.abort()
    stopImages?.()
    task = undefined
    stopImages = undefined
    panel.replaceChildren()
  }
  close.onclick = () => dialog.close()
  dialog.onclose = () => { if (!dialog.open) clear() }

  function address(url: string) {
    const input = document.createElement('input')
    input.readOnly = true
    input.value = url
    input.setAttribute('aria-labelledby', heading.id)
    const help = textElement('p', 'Copy this address to use it outside Folio. No site has been opened.')
    help.setAttribute('role', 'status')
    const copy = textElement('button', 'Copy address')
    copy.className = 'primary'
    copy.onclick = () => {
      input.select()
      if (!('clipboard' in navigator)) {
        help.textContent = 'Use your device’s Copy command on the selected address.'
        return
      }
      navigator.clipboard.writeText(input.value).then(() => {
        help.textContent = 'Address copied.'
      }).catch(() => {
        help.textContent = 'Use your device’s Copy command on the selected address.'
      })
    }
    panel.append(input, help, copy)
    input.focus()
    input.select()
  }

  function inspect(button: HTMLButtonElement) {
    clear()
    const { note, fragment, external } = button.dataset
    const book = current()
    heading.textContent = external ? 'Web address' : 'Book note'
    if (!dialog.open) dialog.showModal()
    if (external) {
      address(external)
      return
    }
    close.focus()
    if (!note || !book.note) return
    task = new AbortController()
    const { signal } = task
    const status = textElement('p', 'Loading note…')
    status.setAttribute('role', 'status')
    panel.append(status)
    book.note(note, signal).then(content => {
      if (signal.aborted || current() !== book || !dialog.open) return
      const target = fragment ? content.getElementById(fragment) : undefined
      panel.replaceChildren(content)
      panel.scrollTop = 0
      if (book.image) stopImages = watchImages(book, panel, () => undefined)
      if (target) {
        target.tabIndex = -1
        target.focus()
        target.scrollIntoView({ block: 'nearest' })
      }
    }).catch(() => {
      if (!signal.aborted) status.textContent = 'This note is unavailable. Close to continue reading.'
    })
  }
  function activate(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest('button[data-note],button[data-external]')
    if (button instanceof HTMLButtonElement) inspect(button)
    const link = event.target.closest('a[data-chapter]')
    if (link instanceof HTMLAnchorElement && panel.contains(link)) {
      event.preventDefault()
      dialog.close()
      openChapter(Number(link.dataset.chapter), link.dataset.fragment)
    }
  }
  article.addEventListener('click', activate)
  panel.addEventListener('click', activate)
}
