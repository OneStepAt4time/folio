import './about.css'
import { el } from './ui'

/** Leave the static recovery message in place until the module has initialized. */
export function initAbout() {
  const about = el('about', HTMLDialogElement)
  el('about-button').onclick = () => {
    el('settings').hidePopover()
    about.showModal()
  }
  about.onclose = () => el('appearance').focus()
  el('startup-error').hidden = true
}
