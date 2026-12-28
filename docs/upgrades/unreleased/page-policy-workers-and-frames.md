---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Four porting steps 1.15.1 left out: the page policy it added in `apps/web/src/ui/public/_headers` stops a library that starts its worker from a `blob:` URL, a frame of the app's own static pages, a picture shown from an object URL, and the scripts a tag manager loads.

- Nothing changes in this release. Since 1.15.1 such a map, viewer or picture stays empty, and such a frame or script is refused, with an error only in the browser's console. No test fails, and `pnpm dev` does not send these headers

## How to apply

- Load each page that uses a map, PDF, editor or media library of this kind under the real headers, as in Verify. `script-src 'self'` refuses a worker started from a `blob:` URL. Give the library a worker file of the app's own instead, imported with Vite's `?url`. Mapbox GL has a build for this: import `mapbox-gl/dist/mapbox-gl-csp.js`, and set its `workerUrl` to the import of `mapbox-gl/dist/mapbox-gl-csp-worker.js?url&no-inline`. MapLibre takes the address through `setWorkerUrl` (which file depends on its version), PDF.js through `GlobalWorkerOptions.workerSrc`. Do not add `blob:` to the policy. A library that already loads its worker this way needs nothing. <!-- applies: grep apps/web/src/** (?:from|import|require)\s*\(?\s*['"](?:mapbox-gl|maplibre-gl|react-map-gl|@vis\.gl/react-(?:mapbox|maplibre)|pdfjs-dist|react-pdf|monaco-editor|@monaco-editor/react|tesseract\.js|@ffmpeg/ffmpeg|browser-image-compression|heic2any|heic-to|cesium)(?:/[^'"]*)?['"]|new Worker\(\s*URL\.createObjectURL -->
- Where the app frames a static page of its own (an exported tour or course under `apps/web/src/ui/public/`), `frame-ancestors 'none'` and `X-Frame-Options: DENY` refuse that too. Add a rule for that path alone in `_headers`, after `/*`. The `!` lines matter: without them both values are sent and the stricter one wins. Copy the rest of the policy from `/*`, and loosen only what those pages need, such as `'unsafe-inline'` scripts in an export:

      /tour/*
        ! Content-Security-Policy
        ! X-Frame-Options
        Content-Security-Policy: <the policy of /*, ending in frame-ancestors 'self'>
        X-Frame-Options: SAMEORIGIN

  <!-- applies: grep apps/web/src/** <iframe\b(?:=>|[^>])*?\ssrc=(?:["']|\{\s*["'`])/(?!/|api/) -->
- Where a page shows a file from `URL.createObjectURL` as a picture (`<img src>`, a chosen photo's preview), `img-src` refuses `blob:`. Read the file as a `data:` URL instead (`FileReader.readAsDataURL`), which the policy allows. An object URL used only to save a file is not affected. <!-- applies: grep apps/web/src/** createObjectURL(?![\s\S]*\.download\b) -->
- Where a page loads a tag manager, its own origin in `APP_CSP_SOURCES` is not enough: each script and frame its tags load needs an origin too. Ask whoever manages the tags for the list, and add those origins to `script-src` and `frame-src` on the pages that load it, in a rule of their own in `_headers` as above (`! Content-Security-Policy` first). A tag added later needs the same. <!-- applies: grep apps/web/src/** googletagmanager\.com -->

## Conflicts to expect

None.

## Verify

- `pnpm build`, then `pnpm web exec vite preview`, which serves the built pages with `_headers`. Open each page named above and read the browser's console: no line says a worker, frame, picture or script was refused, and the map, viewer, frame or picture draws. Build with the library's token set, or the map never loads and the check proves nothing
