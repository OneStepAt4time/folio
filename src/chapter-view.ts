/**
 * Keep a single source fragment for search, anchors and legacy positions.
 * Only clone a bounded part into CSS columns. A long chapter with tens of
 * thousands of paragraphs otherwise forces synchronous layout of every page.
 */
interface Part { start: number; range: Range }
interface Index { parts: Part[]; length: number; anchors: Map<string, number> }
const indexed = new WeakMap<DocumentFragment, Index>()
const maxPartNodes = 1800

// Empty formatting wrappers are common in generated XHTML. They do not add a
// position, image or reference, so retaining thousands of them only consumes
// the part budget and makes an otherwise readable chapter fail. Keep empty
// nodes that can still affect layout or navigation. The importer already
// bounds the resulting document, while ids retain the hard boundary below for
// pathological anchor-only input.
function pruneEmptyNodes(source: DocumentFragment) {
  function keepEmpty(element: Element) {
    return ['BR', 'HR', 'WBR', 'IMG'].includes(element.tagName)
      || ['id', 'lang', 'dir', 'title'].some(name => element.hasAttribute(name))
  }

  function prune(parent: ParentNode) {
    for (const child of Array.from(parent.childNodes)) {
      if (child instanceof Element) {
        prune(child)
        if (!child.childNodes.length && !keepEmpty(child)) child.remove()
      } else if (child instanceof Text && !child.length) {
        child.remove()
      }
    }
  }

  prune(source)
}

export async function indexChapter(source: DocumentFragment, signal?: AbortSignal) {
  pruneEmptyNodes(source)
  const anchors = new Map<string, number>()
  const range = document.createRange()
  range.selectNodeContents(source)
  let part = { start: 0, range }
  const parts: Part[] = [part]
  let length = 0
  let nodes = 0
  let count = 0
  let lastYield = performance.now()

  function split(node: Node, offset?: number) {
    const next = document.createRange()
    next.selectNodeContents(source)
    if (offset === undefined) part.range.setEndBefore(node)
    else part.range.setEnd(node, offset)
    next.setStart(part.range.endContainer, part.range.endOffset)
    part = { start: length, range: next }
    parts.push(part)
    nodes = 0
  }

  const walker = document.createTreeWalker(source, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++count % 1024 === 0 && performance.now() - lastYield > 8) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      lastYield = performance.now()
    }
    const units = length - part.start
    // Empty elements cannot start another part at the same text offset.
    // Stop safely if further splitting would lose anchors or semantics.
    if (!units && nodes >= maxPartNodes) throw new Error('Too many empty elements in this chapter. Try another edition.')
    // Prefer a complete block. A very large list or paragraph may itself
    // exceed the budget, so a safe fallback also handles inline content.
    if (units && (nodes >= maxPartNodes || units >= 32768 ||
      ((nodes >= 1200 || units >= 24000) && node instanceof Element &&
        node.matches('p,li,h1,h2,h3,h4,h5,h6,div,section,figure,table,tr,blockquote,pre')))) split(node)
    nodes++
    if (node instanceof Element) {
      if (node.id && !anchors.has(node.id)) anchors.set(node.id, parts.length - 1)
      if (node instanceof HTMLImageElement) length++
    } else if (node instanceof Text) {
      let start = 0
      while (node.length - start > 32768) {
        let end = start + 32768
        const space = node.data.lastIndexOf(' ', end - 1)
        if (space >= end - 2048) end = space + 1
        else if (/[\uDC00-\uDFFF]/u.test(node.data.charAt(end))) end--
        length += end - start
        split(node, end)
        start = end
      }
      length += node.length - start
    }
  }
  signal?.throwIfAborted()
  indexed.set(source, { parts, length, anchors })
}

export function chapterLength(source: DocumentFragment) {
  return indexed.get(source)?.length
}

export function chapterView(source: DocumentFragment, offset: number | 'end', fragment?: string, requested?: number) {
  const data = indexed.get(source)
  if (data && data.parts.length > 1) {
    const { parts, length, anchors } = data
    const index = requested ?? (fragment ? anchors.get(fragment) : undefined)
      ?? (offset === 'end' ? parts.length - 1 : parts.findLastIndex(part => part.start <= offset))
    const part = parts[index]
    if (part) {
      const content = part.range.cloneContents()
      // A Range excludes its common ancestor. Preserve its language,
      // direction and semantics through cuts in nested markup.
      let ancestor = part.range.commonAncestorContainer
      if (ancestor instanceof Text && ancestor.parentNode) ancestor = ancestor.parentNode
      while (ancestor instanceof Element) {
        const wrapper = ancestor.cloneNode(false)
        wrapper.appendChild(content)
        content.append(wrapper)
        if (!ancestor.parentNode) break
        ancestor = ancestor.parentNode
      }
      return { index, count: parts.length, start: part.start, length, content }
    }
  }
  return { index: 0, count: 1, start: 0, length: data?.length, content: source.cloneNode(true) }
}
