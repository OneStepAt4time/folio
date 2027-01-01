import type { Book } from './epub'
import chapters from 'virtual:sample'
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
    chapters: chapters.map(({ title }, index) => ({ title, path: String(index) })),
    async read(index, signal) {
      signal?.throwIfAborted()
      const chapter = chapters[index]
      if (!chapter) throw new Error('This chapter is unavailable.')
      const { title, gzip } = chapter
      const bytes = Uint8Array.from(atob(gzip), char => char.charCodeAt(0))
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'), signal ? { signal } : {})
      const paragraphs: unknown = await new Response(stream).json()
      signal?.throwIfAborted()
      if (!Array.isArray(paragraphs) || !paragraphs.every(p => typeof p === 'string')) {
        throw new Error('Invalid sample chapter.')
      }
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
      return content
    },
  }
}
