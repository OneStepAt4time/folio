# Changelog

## [1.0.1](https://github.com/OneStepAt4time/folio/releases/tag/v1.0.1)

### Fixed

- Read chapters that start with thousands of nested empty formatting elements. Folio compacts redundant spacing while keeping text, bookmarks, links and search positions intact. Limits on XML depth and complex content still apply.
- Opening an invalid file just as the previous book finishes saving now leaves the saved book and its position available.
- Cancelling a restored book's import at the end of a save keeps its backup entry and bookmarks available for the next attempt.

### Improved

- The offline HTML is smaller. Folio unpacks the included novel one chapter at a time and keeps all 37 chapters, illustrations and fonts available offline.
- New checks cover horizontal wheel input, keyboard navigation and scrollbar movement, including reopening at the visible passage.
- The build reports the final HTML size, remaining budget and SHA-256 digest. The required CI check now blocks high and critical production dependency advisories.

### Updating

Export a reading backup from **Library → Storage and backup** and keep your original EPUBs. Replace the old HTML at the same path or HTTPS address, then open it in the same browser profile. This update keeps the existing library format.

## [1.0.0](https://github.com/OneStepAt4time/folio/releases/tag/v1.0.0)

### Added

- Read reflowable EPUB 2 and EPUB 3 books offline from a single HTML file.
- Explore all 37 chapters of *Around the World in Eighty Days* without importing a book.
- Save books, bookmarks and reading positions in the browser. Reopen the same EPUB under a different filename and continue reading.
- Search across chapters, follow internal links and open saved passages from the sidebar.
- Choose a typeface, font size, line spacing and color theme. Turn pages with a keyboard, mouse or touch.
- Choose continuous scrolling for screen readers or visual pagination with keyboard and touch controls.
- Follow local notes, inspect external destinations offline and read supported static SVG illustrations.
- Browse a searchable library, review storage status and export reading data as a JSON backup.
- Identify the build and read its licenses from **Aa → About Folio**.

### Improved

- Open books larger than 64 MiB. Folio loads chapters and visible illustrations on demand while your browser saves a local copy.
- Search long books one chapter at a time. Closing the search stops the scan, and unavailable chapters are reported in the results.
- Keep reading the current chapter if a later one cannot be opened.

### Upgrading from a development build

- Keep your EPUB files and use the same path or HTTPS origin. Earlier libraries migrate on opening. Incompatible positions are reported.
- If the reader offers to reuse an edition, it compares the reading content before returning to the saved copy. You can keep both files instead.
- Bookmarks identify passages. Removing one leaves other passages on the same page intact.

See [browser coverage](README.md#browser-support) and [import limits](docs/architecture.md#import-limits) before moving a library.
