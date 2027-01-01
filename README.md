# Folio

**Read EPUBs offline in one HTML file.** Open a book, set the type and save your place. No installation, account, tracking or connection required.

[**Download folio.html**](https://github.com/OneStepAt4time/folio/releases/latest/download/folio.html) · [Verify the download](#verify-the-download) · [Browser support](#browser-support) · [Release notes](https://github.com/OneStepAt4time/folio/releases/latest)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/folio-dark.png">
  <img src="docs/folio-light.png" alt="Folio open to the illustrated first chapter of Around the World in Eighty Days, with the contents beside the page." width="1280">
</picture>

## Start reading

1. Save [folio.html](https://github.com/OneStepAt4time/folio/releases/latest/download/folio.html) in a folder you plan to keep. Open it in your browser. You can disconnect before opening the file.
2. Try the included English edition of Jules Verne’s *Around the World in Eighty Days*. All 37 chapters, the cover, artwork and fonts are built in.
3. Choose **Open EPUB** or drop one DRM-free EPUB into the window. Start reading as soon as the first page appears. Keep the tab open until the book finishes saving.

To see how passage bookmarks work, search for **A young man of thirty advanced and bowed.** Select the result, bookmark it and increase the font size under **Aa**. The page number may change. The bookmark stays with the passage.

## Verify the download

Download [SHA256SUMS](https://github.com/OneStepAt4time/folio/releases/latest/download/SHA256SUMS) from the same release as `folio.html`. Run the command for your platform in the download folder.

| Platform | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash .\folio.html -Algorithm SHA256` |
| macOS | `shasum -a 256 -c SHA256SUMS` |
| Linux | `sha256sum -c SHA256SUMS` |

On Windows, compare the 64 hexadecimal characters with the entry for `folio.html` in the checksum file. Letter case does not matter. On macOS and Linux, look for `folio.html: OK`. If verification fails, discard the download and get both files from the same [release](https://github.com/OneStepAt4time/folio/releases).

**Aa → About Folio** shows the version, build identifier and licenses offline. Include the build identifier when reporting a problem.

## Reading controls

| To | Use |
| --- | --- |
| Turn pages | Previous and Next buttons, arrow keys, Page Up and Page Down, the mouse wheel or a horizontal swipe in Pages mode |
| Jump within a chapter or part | Home, End or the slider below the text |
| Switch reading modes | **Aa → Reading mode** offers Pages and Continuous |
| Change the appearance | **Aa** changes typeface, size, spacing and theme |
| Keep two passages on one page | Bookmark each exact position, then open **Bookmarks** to jump to or remove either one |
| Find a phrase | **Search book** returns up to 100 matches in reading order |
| Revisit a passage | Use Back and Forward or copy the browser address in the same library |

**Using a screen reader?** Choose **Continuous** and use the skip link to reach the chapter. Pages mode divides text visually. Long chapters can have several parts. Use Next at the end of a part to keep reading. The percentage for the whole book gives each chapter equal weight.

Reading links contain a local identifier and position. They cannot transfer a book to another device. A web link inside an EPUB opens an address preview for inspection or copying. Folio does not visit the address.

## Keep your library

**Keep the original EPUBs.** Books and reading data belong to the browser profile and location used to open Folio. Moving the HTML, using a private window, clearing site data or running short of space may leave your library unavailable. The Library panel reports storage estimates and persistence when the browser provides them.

- **Find a book** by title, creator, language, identifier or series. Choose **Book details** to inspect the full metadata. Sorting by series puts numbered volumes in numeric order.
- **Back up** with **Library → Storage and backup → Export backup**. The JSON file contains titles, preferences, bookmarks and positions. Store it privately alongside your original EPUBs.
- **Restore** with **Import backup**. Review the summary and choose **Merge backup**. Existing positions take priority and duplicate marks are skipped. Reopen the original EPUBs to reconnect their data.
- **Remove** a book to delete its saved browser copy and reading history. The original EPUB on disk stays intact.
- **Upgrade** by exporting a backup first. Keep the same file path or hosted origin. Folio migrates compatible older records and reports incompatible positions.

To serve the reader to other devices, use a [dedicated HTTPS origin](docs/hosting.md). Each device maintains its own library. Folio has no sync service.

## Browser support

| Environment | Coverage |
| --- | --- |
| Google Chrome and Microsoft Edge on Windows | Desktop browser checks against the sealed HTML |
| Playwright Chromium on Linux | Full CI suite, including visual comparisons, accessibility scans and offline use |
| Playwright Firefox and WebKit | Local file and intercepted HTTPS smoke tests for import, navigation, images, bookmarks and reload |
| Chromium and WebKit touch profiles | Emulated Pixel 7 and iPhone 13 layouts and touch input |

Use a current browser with JavaScript, Web Workers, Web Crypto and IndexedDB. The included novel uses the browser's built-in `DecompressionStream` support for gzip. Restricted storage can allow temporary reading without durable saves. WebKit tests and phone emulation do not establish compatibility with Safari or physical phones. See [Contributing](CONTRIBUTING.md) to repeat the checks.

## Book compatibility

Folio reads reflowable EPUB 2 and EPUB 3 books. It follows the reading order, preserves language and text direction, and supports local links, notes, raster illustrations and a limited set of static SVG shapes.

There is **no 64 MiB book limit**. Folio reads chapters on demand, loads visible illustrations and saves the file in chunks. Storage capacity, individual resource budgets and browser memory still matter. Very complex artwork or malformed resources may be skipped. See [import limits](docs/architecture.md#import-limits).

Publisher scripts, remote assets, stylesheets, embedded fonts, audio and video stay inactive. Fixed layouts and interactive books can lose content. Protected reading documents are unsupported. Read the [typography comparison](docs/typography.md) and [architecture guide](docs/architecture.md) for details.

## Build from source

Use Node.js 24 and npm in a checkout of the repository.

```sh
npm ci --ignore-scripts
npm run build
```

Open `dist/index.html`. The root `index.html` is the development entry point. Run `npm run dev` for local development or `npm test` to build and exercise the sealed file in Chrome. See the [changelog](CHANGELOG.md) for release history.

## License and credits

The code is available under the [MIT License](LICENSE).

The sample uses George M. Towle’s English translation of [*Around the World in Eighty Days*](https://www.gutenberg.org/ebooks/103). See the [edition notes](public/verne-credit.txt) for the text source and editorial changes. The cover and London illustration were created with OpenAI ImageGen for this edition.

The reader embeds Source Serif 4, DM Sans and Lucide icons. The [build script](scripts/seal.mjs) includes the font and library licenses in every copy of the HTML file.
