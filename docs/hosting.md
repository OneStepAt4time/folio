# Host Folio on a dedicated HTTPS origin

Serve the single HTML file from a trusted release or your own `dist/index.html` build unchanged. For a fully offline launch, open a trusted local copy directly. HTTP headers apply only to the hosted copy.

## Choose a private storage boundary

Reserve an origin such as `https://reader.example.org` exclusively for Folio. An origin consists of the scheme, hostname and port. Paths on that origin share [IndexedDB and localStorage](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy#cross-origin_data_storage_access). A script at `/blog/` could read or change books, progress and settings saved at `/reader/`.

Use a clean host you control. Check for existing service workers and keep other apps, user uploads, analytics and injected scripts off the origin. Anyone who can replace the reader can also run code with access to its storage. Folio cannot reliably detect everything else served by a host. Check the hosting configuration before publishing.

Keep the origin stable across upgrades. Changing the hostname or port gives the reader a separate library. Keep the original EPUBs and back up reading data before moving.

## Set the response headers

Use a valid TLS certificate with its full chain and automatic renewal. Redirect HTTP permanently to HTTPS. Send [Strict-Transport-Security](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security) only over HTTPS. Test a short lifetime such as `max-age=300` first. Use the one-year setting below once certificate renewal and continuous HTTPS are in place.

Configure these response headers once on every URL serving the HTML file. Keep the security headers on HTTPS redirects and errors too, with the appropriate content type for each response.

```http
Content-Type: text/html; charset=utf-8
Content-Security-Policy: frame-ancestors 'none'; base-uri 'none'; object-src 'none'; connect-src 'none'; form-action 'none'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Strict-Transport-Security: max-age=31536000
Cache-Control: no-cache, no-transform
```

Open Folio as a top-level page. [`frame-ancestors 'none'`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) blocks embedding even by the same origin. [`X-Frame-Options: DENY`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options) covers older browsers. Both require response headers. If the host cannot set them, choose another host or distribute the file for local use.

Preserve the embedded CSP and the exact script bytes. Browsers enforce [multiple policies together](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy#multiple_content_security_policies). Adding a blanket `default-src 'none'` header can block the hashed scripts, embedded fonts, images and blob worker. Disable HTML rewriting and avoid CSP reporting endpoints.

## Check the result

1. Inspect the final HTTPS response in the browser's Network panel. Compare its headers with the block above and check the console for policy errors. While online, try embedding the URL in an iframe and confirm that the browser refuses it.
2. Open the sample directly, switch the browser offline and import a local EPUB. Verify that navigation and images work without further network requests.
3. Reconnect and reload the page. Check that the library reopens on the same origin. Loading or refreshing the hosted HTML can contact the host and appear in server logs. Reading requires no account, tracking or book upload.

The [hosting tests](../tests/hosting.spec.ts) apply this header block to the built file with intercepted HTTPS responses. They check browser behavior locally. Verify certificates, redirects and the live response separately.
