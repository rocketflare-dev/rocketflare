---
breaking: false
migrations: []
areas: [ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A domain or plugin that gives one of its agents a form of its own (`agentForms`) can now name the form's types through a declared entry: `AgentForm` and `AgentFormProps` from `@rocketflare/kit-sdk/ui-wiring`.

- `@rocketflare/kit-sdk/ui-wiring` re-exports the types `AgentForm` and `AgentFormProps` (`@rocketflare/kit-ui/components/agents/forms/types`), which a unit may not import directly.

## How to apply

- A unit that typed its `agentForms` entry without these, or imported them from kit-ui (which the boundary check refuses): import them from `@rocketflare/kit-sdk/ui-wiring`, and keep the component itself in a lazy module.

## Conflicts to expect

None.

## Verify

- `pnpm plugin check` passes.
- `pnpm gate` passes.
