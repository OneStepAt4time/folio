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
npm audit --omit=dev --audit-level=high
npm run check:package
npm test
```

The test command runs the TypeScript checks, builds the single HTML file and launches Playwright against that file. To use an installed copy of Microsoft Edge, set the environment variable `PLAYWRIGHT_CHANNEL` to `msedge` before running the tests.

Node tests check the runtime requirement, sealed HTML policy and packaging failures. Parser tests exercise archive limits and response handling directly. Browser checks cover first read, offline import, chapter navigation, appearance, keyboard and touch interaction, library recovery, backup and search. Run the tests on synthetic data and inspect the actual release file before publishing.

The suite uses a real browser because text layout, worker startup, storage and offline loading all depend on the browser environment. The tests generate small EPUBs in memory. Each test gets a fresh browser context so bookmarks and preferences cannot leak between cases.

| Command | Purpose |
| --- | --- |
| `npm run build` | Generate `dist/index.html` without starting a browser. |
| `npm run preview` | Serve the last build on the loopback interface. |
| `npm run screenshots` | Rebuild and capture the light and dark README images in a clean browser profile. |

## Dependency maintenance

The required **Offline reader** check reports production advisories on every pull request to main and on every push to main. High and critical findings fail the check. If the registry is unavailable, retry the failed run and verify the audit result before merging. Run `npm audit` separately to include development tools.

Review `npm outdated` monthly and before a release. Land one tooling major per pull request. Use a clean `npm ci --ignore-scripts`, run the checks above and the full browser matrix below, and compare the size and SHA-256 of two clean builds of the same revision. Keep both the lockfile and the manifest in the review. Do not override peer conflicts.

- Keep `@types/node` aligned with the minimum Node.js version. Test Node.js 26 alongside 24 before raising that minimum and updating the types.
- Move to TypeScript 7 once the installed TypeScript ESLint packages accept it as a peer. Preserve type-aware lint checks during the migration.
- Vite builds the reader without a direct Rollup dependency. Recheck the single-file plugin's optional peer range if a future change requires Rollup.

## Browser checks

The **Offline reader** workflow runs on every pull request to main and again after integration. To repeat the matrix in a POSIX shell, run the following from the repository root after installing the dependencies.

```sh
npx --no-install playwright install --with-deps chromium firefox webkit
npm run build
FOLIO_MATRIX=1 npx --no-install playwright test --workers=2
```

On Windows use `$env:FOLIO_MATRIX = '1'` in PowerShell before starting Playwright. Chromium runs the whole suite. Firefox, WebKit and two emulated touch profiles exercise a smaller journey from a local file and an intercepted HTTPS origin. Reading takes place offline. WebKit uses a disposable disk profile so it can store browser-managed book files. Emulation does not establish support on physical phones.

The bundle test measures the HTML after sealing. Its 1,100,000-byte budget leaves about 10% above the original progressive reader for accessibility and library features. Review changes to the budget separately from code growth. The UI tests also run axe and compare theme screenshots on Linux with Playwright's pinned Chromium. Inspect differences before intentionally updating a baseline with `--update-snapshots`. Use the failure artifact and `npx playwright show-trace path/to/trace.zip` to investigate. Never attach a trace of a personal book.

After building, run `node scripts/social.mjs` to capture a 1280 × 640 social preview using the bundled book. Run `node scripts/screenshots.mjs` for the two README images. Review the results at both desktop and thumbnail sizes.

Read [How Folio works](docs/architecture.md) if you are changing the parser, navigation, storage or packaging.

## Report a problem

Include the version and build from **Aa → About Folio**, the browser and operating system, how you opened Folio, the smallest steps that reproduce the problem, and what you expected to see. For layout issues, include the viewport width, font and text size.

Keep personal books, reading history and browser traces private. For EPUB issues, start with the [synthetic test book](tests/fixtures.ts) and adapt only the markup needed to reproduce the issue.

## Submit a change

- Keep the change focused and explain the reader-visible behavior.
- Add a regression test for bug fixes. Use role and label locators where possible.
- For layout changes, check a narrow viewport and both light and dark themes. Refresh the README screenshots when the opening page changes.
- For import changes, verify that a failed import leaves the current book readable and that local reading still works offline.
- Include the checks you ran and any browser-specific limitations in the pull request.
