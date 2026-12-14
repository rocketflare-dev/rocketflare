---
breaking: false
migrations: []
areas: [ui, docs, config]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ui/./components/identity/MagicLinkSentCard#MagicLinkSentCard
    change: compatible
  - row: kit-ui/./hooks/useSignIn#useSignIn
    change: compatible
---

## What changed

The login page no longer says "We sent a sign-in link" to an address outside `ALLOWED_EMAIL_DOMAINS`, and `CHAT_KNOWLEDGE_TOOLS` is documented as what it does: `false` turns off every chat tool.

- Under `ALLOWED_EMAIL_DOMAINS`, pressing again with an address in another domain still sends the request, but the page now says a link goes there only if that address may sign in from another domain. The server answers 202 whether or not it sent one, on purpose: a refusal only for such an address would tell anyone which addresses are `BOOTSTRAP_ADMIN_EMAILS`.
- `useSignIn` returns `sentOutsideOf` (the allowed domains when the address sent was outside them, else null); `MagicLinkSentCard` takes it as an optional `outsideOf` and shows that wording instead of "Check your email".
- `CHAT_KNOWLEDGE_TOOLS`: the config comment, CONCEPTS §9, ADAPTING, both tomls' comments and the chat stats panel's hint now say that `false` removes every chat tool (each domain's and plugin's too), not only the knowledge tools. Behaviour is unchanged.

## How to apply

- In the app's edited `apps/web/src/ui/pages/Login.tsx`, take `sentOutsideOf` from `useSignIn(...)` and pass it to the sent card: `<MagicLinkSentCard email={sentTo} outsideOf={sentOutsideOf} onReset={clearSent} />`. <!-- applies: edited apps/web/src/ui/pages/Login.tsx -->
- In a sign-in page of the app's own that renders `MagicLinkSentCard` after `useSignIn`'s `requestMagicLink`, pass `outsideOf={sentOutsideOf}` the same way. <!-- applies: grep apps/web/src/** MagicLinkSentCard -->
- If the app relied on `CHAT_KNOWLEDGE_TOOLS = "false"` to drop only the knowledge tools while keeping its own chat tools, know that it never did: it drops them all. <!-- applies: grep apps/web/wrangler*.toml CHAT_KNOWLEDGE_TOOLS\s*=\s*"false" -->

## Conflicts to expect

None.

## Verify

- Signing in with an address outside `ALLOWED_EMAIL_DOMAINS` and pressing again shows "Only allowed addresses get a link", not "Check your email".
- `pnpm gate` passes.
