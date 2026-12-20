# @rocketflare/kit-ui

React building blocks for the app's pages: the shell, guards, feature components, one hook per concept
over the kit's routes, the clients that talk to the server, the navigation model and the kit stylesheet.
The app's pages lay the blocks out; the blocks hold the logic.

**Not here:** the pages, the route table, the brand and the theme (`apps/web/src/ui/`); the plugin UI kit
(`kit-sdk`'s `ui-wiring` and `ui-kit`, over this package). The rules for every UI edit:
`.claude/rules/kit/ui.md`. The side nav: `.claude/rules/kit/nav.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`.

Export the block a page composes, never its parts.

## Folders

| Folder | What lives there |
|---|---|
| (root) | the UI assembly, `createKitUi`: what the kit reads of the app (the UI counterpart of a server package's unit.ts) |
| `api/` | talking to the server: the fetch wrapper, the query client, query keys, route contracts, uploads |
| `components/` | components by feature, each folder named for what it shows |
| `display/` | pure functions that turn kit data into what a page shows, tested without a browser: dates and sizes, activity sentences, a delete's in-use counts, the domain-flow diagram. They serve pages the app owns, so no component folder of the kit is theirs to sit beside |
| `hooks/` | one hook per concept, `use<Concept>` (React Query over the kit routes, and UI state) |
| `navigation/` | the nav as data, the kit's nav items and guards, links out of notifications and settings |
| `streams/` | live data: AG-UI streams for chat and runs, SSE, the WebSocket client and its store |
| `styles/` | the look: the kit stylesheet (exported as `./styles.css`), the theme tokens, the stacked-table classes |

## How it works

The app calls `createKitUi(…)` once (`apps/web/src/ui/kit.ts`) with its units, nav, brand, contracts and
query keys, and kit code reads them back through `useKitUi()`, `useBrand()`, `useContracts()`,
`useThemes()` and `useDevBuild()`. No module here imports an app's list or reads `import.meta.env`.

## Where a new thing goes

- **A hook over a kit route:** `hooks/use<Concept>.ts`, through `callRoute` and the route's contract, its
  keys in a `queryKeys` family (`api/query-keys.ts`)
- **A block:** the feature folder of what it shows. A primitive several features share:
  `components/shared/`, through its barrel only if it is light (the barrel is in the start-up bundle)
- **Logic of a page the app owns:** a pure function in `display/`
- **A nav item or guard the kit's routes share:** `navigation/kit-nav.ts`; one behind a flag:
  `featureGuard` in `navigation/feature-guards.ts`
- **A request and its answer:** `api/`. **Live data:** `streams/`
- **A page, a route, a colour, a font:** the app's, never here

## Rules you must not break

- **No server package and no platform API.** The shared libraries (React, the router, TanStack Query,
  zustand, zod, CASL, the icons) are peers: a second copy breaks context
- **Nothing in the start-up set imports markdown, chat or `@ag-ui/core` at run time**: the
  `components/shared` barrel, the shell, the assembly and their hooks. `components/chat/` and the run
  timeline carry the markdown renderer. `streams/sse.ts` takes its parser from the caller, and the upload
  contracts load on the first upload, for that reason
- **A request is built from a route contract** (`callRoute`, or `pathOf` for a full-page navigation).
  Never write a path
- **Server data lives only in the query cache.** Chat's text in flight is the exception. The WebSocket
  carries no data
- **A return URL goes through `safeReturnUrl`**, or the sign-in page becomes an open redirect
- **Highlight with `<mark>` nodes, never HTML** (`components/documents/highlight.ts`)
- A non-JSON transport reads an error with `parseErrorBody` and reports a 401 through
  `notifyUnauthorized`
- Upload a file to its signed URL with `credentials: 'omit'`
- A query-key root is declared once, and it is the `entity` of the server's nudge. A window that moves with
  the clock is worked out in `queryFn`, with only the preset in the key
- The nav badge's count has its own root, `['knowledge-review-count']`, nudged to the reviewers concerned.
  Keep it out of `['knowledge']`
- `streams/internal/websocketClient.ts` is the only writer of the socket's store. A test that calls
  `setFactory()` resets it in `afterEach`
- `hooks/useRunStream.ts` does the reconnect a run's stream needs
- After a deploy a tab reloads only through `reloadForUpdate`, which is guarded against a reload loop
- **A token `kit.css` reads has its fallback in `styles/internal/tokens.ts`** and in the `:where(:root)`
  block, and a value in the app's `theme.css`. `kit.css` holds no colour literal
- `kit.css` carries this package's `@source` lines: a class used in a folder they miss is never generated
- No product name in what a person sees: it comes from the brand

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test ui config packages/kit-ui/tests` (in an app: `pnpm test --kit kit-ui`)
- `pnpm --filter @rocketflare/kit-ui typecheck`
