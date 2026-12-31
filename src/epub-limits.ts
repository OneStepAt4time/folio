// Limit individual allocations, independent of the size of the publication.
export const MiB = 1024 * 1024
export const MAX_XML_DEPTH = 96
export const MAX_XML_NODES = 100_000
export const MAX_XML_WORK = {
  chapter: MAX_XML_NODES, navigation: 50_000, package: 80_000, control: 20_000, vector: 4096,
}
export type XmlRole = keyof typeof MAX_XML_WORK
export const MAX_RECORDS = 8192
export const MAX_XML_ATTRIBUTES = 32_768
export const MAX_CHAPTERS = 8192
export const MAX_IMAGE_BYTES = 16 * MiB
export const MAX_SVG_BYTES = 512 * 1024
export const MAX_CREATORS = 16
export const MAX_LABEL = 512

// Worker replies, stored entries and JSON backups share the same bounds.
export function validCreators(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_CREATORS
    && value.every((name: unknown) => typeof name === 'string' && name.length > 0 && name.length <= MAX_LABEL)
}
