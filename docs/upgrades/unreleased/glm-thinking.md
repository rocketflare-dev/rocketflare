---
breaking: false
migrations: []
areas: [agents, shared, ui, tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The thinking level works for GLM 5.3 and GLM 5.3 Flash on Cloudflare Workers AI, in Settings and in an agent's own `reasoning`.

- Light sends `low`, Standard and Deep `high`, Maximum `max`. With no level nothing is sent, and Cloudflare's default
  (`max`) applies, as before. Neither model can stop thinking. Every other Workers AI model is unaffected.

## How to apply

- Expect an agent whose `reasoning` is set to think less, and cost less, where it runs on GLM 5.3: the level was ignored
  before. <!-- applies: info -->

## Conflicts to expect

None.

## Verify

- `pnpm test --kit kit-contracts config packages/kit-contracts/tests/config/model-traits.test.ts`
