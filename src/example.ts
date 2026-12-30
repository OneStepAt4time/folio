import type { Book } from './epub'
import chapters from './verne.json'
import skyline from './london.webp'
import { textElement } from './ui'

function roman(value: number) {
  const units = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX']
  return 'X'.repeat(Math.floor(value / 10)) + (units[value % 10] ?? '')
}

/** Build the sample with the same chapter structure as an imported EPUB. */
export function example(): Book {
  return {
    title: 'Around the World in Eighty Days',
    author: 'Jules Verne',
    images: new Map(),
    chapters: chapters.map(({ title, paragraphs }, index) => {
      const content = document.createDocumentFragment()
      const header = document.createElement('header')
      header.append(textElement('span', `Chapter ${roman(index + 1)}`), ' ', textElement('h2', title))
      if (index === 0) {
        const image = new Image(1380, 460)
        image.alt = ''
        image.src = skyline
        header.append(image)
      }
      content.append(header)
      for (const p of paragraphs) content.append(' ', textElement('p', p))
      return { title, content, path: String(index) }
    }),
  }
}
