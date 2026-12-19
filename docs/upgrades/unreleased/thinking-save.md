---
breaking: false
migrations: []
areas: [ui, ai]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Settings → AI saves a chat config with thinking on for a model that takes no token budget (Claude 4.6 and later, OpenAI's reasoning models); before, the save was refused silently.

- `useAiConfigForm` asks for a thinking budget only where the model takes one; the error it raised otherwise sat on a field the form does not show. The form and the server now apply one rule, `thinkingIssue`.
- The CLI's tests take the kit's base time limits (`apps/cli/vitest.config.ts`): a test that starts the entry under tsx could pass vitest's 5 s default on a cold checkout.

## How to apply

- Nothing to do: the form's hook comes with the release. <!-- applies: info -->
- An app that edited `apps/cli/vitest.config.ts`: give its `test` block `testTimeout: BASE_TEST_TIMEOUT_MS * latencyFactor(process.env)` and the same for `hookTimeout` with `BASE_HOOK_TIMEOUT_MS` (`@rocketflare/kit-testkit/setup/latency`). <!-- applies: edited apps/cli/vitest.config.ts -->
- Where the app's own code copies the form's budget rule (`Enter a token budget for extended thinking`), apply it only when the model takes a budget (`traits.thinking === 'extended'`). <!-- applies: grep apps/** Enter a token budget for extended thinking -->

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
