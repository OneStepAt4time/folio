# Folio

**An offline EPUB reader in one HTML file.** Drop in a book, settle on a typeface, and pick up where you left off. Your books and bookmarks stay in your browser.

[Get started](#get-started) · [Reading controls](#reading-controls) · [How it works](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/folio-dark.png">
  <img src="docs/folio-light.png" alt="Folio open to the illustrated first chapter of Around the World in Eighty Days, with the contents beside the page." width="1280">
</picture>

## Get started

If you already have the built `index.html`, open it in Chrome or Edge. It includes the reader, fonts, illustrations and all 37 chapters of Jules Verne’s *Around the World in Eighty Days*. You can disconnect before you open it.

To build your own copy, install Node.js 24 and run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run build
```

Open **`dist/index.html`** in your browser. That single file is all you need to run Folio. The `index.html` at the repository root is the development entry point.

### Try it with the included novel

Search for **A young man of thirty advanced and bowed.** Open the result, add a bookmark, then use **Aa** to increase the font size. The page number may change. The passage stays in view.

To read your own book, choose **Open EPUB** or drag a file into the window. **Library** brings you back to books you’ve opened before.

## Reading controls

| To | Use |
| --- | --- |
| Turn a page | ← or →, Page Up or Page Down, the mouse wheel, or a horizontal swipe |
| Jump within a chapter | Home, End, or the slider below the page |
| Go to a chapter or a saved passage | **Contents** or **Bookmarks** in the sidebar |
| Find a phrase | **Search book** shows up to 100 matches in reading order |
| Adjust the page | **Aa** changes the typeface, size, line spacing and theme |
| Make more room for text | Hide the sidebar and enter full screen where available |

## What travels with the file?

The reader and the sample novel travel with it. Your personal library, reading positions and settings live in [browser storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage). Folio has no account system, telemetry or sync service.

If you host Folio on a private server, use **HTTPS**. The browser needs a [secure context](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/subtle) to identify imported books. Each device can open the same reader and keeps its own library.

**Keep your original EPUBs.** Clearing site data, switching browser profiles or moving the HTML file can leave you without access to saved books. Removing a book in Folio clears the browser copy and its reading history. Your original file stays on disk.

## Book compatibility

Folio reads **reflowable, DRM-free EPUB 2 and EPUB 3** books. It follows the book’s reading order and supports chapter links, notes and embedded raster images.

**Large books open progressively.** Folio reads chapters on demand, keeps the two most recent ones in a small cache and loads illustrations as they come into view. You can start reading while the browser saves the book. For large imports, wait until the book appears in **Library** before closing the tab.

There is no fixed limit on the size of the EPUB file. Saving a copy still requires enough browser storage, and individual chapters and images have safety limits.

Folio sets the page layout and typography. It skips publisher styles, embedded fonts, scripts, remote resources, audio and video. Fixed-layout comics and interactive textbooks may lose their layout or content. See the [import limits](docs/architecture.md#import-limits) for details.

## Development

Folio uses TypeScript, browser APIs and Vite. Run `npm run dev` for local development or `npm test` to build the reader and exercise the finished file in Chrome. The [contributing guide](CONTRIBUTING.md) covers setup, tests and screenshots.

## License and credits

The code is available under the [MIT License](LICENSE).

The sample uses George M. Towle’s English translation of [*Around the World in Eighty Days*](https://www.gutenberg.org/ebooks/103). See the [edition notes](public/verne-credit.txt) for the text source and editorial changes. The cover and London illustration were created with OpenAI ImageGen for this edition.

The reader embeds Source Serif 4, DM Sans and Lucide icons. The [build script](scripts/seal.mjs) includes the font and library licenses in every copy of the HTML file.
