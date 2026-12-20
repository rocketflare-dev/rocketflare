---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./config#CoreConfigDefaults
    change: compatible
  - row: kit-core/./config#coreConfig
    change: compatible
---

## What changed

The app's word for an organisation (`words` in `apps/web/src/brand.ts`) reaches the server: the kit's emails and the message of every error the API answers say it too.

- New config keys `ORG_WORD` and `ORG_WORDS` (kit-core's slice), defaulted by the app in `src/config.ts` from `BRAND.words`; absent, "organisation" and "organisations".
- `orgWordsOf(cfg)` (`@rocketflare/kit-core/config`) gives every form. `orgWords`, `inOrgWords`, `OrgWords`, `KitWords` and `DEFAULT_ORG_WORDS` live in `@rocketflare/kit-contracts/branding`; `@rocketflare/kit-ui/display/words` re-exports the ones it had.
- The error handler rewrites "organisation" in an error's message into the app's word ("An organisation must keep at least one owner" → "A project must keep at least one owner"), for the kit's errors and a unit's alike. Logs keep the kit's word.
- The single sign-on email and an invitation to an unnamed tenant use the word.
- `apps/web/src/brand.ts`'s docblock and `docs/CONCEPTS.md` §7 say so; the known gap now names only the CLI's own text and the logs.

## How to apply

- In `apps/web/src/config.ts`, add to the `coreConfig({ … })` call, after `EMAIL_FROM`:

  ```ts
  ORG_WORD: BRAND.words.organisation,
  ORG_WORDS: BRAND.words.organisations,
  ```

  If your `BRAND` has no `words`, leave the lines out: the server says "organisation".
- If your own tests assert a server message that names an organisation while your brand sets another word, expect the brand's word.

## Conflicts to expect

- `apps/web/src/config.ts` and `apps/web/src/brand.ts`: an app that edited them gets the kit's change as a suggestion; take the two `ORG_WORD` lines and the docblock's last sentence.

## Verify

- `pnpm test --kit kit-core api packages/kit-core/tests/api/org-words.test.ts` passes.
- With `words` set in `BRAND`, inviting an existing member answers "Already a member of this <word>".
