# How Folio works

Folio builds a portable HTML document. The browser opens publications, lays out chapters and stores the library. Reading works offline without an application server. The [bundled novel](../src/example.ts) creates fragments directly from local text and uses the same navigation, search and pagination as imported books.

## From file to page

1. **Open a seekable file.** [The library](../src/library.ts) requires a secure context with Web Crypto for imports. A dedicated [worker session](../src/epub-session.ts) reads ranges from a browser-backed file. If the cloned file raises `NotReadableError` in the worker, the owning page checks each requested range and transfers just those bytes over a message port.
2. **Read the index.** [The archive reader](../src/epub-archive.ts) uses zip.js to check the ZIP directory and retain entry handles. It normalizes paths to NFC, rejects duplicate file paths and skips unsafe entries with a warning. Saxes parses XML with local entity definitions. Internal DTD subsets are rejected. Folio rejects protected reading documents and leaves embedded fonts alone.
3. **Establish reading order.** [The worker](../src/epub-worker.ts) follows the package spine, including repeated linear items. It skips missing or unsupported items with a warning. EPUB 3 navigation and the EPUB 2 NCX fallback supply labels. Unavailable navigation leaves the spine usable. Folio inspects the opening content for empty front matter and an image-only cover. A successfully generated cover thumbnail can replace a redundant opening cover page.
4. **Read on demand.** A single XHTML file may contain several chapters. Folio reserves their slots from distinct navigation targets and resolves boundaries in document order when the file opens. It copies formatting ancestors across boundaries so each passage occurs once. The worker keeps the last split document for subsequent requests. [Contents](../src/sidebar.ts) shows up to 128 chapters at a time and refreshes placeholder titles as they become known.
5. **Build a fresh fragment.** [The renderer](../src/epub.ts) validates worker replies and constructs allowed elements and text nodes. It retains headings, emphasis, language, direction, table relationships and other supported semantics. Publisher scripts, forms, stylesheets and remote images stay inactive. See [the typography decision](typography.md) for the trade-offs. The renderer caches up to two source fragments in least-recently-used order.
6. **Display the current passage.** [The reader](../src/main.ts) mounts a copy of the current view and keeps the chapter source for bookmarks. Folio reads the opening or saved chapter before replacing the current book. Within a book, a failed chapter read leaves the existing page in place so the reader can choose another chapter.

[Large chapter views](../src/chapter-view.ts) keep the complete source available to search while bounding the work of CSS column layout. During a cancellable tree walk the reader prefers block boundaries after 1,200 nodes or 24,000 UTF-16 units. It can split a long text node without cutting a surrogate pair. Each part remembers its original offset. Moving between parts, following anchors, searching and restoring use chapter coordinates throughout. A part number appears next to the chapter count. Continuous scrolling and browser Find operate within the mounted part. Use Folio search to find text across the book.

The worker counts empty formatting groups from the leaves up before building the chapter DOM. A run of plain spacers can include nested wrappers. If it exceeds 64 siblings or 128 elements in total, the worker keeps up to the first four groups that fit within 128 elements. Text, images, anchors, labels and structural content such as table cells interrupt a run. The XML limits apply before this step.

The reader still stops when a part already has 1,800 nodes without any text or image units and another node follows. This protects the browser from pathological markup such as thousands of distinct anchors at the same text offset.

For a chapter index longer than 65,536 UTF-16 units, a temporary local worker finds matching offsets. Closing the search or replacing the query terminates it immediately. Each scan has a 30-second timeout and returns at most the remaining number of results within the 100-result limit.

A session dispatches one request at a time. Cancelled requests waiting in the queue skip their reads. For an operation already in flight, the session drains the reply before dispatching the next request. Switching books closes the old worker. A worker crash or request timeout ends the session and requires reopening the book.

### References and illustrations

An internal link resolves to a chapter and optional anchor, including anchors in another section of a shared XHTML file. A file listed only as `linear="no"` stays outside ordinary chapter navigation and search. [The reference dialog](../src/epub-references.ts) can open it as a note without leaving the current chapter. Chapter and note IDs use separate prefixes. A supported HTTP or HTTPS address opens a copyable preview. Folio never visits that address.

