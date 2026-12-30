# How Folio works

Folio builds a portable HTML document. The browser does the work of opening a publication, laying out its chapters and remembering the reader’s place. There is no application server.

## From file to page

1. **Take a snapshot.** [The library](../src/library.ts) checks the selected file size, reads it once, and sends the same bytes to the EPUB parser and to Web Crypto for a SHA-256 identifier. Changing the filename preserves the book’s identity. A new selection cancels the previous import.
2. **Read the archive.** [The archive reader](../src/epub-archive.ts) uses zip.js to inspect the directory and to decompress entries on demand. It checks paths and sizes before extraction, then counts the bytes actually returned. Saxes parses XML without fetching external definitions.
3. **Establish reading order.** [The worker](../src/epub-worker.ts) follows the package spine. It takes chapter labels from the EPUB 3 navigation document or EPUB 2 NCX and falls back to headings, document titles and chapter numbers. A table of contents can split one XHTML file at top-level anchors.
4. **Build a fresh document.** [The renderer](../src/epub.ts) validates the worker’s reply, indexes internal destinations and creates elements from a short list of formatting tags. It appends text as text. It never mounts a publisher’s XHTML document. It resolves links to chapter indexes and matches local images to validated blobs.
5. **Show one chapter.** [The reader](../src/main.ts) clones the chapter fragment before mounting it. This keeps the original available for navigation and search. Switching books revokes the previous book’s image URLs.

The [sample novel](../src/example.ts) starts at step 5. It supplies the same chapter structure as an imported book, so the two paths share navigation, search and pagination.

## Why a bookmark survives a font change

Page numbers depend on the viewport, fonts and line spacing. Folio saves a zero-based chapter index and an offset within the chapter. Text uses UTF-16 code units, the units used by DOM ranges. An image occupies one unit so a page containing only an illustration can have a bookmark.

[Pagination](../src/pagination.ts) lays out CSS columns and uses the measured column width and gap to locate a range. It keeps fractional pixels so page alignment holds through long chapters. On a page turn it finds the first offset on the new page by binary search. On resize or font load it performs the reverse lookup using the saved offset.

[Search](../src/search.ts) and [bookmark previews](../src/sidebar.ts) use the same offsets. Search builds a plain-text view of each chapter as needed and caches it by fragment in a weak map. Queries are literal and case-insensitive. Results stop at 100.

## Storage and recovery

| Data | Location | Behavior |
| --- | --- | --- |
| Book metadata and cover | IndexedDB, `folio` → `books` | Opening the library reads the catalog without fetching every EPUB. |
| Original file bytes | IndexedDB, `folio` → `files` | The catalog and file update in one transaction. Reopening a book parses it again. |
| Current book and appearance | localStorage, `folio.v1.current` and `folio.v1.appearance` | Invalid settings fall back to the reader defaults. |
| Position and bookmarks | localStorage, `folio.v1.<book-id>` | Each bookmark is validated separately so one damaged record does not discard the rest. |

[Storage](../src/storage.ts) gives the bundled edition its own key. When replacing the text with a different edition, change that key to avoid applying offsets to unrelated passages.

If IndexedDB rejects a write, Folio can still display the imported book for this session. A notice explains how to keep it. A failed parse leaves the current book open. Storage availability depends on the browser and the location from which Folio runs. Use a consistent URL for a hosted copy and keep backups of the original books.

## Import limits

EPUB files are untrusted input. Each import runs in a disposable Web Worker. The worker keeps decompression and XML parsing away from the interface and lets Folio cancel the job. A worker shares the browser’s security context, so the parser and renderer must still validate their inputs.

| Resource | Limit |
| --- | --- |
| EPUB file | 64 MiB |
| ZIP entries and rendered chapters | 8,192 each |
| Declared unpacked size | 192 MiB total, with at most 200× expansion per entry |
| XML documents, including XHTML | 4 MiB each, 24 MiB combined |
| Parsed XML | 300,000 text and element nodes combined, 96 levels deep, 64 attributes per element |
| Embedded raster image | 16 MiB, 24 million pixels, at most 16,384 pixels per side |
| Worker import | 30 seconds |

See [shared limits](../src/epub-limits.ts) and the [archive reader](../src/epub-archive.ts) before changing these values. They constrain individual inputs and operations. Total memory use also depends on the browser, decoded images and the size of the document tree.

Folio ignores publisher scripts, forms, stylesheets and remote images. It rejects encrypted reading documents. The browser still decodes supported local images. A malformed or highly illustrated book can fail to open even when its compressed file is small.

## Packaging

[Vite](../vite.config.ts) bundles the scripts, worker, styles, fonts, artwork and sample novel. [The final build step](../scripts/seal.mjs) adds the license notices and a Content Security Policy with hashes of the inline scripts. Rebuild from source after changing the code. Editing the finished scripts directly invalidates those hashes.

The development server has a different loading path. The [offline tests](../tests/offline.spec.ts) open the production file directly, exercise an import with networking disabled and verify that the build contains just one HTML file.
