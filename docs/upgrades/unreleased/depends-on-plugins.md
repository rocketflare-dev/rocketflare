---
breaking: false
migrations: []
areas: [api, ui, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

A domain's `dependsOn` may now name installed plugins, so a domain that reads from a plugin shows the flow in Settings → Domains, which also gains a diagram of every unit's data flows.

- `defineDomain({ dependsOn })` accepts plugin ids as well as domain ids; itself, an unknown id and a cycle still fail, and a plugin still never depends on a domain.
- The boundary check (`scripts/lib/units.mjs`) warns when a domain imports a plugin it does not list in `dependsOn`; it does not fail yet, so an upgrade keeps the gate green.
- Settings → Domains: a domain's edge to a plugin appears in both panels' sentences, and turning that plugin off asks first and names the domain.
- New `DomainFlows.tsx` + `domain-flows.ts` at the top of the tab: one chip per unit, arrows for `dependsOn`, an off unit dimmed; hidden when no unit reads from another.
- Turning a plugin off refuses a domain's calls into its `definePublic` functions; an unwrapped plugin export or a direct table read cannot be gated (documented, already warned about).

## How to apply

- Take `scripts/lib/units.mjs` (and `scripts/lib/units.d.mts` if it differs) as it is.
- Take `apps/web/src/ui/pages/settings/DomainFlows.tsx`, `apps/web/src/ui/pages/settings/domain-flows.ts`, `apps/web/tests/ui/domain-flows.test.tsx` as they are, and the changes to `DomainAccess.tsx` and `apps/web/tests/ui/domain-access.test.tsx`.
- Take the `dependsOn` doc comments in `apps/web/src/plugins/types.ts` and `packages/shared/src/domain-grants.ts`, the "Domains" section of `apps/web/src/ui/pages/settings/CLAUDE.md`, and the `dependsOn` passages of `docs/CONCEPTS.md` §1 and §20.
- Run `pnpm test config apps/web/tests/config/units.test.ts` and read the `[units]` lines on stderr: for each `undeclared-plugin-dependency` warning, add the plugin's id to that domain's `dependsOn` in `apps/web/src/<id>/index.ts`.

## Conflicts to expect

- A copy that edited `DomainAccess.tsx`: keep its edits, then add the `DomainFlows` element at the top of the returned tree, the `traced` state, and the `traced` prop on `UnitPanel`.

## Verify

- `pnpm test config apps/web/tests/config/units.test.ts` prints no `undeclared-plugin-dependency` warning.
- `pnpm test ui apps/web/tests/ui/domain-flows.test.tsx apps/web/tests/ui/domain-access.test.tsx` passes.
- `pnpm design:lint` passes.
- `pnpm gate` passes.