[The image observer](../src/images.ts) requests illustrations as they enter the viewport. It revokes object URLs when they leave and retains their dimensions to stabilize layout. A missing or unreadable image can fall back to its alternative text. Each viewer, including the note dialog, has its own image budget.

The worker checks raster dimensions and media type. Where canvas and bitmap support allow, it scales illustrations to a longest side of 1,920 pixels and covers to 320. Images flagged as potentially animated require conversion to a static bitmap. [The SVG renderer](../src/epub-vector.ts) draws supported shapes, paths and short text on a worker canvas. Inline SVG wrappers containing images can use local raster artwork. Publisher SVG markup never enters the live document. Complex drawings may be partial or unavailable.

## Why a bookmark survives a font change

A reading position consists of a zero-based chapter index and an offset. Text contributes UTF-16 code units and each image contributes one unit. This lets a bookmark identify an illustration or distinguish two passages on the same page. A stored excerpt lets the sidebar list bookmarks without opening those chapters.

[Pagination](../src/pagination.ts) maps offsets in the mounted view to DOM ranges. **Pages** measures the fractional column width and gap, including right-to-left layouts. **Continuous** measures vertical scroll distance. Both use binary search for the first offset at a new position. Resizing, loading fonts or changing layout maps the saved offset back to the new view. Book progress weights chapters equally so unopened chapters can stay compressed.

[Reading links](../src/history.ts) use `#folio=1/<local-id>/<chapter>/<offset>`. The destination browser needs the corresponding library entry or the bundled sample. Explicit jumps create history entries. Scrolling and slider changes update the current entry after a short delay. A reload resumes stored state when the fragment matches the reader's history state.

[Search](../src/search.ts) scans chapters in reading order and stops at 100 matches. The query is literal and case-insensitive, with flexible whitespace. [The text index](../src/text-index.ts) inserts spaces where needed at block boundaries and line breaks. It records those extra spaces separately so matches map back to the original offsets. A weak map ties each index to its source fragment. Search counts unreadable chapters and cancels when the query changes, the dialog closes or the book changes.

## Storage and recovery

Folio opens an [IndexedDB database](../src/database.ts) named `folio`. Its normal schema version is 2. Version 3 repairs missing stores in an incomplete version 2 database. The reading record has its own schema and renderer versions.

| Location | Purpose |
| --- | --- |
| IndexedDB `books`, `covers` | Catalog metadata and separate thumbnail blobs. The [shelf](../src/shelf.ts) filters and sorts metadata, displays 24 entries per page and loads visible thumbnails on demand. |
| IndexedDB `files` | Original EPUB bytes in 4 MiB chunks, pending save markers and published file manifests. Older single-blob entries remain readable. |
| IndexedDB `settings` | Current book ID and deletion generations used to reject stale writes. |
| IndexedDB `reading`, `recovery` | Current positions, bookmarks and recent write receipts. Recovery retains incompatible or oversized records for export. |
| localStorage `folio.v1.appearance` | Validated reading preferences. Older `folio.v1.current` and per-book records are migration inputs. |
| sessionStorage `folio.v2.pending.<id>` | Unacknowledged edits in this tab, when available, for recovery after a reload. |

### How Folio recognizes a book

[The catalog](../src/catalog.ts) uses a SHA-256 digest of the ZIP directory to find candidate files. A title and author match can identify older entries with whole-file IDs. To recognize an exact duplicate, Folio compares the two files in 1 MiB blocks. If a different file already owns the proposed ID, Folio generates a fresh ID. The sample has a dedicated key that must change if its edition changes.

The shelf previews long labels and offers full details. A publication retains up to 16 creators. Series sort uses numeric order, including zero and fractional volumes, followed by unnumbered titles in that series. Books without a series follow the named series. Older records with a single author field remain readable and can acquire creator details on reopening.

Recompressing a book can change the directory digest. For eligible books with a package identifier, the worker derives another digest from that identifier and the ordered spine paths, uncompressed sizes and CRCs. [Edition matching](../src/edition.ts) requires one saved candidate with matching metadata and no conflicting progress for the incoming ID. If the reader chooses the saved copy, Folio compares chapter paths and rendered fragments in sequence before reopening it. This extra pass can read every chapter of both books. A failed comparison keeps the copies separate.

### How writes survive interruptions

