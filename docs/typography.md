# Why Folio keeps control of typography

Folio 1.0 uses the reader’s font, text size, line spacing and theme. It keeps semantic emphasis, headings, preformatted lines, table relationships, language and text direction. Publisher CSS, inline styles and embedded fonts stay outside the rendered document.

The trade-off is visible in books where a class alone marks a byline, a speaker or a change of voice. A class styled in small caps will look like ordinary prose. An author can preserve emphasis in Folio with `em` or `strong` and preserve significant spacing with `pre`. Non-Latin text uses locally available fallback fonts when a bundled font lacks a glyph. Coverage depends on the device.

## What we compared

The [typography test](../tests/typography.spec.ts) makes two local EPUBs with a heading, indented verse and forty paragraphs. Both contain semantic emphasis and a byline in a span. One also requests a stylesheet, a remote font and white, 9-pixel text. A test-only comparison then applies four fixed properties directly to the rendered nodes. It centers the heading and gives bylines small caps, bold weight and 0.1 em letter spacing. This isolates the layout effect without interpreting an untrusted stylesheet.

These are Chrome results from the local HTML build at `90921f0` on Windows, with networking disabled. Both viewport sizes were emulated. The measurements describe this fixture and font environment.

| Viewport in CSS pixels | Body size | Plain EPUB | EPUB with publisher CSS ignored | Four fixed properties |
| --- | ---: | ---: | ---: | ---: |
| 390 × 844 | 19.11 px | 10 pages | 10 pages | 11 pages |
| 1280 × 844 | 21 px | 9 pages | 9 pages | 9 pages |

Italic and bold emphasis survived, as did whitespace in the verse. Removing the four properties restored the original page counts. The browser recorded zero HTTP or HTTPS requests. These checks cover computed styles and layout. They do not measure reading comfort or screen-reader pronunciation.

The sealed test build occupied 1,013,600 bytes. The plain and styled EPUB fixtures occupied 1,040 and 1,439 bytes respectively, including their different titles. The comparison runs in Playwright and contributes no CSS interpreter, publisher fonts or styling mode to the distributed reader. A production interpreter would need a separate size and resource assessment.

## Decision

The narrow experiment recovered one visual cue and shifted pagination at phone width. An opt-in per-book mode would still need to protect user-selected contrast, zoom, line spacing and text positions. Loading arbitrary CSS or fonts would add resource handling for selectors, imports, URLs and font data. The observed benefit does not justify that extra work and risk for this release.

Future changes should start with a reproducible loss of meaning. Prefer a specific semantic mapping where possible. Any proposal to read publisher styles should repeat this comparison with additional books, forced colors, larger text, keyboard navigation and offline request monitoring.

Run `npm test -- tests/typography.spec.ts` to repeat the checks. The `typography` JSON attachment records page counts, file sizes and observed requests for each viewport.
