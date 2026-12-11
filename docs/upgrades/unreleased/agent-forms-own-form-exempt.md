---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

kit-agents' check that the field renderer accepts every agent's schema now exempts an agent whose schema it refuses when the app registers a form of its own for it.

- `agent-run-routes.test.ts` asked every agent's input schema to render as a generated form. An app agent whose input the renderer refuses (an array of objects, say) and which has its own form in `apps/web/src/ui/pages/agents/forms/index.ts` failed it, with no seam to say so. The test now reads the app's `formFor`: a refused schema passes when the agent's first rung is its own form. An agent with no form of its own still fails.

## How to apply

- Nothing to do. The change is in `packages/kit-agents/tests`, which the upgrade replaces.
- An app that kept an exemption for this in a test of its own may keep it or delete it.

## Conflicts to expect

None.

## Verify

- `pnpm test api packages/kit-agents/tests/api/agent-run-routes.test.ts` passes.
