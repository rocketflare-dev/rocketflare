---
breaking: false
migrations: []
areas: [ui, plugins, agents]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A plugin page can now parse an agent run with the app's own agent contracts:
`@rocketflare/kit-sdk/ui-kit` exports `useAgentContracts()`, the app's `contracts.agents`
(`agentRunSchema`, `agentRunWithEventsSchema`, `createAgentRunResponseSchema`, … composed over every
unit's agent keys).

- A plugin package cannot import the app's composed schemas (`@rocketflare/shared/ai/agents`), and
  the kit's agent hooks own their query keys; a plugin whose hooks call `/api/agents/runs` with its
  own keys (`issue-reports`: one conversation is one run) reads the schemas from this hook inside
  each hook, and its types (`AgentRun`, `AgentRunWithEvents`) from
  `@rocketflare/kit-contracts/registry/agents`.
- Found converting the `issue-reports` plugin to a package.

## How to apply

- Take `packages/kit-sdk/src/ui-kit.ts`; nothing else changes.

## Conflicts to expect

None.

## Verify

- `pnpm kit:ledger --check` passes.
