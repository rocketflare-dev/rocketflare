---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: [feature-agents]
requires_surfaces: [feature-agents]
manual: true
---

## What changed

`RunAgentModal` is now a block in `ui/components/agents/` that takes the forms registry as a `formFor` prop, so each page that opens it passes the app's `formFor`; nothing looks or behaves differently.

- `ui/pages/agents/RunAgentModal.tsx` moved to `ui/components/agents/RunAgentModal.tsx`. Its new required prop, `formFor`, is how it picks the form for an agent; it no longer imports `pages/agents/forms`.
- New: `ui/components/agents/forms/registry.ts` holds `createFormFor(registered)` and `jsonForm`. These are the two generic rungs: a form built from the agent's JSON Schema, then the JSON textarea. Its types are `AgentFormRegistry` and `FormFor`.
- `ui/pages/agents/forms/index.ts` keeps the app's registry (`CORE_AGENT_FORMS` and every unit's `agentForms`) and is now `export const formFor = createFormFor(AGENT_FORMS)`. It still exports `jsonForm`, `schemaForm` and the form types. `formFor` still takes an agent or a bare key.
- `AgentsPage`, `AgentPage` and `HomeRuns` import the block from its new path and pass `formFor={formFor}` from `./forms`.
- A plugin's `UiPlugin.agentForms` is unchanged and still merged by `pages/agents/forms`; `@/plugins/api/ui` exports the same names.

## How to apply

- A copy that kept the kit's agent pages: delete `apps/web/src/ui/pages/agents/RunAgentModal.tsx`, take `packages/kit-ui/src/components/agents/RunAgentModal.tsx`, `components/agents/forms/registry.ts`, `pages/agents/forms/index.ts` and the three pages.
- A copy that added forms to `CORE_AGENT_FORMS`: keep its entries; only the lines below the registry change (the `jsonForm` constant and the `formFor` function are replaced by the `createFormFor` call and a re-export).
- A copy that edited the modal: re-apply the edit in `components/agents/RunAgentModal.tsx`. An edit that read the registry directly now reads the `formFor` prop.
- Any other place the copy renders `<RunAgentModal>` (its own page or domain) adds `formFor={formFor}` with `formFor` from `@/ui/pages/agents/forms`. TypeScript names each one, because the prop is required.
- Take `apps/web/tests/ui/run-agent-modal.test.tsx` and the new `run-agent-modal-callers.test.tsx`, `apps/web/src/ui/CLAUDE.md`, `apps/web/src/ui/pages/agents/CLAUDE.md` and `docs/CONCEPTS.md` §7.

## Conflicts to expect

`pages/agents/forms/index.ts` → the copy added registry entries and the kit replaced the code under the registry → keep the copy's entries, take the kit's `formFor` line and re-exports. A page that opens the modal → the copy edited it and the kit changed its import and added one prop → keep the copy's page, take the import and `formFor={formFor}`.

## Verify

- `pnpm typecheck` names no missing module and no missing `formFor` prop.
- `pnpm test ui apps/web/tests/ui/run-agent-modal.test.tsx apps/web/tests/ui/run-agent-modal-callers.test.tsx` passes.
- Run an agent from the agents list, from an agent's page and from Home: the same form opens and the run starts.
