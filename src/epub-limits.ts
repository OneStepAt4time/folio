// The library checks before reading a file into memory. The worker repeats
// the same check for books restored directly from IndexedDB.
export const MiB = 1024 * 1024
export const MAX_FILE_BYTES = 64 * MiB
export const MAX_XML_DEPTH = 96
export const TOO_LARGE_MESSAGE = `This book is too large. Choose an EPUB up to ${MAX_FILE_BYTES / MiB} MiB.`
