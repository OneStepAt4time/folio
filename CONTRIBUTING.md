# Contributing to Folio

A good change should be easy to try with the bundled novel or a small, shareable EPUB. Keep the reader usable from a single local HTML file.

## Set up a checkout

Use Node.js 24 with npm and an installed copy of Google Chrome. The browser tests use the Chrome channel by default.

```sh
npm ci --ignore-scripts
npm run dev
```

Open the loopback URL printed by Vite. Choose **Open EPUB** to test a local book. Data saved on the development server stays separate from data saved by the built file.

## Check your change

```sh
npm run lint
npm test
```

The test command runs the TypeScript checks, builds the single HTML file and launches Playwright against that file. To use an installed copy of Microsoft Edge, set the environment variable `PLAYWRIGHT_CHANNEL` to `msedge` before running the tests.

The suite uses a real browser because text layout, worker startup, storage and offline loading all depend on the browser environment. The tests generate small EPUBs in memory. Each test gets a fresh browser context so bookmarks and preferences cannot leak between cases.

| Command | Purpose |
| --- | --- |
| `npm run build` | Generate `dist/index.html` without starting a browser. |
| `npm run preview` | Serve the last build on the loopback interface. |
| `npm run screenshots` | Rebuild and capture the light and dark README images in a clean browser profile. |

Read [How Folio works](docs/architecture.md) if you are changing the parser, navigation, storage or packaging.

## Report a problem

Include the browser and operating system, how you opened Folio, the smallest steps that reproduce the problem, and what you expected to see. For layout issues, include the viewport width, font and text size.

Keep personal books, reading history and browser traces private. For EPUB issues, start with the [synthetic test book](tests/fixtures.ts) and adapt only the markup needed to reproduce the issue.

## Submit a change

- Keep the change focused and explain the reader-visible behavior.
- Add a regression test for bug fixes. Use role and label locators where possible.
- For layout changes, check a narrow viewport and both light and dark themes. Refresh the README screenshots when the opening page changes.
- For import changes, verify that a failed import leaves the current book readable and that local reading still works offline.
- Include the checks you ran and any browser-specific limitations in the pull request.
