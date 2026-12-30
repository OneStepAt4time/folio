# How Folio works

Folio builds a portable HTML document. The browser does the work of opening a publication, laying out its chapters and remembering the reader’s place. There is no application server.

## From file to page

1. **Open a seekable file.** [The library](../src/library.ts) passes a browser-backed file to a dedicated [worker session](../src/epub-session.ts). It reads the file by range. The working buffers have fixed upper bounds. Switching books closes the old worker and releases its file handles.
2. **Read the index.** [The archive reader](../src/epub-archive.ts) uses zip.js to inspect the ZIP directory, check paths and retain handles to entries. Saxes parses XML without fetching external definitions. [The worker](../src/epub-worker.ts) reads the package spine, navigation labels, opening document and optional cover. It recognizes image-only covers and uses numbered labels for chapters without navigation titles until it can read their headings.
3. **Request one chapter.** The worker reads the corresponding XHTML file. If several chapters share a file, it splits the document at navigation anchors and keeps the parts until a different file is requested. This makes links to notes inside a shared document work without indexing every anchor in the book.
4. **Build a fresh fragment.** [The renderer](../src/epub.ts) checks the worker’s reply and constructs elements from a short list of formatting tags. It appends text as text. It never mounts a publisher’s XHTML document. It retains up to two recently requested source fragments in a least-recently-used cache.
5. **Show one chapter.** [The reader](../src/main.ts) keeps the current source for bookmarks and mounts a clone. It swaps chapters only after a successful read. [The image observer](../src/images.ts) requests illustrations when they intersect the viewport. It revokes object URLs when they leave and retains their dimensions for pagination. When supported, the worker scales large images to 1,920 pixels on the longest side and covers to 320 pixels.

The [sample novel](../src/example.ts) creates a fragment for each requested chapter directly from bundled text. It uses the same navigation, search and pagination as imported books.

### Cancellation and failures

The worker processes one request at a time. Superseded operations leave the queue before dispatch. If work has already started, the session discards the obsolete response before dispatching the next request. A stalled request terminates the worker after 30 seconds. Open the book again to start a new session.

The current page stays visible if a later document is malformed. Choose another chapter from **Contents** to continue. A corrupt illustration does not prevent reading the text.

## Why a bookmark survives a font change

Page numbers depend on the viewport, fonts and line spacing. Folio saves a zero-based chapter index and an offset within the chapter. Text uses UTF-16 code units, the units used by DOM ranges. An image occupies one unit so a page containing only an illustration can have a bookmark.

[Pagination](../src/pagination.ts) lays out CSS columns and uses the measured column width and gap to locate a range. It keeps fractional pixels so page alignment holds through long chapters. On a page turn it finds the first offset on the new page by binary search. On resize or font load it performs the reverse lookup using the saved offset.

[Search](../src/search.ts) reads one chapter at a time. It uses literal, case-insensitive matches and stops after 100 results. Closing the dialog, changing the query or switching books cancels the scan. The result list holds excerpts and offsets. A weak map lets chapter text go when the fragment leaves the cache and the reader. [Bookmarks](../src/sidebar.ts) store a short excerpt so opening the list never requires parsing the bookmarked chapters.

## Storage and recovery

| Data | Location | Behavior |
| --- | --- | --- |
| Book metadata and cover | IndexedDB, `folio` → `books` | Opening the library reads the catalog without fetching every EPUB. |
| Original file bytes | IndexedDB, `folio` → `files` | A manifest points to independent 4 MiB chunks. Earlier library entries can still contain a single file. |
| Current book and appearance | localStorage, `folio.v1.current` and `folio.v1.appearance` | Invalid settings fall back to the reader defaults. |
| Position and bookmarks | localStorage, `folio.v1.<book-id>` | Each bookmark is validated separately so one damaged record does not discard the rest. |

[Storage](../src/storage.ts) gives the bundled edition its own key. When replacing the text with a different edition, change that key to avoid applying offsets to unrelated passages.

For a first import Folio hashes the ZIP directory with SHA-256 to find potential duplicates. When a candidate exists, it compares the files in 1 MiB blocks before reusing a saved key. This also handles renamed books. Older entries used a hash of the whole publication. Their title and author identify possible matches for the same byte comparison, so old bookmarks and reading positions keep their existing keys.

The first readable chapter appears while IndexedDB saves the file. Each 4 MiB chunk is committed before the next one is read. A new copy becomes visible in a single transaction that publishes its manifest and catalog entry. Reopening it combines the stored blob handles into a seekable file. This preserves the browser copy even if you move or remove the original.

The browser needs space for the entire original EPUB. If IndexedDB rejects a write, Folio can still display the imported book for this session. A notice explains how to keep it. A failed parse leaves the current book open. Storage availability depends on the browser and the location from which Folio runs. Use a consistent URL for a hosted copy and keep backups of the original books.

## Import limits

EPUB files are untrusted input. Each import runs in a disposable Web Worker. The worker keeps decompression and XML parsing away from the interface and lets Folio cancel the job. A worker shares the browser’s security context, so the parser and renderer must still validate their inputs.

| Resource | Limit |
| --- | --- |
| ZIP directory and other individual ZIP metadata reads | 4 MiB |
| ZIP entries and rendered chapters | 8,192 each |
| Extracted entry | At most 200× expansion. Compressed bytes cannot exceed the entry’s output budget by more than 1 MiB. |
| XML documents, including XHTML | 4 MiB each |
| Parsed XML | 100,000 text and element nodes per document, 96 levels deep, 64 attributes per element |
| Embedded raster image | 16 MiB, 24 million pixels, at most 16,384 pixels per side |
| Worker operation | 30 seconds per request |

There is no aggregate file-size or unpacked-size cutoff. Check the [progressive loading tests](../tests/progressive.spec.ts) for the large-file fixture and the [rendering tests](../tests/epub.spec.ts) for image eviction.

See [shared limits](../src/epub-limits.ts) and the [archive reader](../src/epub-archive.ts) before changing these values. They constrain individual inputs and operations. Total memory use also depends on the browser, decoded images and the size of the document tree.

Folio ignores publisher scripts, forms, stylesheets and remote images. It rejects encrypted reading documents. The browser still decodes supported local images. A malformed or highly illustrated book can fail to open even when its compressed file is small.

## Packaging

[Vite](../vite.config.ts) bundles the scripts, worker, styles, fonts, artwork and sample novel. [The final build step](../scripts/seal.mjs) adds the license notices and a Content Security Policy with hashes of the inline scripts. Rebuild from source after changing the code. Editing the finished scripts directly invalidates those hashes.

The development server has a different loading path. The [offline tests](../tests/offline.spec.ts) open the production file directly, exercise an import with networking disabled and verify that the build contains just one HTML file.
