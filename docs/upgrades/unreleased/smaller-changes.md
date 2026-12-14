---
breaking: false
migrations: []
areas: [api, ui, tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
order: last
---

## What changed

Smaller changes: a confined role may name `/api/notifications` and `/api/me` again, chat links to the app's own pages open in place, tool calls show readable labels, and `pnpm db:generate` without a terminal fails when it wrote nothing.

- **Confined roles**: 1.5.0 refused every kit route in `confinedTo`, so an app confining a role to its inbox answered every request with a 500. `/api/notifications` and `/api/me`, which answer only the person's own rows, are allowed (`CONFINABLE_KIT_PREFIXES`); an app cannot widen the list.
- **Chat links**: a link in an answer to a page of this app navigates in the same tab; a server path (`/api`, `/auth`, `/mcp`…) and any other site still open a new tab.
- **Tool labels**: a tool with no `label` shows one read from its name while it runs ("Looking up opportunities"), and a JSON result's top-level `summary` once it returns.
- **`pnpm db:generate`**: without a terminal, drizzle-kit exits 0 having written nothing when it had a question; the command now exits 1 and says so.

## How to apply

- An app that edited `packages/kit-core/src/http/middleware/units.ts` to admit `/api/notifications` (a list of its own beside the check): take the kit's file (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). The role's `confinedTo` stays as it is. <!-- applies: edited packages/kit-core/src/http/middleware/units.ts -->
- An app that dropped `/api/notifications` from a confined role's `confinedTo` to get past the check may put it back. <!-- applies: grep **/*.ts* (^|[\s{,])confinedTo\s*: -->
- An app that edited `packages/kit-core/tests/api/roles-surfaces.test.ts` to expect the refusal for its confined role: take the kit's file. <!-- applies: edited packages/kit-core/tests/api/roles-surfaces.test.ts -->
- Chat links to the app's own pages: nothing to do. <!-- applies: info -->
- An app that made app links navigate in place by editing `packages/kit-ui/src/components/chat/Markdown.tsx` (an `isAppPath` of its own): take the kit's file (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). A test importing `isAppPath` from it keeps working. <!-- applies: edited packages/kit-ui/src/components/chat/Markdown.tsx -->
- A plugin's own server prefix outside `/api` (`apiPrefixes`, the analytics plugin's `/cubejs-api`) is not on the kit's list: an answer that links to one opens the app's not-found page in place of a new tab, so an endpoint an answer should link to belongs under `/api`. <!-- applies: info -->
- Nothing to do. A tool whose name reads badly as "Looking up …" declares `label`; a data tool may add `summary` to its JSON result. <!-- applies: info -->
- An app that added generic labels or result summaries by editing `packages/kit-ui/src/hooks/useChat.ts`: take the kit's file (where it conflicts, resolve it to the release's side, or take its `conflict-kept` item's `.new`: nothing is recorded). The kit guesses only from a read or propose verb: a name without one (`crm_create_ticket`, `crm_pipeline`) keeps the wire name where an app's own rule may have said "Looking up …"; give such a tool its own `label`. <!-- applies: edited packages/kit-ui/src/hooks/useChat.ts -->
- Nothing to do. A script of the app's own that runs `pnpm db:generate` and checked for a new migration file itself may keep or drop that check. <!-- applies: info -->

## Conflicts to expect

- `packages/kit-core/src/http/middleware/units.ts`, where the app added its own list → keep the kit's file.
- `packages/kit-ui/src/components/chat/Markdown.tsx` or `packages/kit-ui/src/hooks/useChat.ts`, where the app added the same behaviour → keep the kit's file.

## Verify

- `pnpm db:generate < /dev/null` with no schema change prints "nothing to migrate" and exits 0.
- `pnpm gate` passes.