A new book becomes readable while the catalog saves one chunk per transaction. A final transaction publishes the manifest, catalog entry, optional cover and current book ID together. Reopening checks chunk order and sizes before assembling a seekable file. Failed saves attempt to remove their batch. A later import can reclaim unpublished batches idle for over 24 hours.

[Reading state](../src/storage.ts) migrates on access. The current record uses schema 2 and renderer 2. The worker flags changes such as non-linear spine items, repeated files and section splits that can invalidate older chapter numbers. Incompatible records go to recovery. Folio validates chapter numbers and checks offsets against chapter content as it opens. Each book supports up to 1,000 distinct bookmarks.

Each write applies pending position and bookmark edits to the latest committed record. The last 32 batch receipts help prevent duplicate replay after a reload. A deletion generation prevents an older tab from writing back a removed book. Where available, `BroadcastChannel` signals bookmark changes and removals to other tabs.

A failed save can leave the book readable only in the current session. [Storage reporting](../src/usage.ts) shows the browser's site usage estimate and requests persistence after a successful new save when supported. Browser storage can still be lost. Keep the original EPUBs separately.

### What a backup restores

[Backup](../src/backup.ts) exports a plain JSON file containing metadata, reading data, recovery text and preferences. Keep it private. EPUB bytes and covers stay out of the file. The format accepts up to 8 MiB, 10,000 titles and 30,000 bookmarks overall. If database access fails, the export warns about its limited coverage.

After validation and confirmation, one database transaction adds missing records and merges bookmarks by chapter and offset. Existing positions take precedence. Preferences apply separately only if local settings are missing or invalid. Restored titles without files appear as detached entries. Reopening the original EPUB reconnects an entry with a matching directory fingerprint, title and author. There are no stored bytes to compare in this case.

## Import limits

EPUB files are untrusted input. A worker isolates expensive parsing from the interface but shares the browser's security context. [Shared limits](../src/epub-limits.ts) and [archive checks](../src/epub-archive.ts) apply to individual operations. The reader has no single cutoff for total EPUB bytes or total expanded size. Browser memory, storage space and processing time still constrain a book.

| Resource | Limit |
| --- | --- |
| ZIP central directory and each archive range read | 4 MiB each |
| Archive paths and references | 2,048 UTF-16 units per path and 4,096 per link |
| ZIP entries, manifest items, spine references, navigation links and rendered chapters | 8,192 per category |
| Entry extraction | Expansion up to 2,048× for XML, including SVG, or 200× for other reads. Compressed bytes may exceed the output budget by at most 1 MiB. |
| XML documents | 4 MiB each, reduced to 512 KiB for standalone SVG |
| XML work per document | One unit per element, attribute, text or CDATA event. Chapter 100,000, package 80,000, navigation 50,000, control file 20,000, standalone SVG 4,096. |
| XML structure | 96 levels, 64 attributes per element and 32,768 attributes per document. Names can use 256 UTF-16 units and attribute values 65,536. |
| Catalog labels | Up to 512 UTF-16 units per label and 16 creators per publication |
| Raster image | 16 MiB, 24 million pixels and 16,384 pixels per side |
| SVG drawing | 256 elements and 32,768 UTF-16 units across attribute values per drawing. Output up to 1,024 pixels per side. Up to 512 inline SVGs collected per XHTML body. |
| Chapter or note fragment | 200,000 visited nodes, including up to 2,048 image nodes. Rendering checks a 30-second deadline when it yields. |
| Visible illustrations per observer | 16 active slots, 24 MiB of retained blobs and 24 million retained pixels |
| Worker operation | 30 seconds per dispatched request |

The [progressive loading tests](../tests/progressive.spec.ts) exercise large files. Separate tests cover [XML budgets](../tests/import-limits.spec.ts), [image handling](../tests/resources.spec.ts) and [static SVG](../tests/static-svg.spec.ts).

## Packaging

[Vite](../vite.config.ts) bundles the scripts, worker, styles, fonts, artwork and sample novel. [The final build step](../scripts/seal.mjs) adds license notices and build metadata. [Distribution checks](../scripts/distribution.mjs) parse the finished HTML and verify its embedded Content Security Policy against the inline script hashes. Editing those scripts directly invalidates the hashes.

The development server has a different loading path. [Offline tests](../tests/offline.spec.ts) open the production file directly, exercise an import with networking disabled and verify that the build contains just one HTML file.
