---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A link in a chat or agent answer to a page of this app (`/sales/deals/1`, or the app's own full URL) now navigates in the app, in the same tab; every other link still opens a new tab with `rel="noopener noreferrer"`.

- `appPathOf(href, origin)` and `isAppPath(href)` in `@rocketflare/kit-ui/components/chat/Markdown`: the in-app path a link names, by `isSameOriginPath` (never `//host`, `/\host` or a control character), and never a server path (`/api`, `/auth`, `/ws`, `/mcp`, `/oauth`, `/.well-known`, `/__internal`), which stays a new-tab link.
- `javascript:`, `data:` and `vbscript:` addresses are still dropped (react-markdown's `urlTransform`); `packages/kit-ui/tests/ui/markdown-links.test.tsx` holds it.

## How to apply

- Nothing to do.
- An app that made app links navigate in place by editing `packages/kit-ui/src/components/chat/Markdown.tsx` (an `isAppPath` of its own): take the kit's file (`pnpm kit:upgrade --held <path> --resolved --reason "in-app chat links are the kit's"` if it was held). A test importing `isAppPath` from it keeps working.
- A plugin's own server prefix outside `/api` (`apiPrefixes`, the analytics plugin's `/cubejs-api`) is not on the kit's list: an answer that links to one now opens the app's not-found page in place of a new tab. Link such an endpoint under `/api` instead.

## Conflicts to expect

`packages/kit-ui/src/components/chat/Markdown.tsx` in an app that added its own in-app link branch: keep the kit's file.

## Verify

- `TEST_KIT_PACKAGES=kit-ui pnpm test ui packages/kit-ui/tests/ui/markdown-links.test.tsx` passes.
- `pnpm gate` passes.
