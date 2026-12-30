import type { XmlNode } from './epub-archive'

// Draw a small vocabulary of static primitives in the publication worker.
// No publisher XML, styles, font names or URLs enter an image decoder.
const shapes = new Set(['circle', 'ellipse', 'rect', 'line', 'polygon', 'polyline', 'path', 'text'])
const colors = new Set(['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink',
  'gray', 'grey', 'silver', 'navy', 'teal', 'maroon', 'aqua', 'lime', 'olive', 'transparent', 'none'])
const maxCoord = 32_768

function coordinate(raw?: string, fallback = 0) {
  if (raw === undefined) return fallback
  if (raw.length > 32 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px)?$/u.test(raw)) return NaN
  const value = Number.parseFloat(raw)
  return Math.abs(value) <= maxCoord ? value : NaN
}

function numbers(raw: string) {
  if (raw.length > 8192) return []
  const list = raw.trim().split(/[\s,]+/u).map(token => coordinate(token))
  return list.every(Number.isFinite) ? list : []
}

function paint(raw: string | undefined, inherited: string) {
  if (!raw) return inherited
  if (raw.length <= 16 && (colors.has(raw) || /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu.test(raw))) return raw
  return 'none'
}

function geometry(node: XmlNode) {
  const { tag, attrs } = node
  const x = coordinate(attrs.x)
  const y = coordinate(attrs.y)
  const path = new Path2D()
  switch (tag) {
    case 'rect': {
      const w = coordinate(attrs.width)
      const h = coordinate(attrs.height)
      if (!(w > 0 && h > 0)) return
      path.rect(x, y, w, h)
      break
    }
    case 'circle':
    case 'ellipse': {
      const rx = coordinate(tag === 'circle' ? attrs.r : attrs.rx)
      const ry = coordinate(tag === 'circle' ? attrs.r : attrs.ry)
      if (!(rx > 0 && ry > 0)) return
      path.ellipse(coordinate(attrs.cx), coordinate(attrs.cy), rx, ry, 0, 0, 2 * Math.PI)
      break
    }
    case 'line':
      path.moveTo(coordinate(attrs.x1), coordinate(attrs.y1))
      path.lineTo(coordinate(attrs.x2), coordinate(attrs.y2))
      break
    case 'polygon':
    case 'polyline': {
      const points = numbers(attrs.points ?? '')
      if (points.length < 4 || points.length % 2 !== 0) return
      for (let i = 0; i < points.length; i += 2) {
        const x = points[i]
        const y = points[i + 1]
        if (x === undefined || y === undefined) return
        if (i === 0) path.moveTo(x, y)
        else path.lineTo(x, y)
      }
      if (tag === 'polygon') path.closePath()
      break
    }
    case 'path': {
      const d = attrs.d
      if (!d || d.length > 8192 || !/^[Mm][\sMmZzLlHhVvCcSsQqTtAa\d+.,-]+$/u.test(d)) return
      for (const n of d.matchAll(/\d+(?:\.\d*)?|\.\d+/gu)) {
        if (Number(n[0]) > maxCoord) return
      }
      return new Path2D(d)
    }
    default: return
  }
  return path
}

export async function rasterize(root: XmlNode, maxSide: number) {
  if (root.tag !== 'svg' || typeof OffscreenCanvas === 'undefined' || typeof Path2D === 'undefined') return
  const box = numbers(root.attrs.viewBox ?? '')
  const [left = 0, top = 0, w = coordinate(root.attrs.width, 300), h = coordinate(root.attrs.height, 150)] = box
  if (!(w >= 1 && h >= 1) || (box.length && box.length !== 4)) return
  // Limit both backing pixels and aggregate work for overdraw and long paths.
  let count = 0
  let data = 0
  function inspect(node: XmlNode): boolean {
    if (++count > 256) return false
    for (const value of Object.values(node.attrs)) data += value.length
    if (data > 32_768) return false
    return node.children.every(child => typeof child === 'string' || inspect(child))
  }
  if (!inspect(root)) return
  const scale = Math.min(1, Math.min(1024, maxSide) / Math.max(w, h), Math.sqrt(32_000_000 / (count * w * h)))
  const width = Math.max(1, Math.round(w * scale))
  const height = Math.max(1, Math.round(h * scale))
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(scale, scale)
  ctx.translate(-left, -top)

  let painted = 0
  function draw(node: XmlNode, context: OffscreenCanvasRenderingContext2D,
    fill = 'black', stroke = 'none', thickness = 1) {
    const { attrs, tag } = node
    if (attrs.transform || attrs.hidden !== undefined || attrs.display === 'none' || attrs.visibility === 'hidden') return
    fill = paint(attrs.fill, fill)
    stroke = paint(attrs.stroke, stroke)
    thickness = coordinate(attrs['stroke-width'], thickness)
    if (node === root || tag === 'g') {
      for (const child of node.children) {
        if (typeof child !== 'string' && (child.tag === 'g' || shapes.has(child.tag))) {
          draw(child, context, fill, stroke, thickness)
        }
      }
      return
    }
    if (tag === 'text' && fill !== 'none') {
      const size = coordinate(attrs['font-size'], 16)
      if (!(size >= 1 && size <= 128)) return
      const text = node.children.find(child => typeof child === 'string')
      if (!text) return
      context.font = String(size) + 'px sans-serif'
      context.fillStyle = fill
      context.fillText(text.slice(0, 256), coordinate(attrs.x), coordinate(attrs.y))
      painted++
      return
    }
    const path = geometry(node)
    if (!path) return
    if (fill !== 'none' && tag !== 'line') {
      context.fillStyle = fill
      context.fill(path, attrs['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero')
      painted++
    }
    if (stroke !== 'none' && thickness > 0 && thickness <= 128) {
      context.lineWidth = thickness
      context.strokeStyle = stroke
      context.stroke(path)
      painted++
    }
  }
  draw(root, ctx)
  if (!painted) return
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return { blob, width, height, freeze: false }
}
