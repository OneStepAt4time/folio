export function assertRuntime(version) {
  if (!(Number(version.split('.')[0]) >= 24)) {
    throw new Error('Building Folio requires Node.js 24 or newer. Found Node.js ' + version + '.')
  }
}
