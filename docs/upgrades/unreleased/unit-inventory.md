---
breaking: false
migrations: []
areas: [api, shared, ui, cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit now computes each tool set's autonomy tier and checks the trifecta, refuses an agent loop above its new `maxAutonomy`, and lists every unit's agents and tools in an admin inventory.

- `services/agents/tools/governance.ts` computes the autonomy tier from each tool's own facts: `suggest` when every tool only reads, `approve` when every write or egress tool has `requiresApproval: true`, `act` otherwise. A tool with no `egress` answer counts as egress.
- The trifecta is a `readsContent` tool and an egress tool without `requiresApproval: true` in one set. It is a WARNING in this release, in `pnpm gate` (`tests/config/tool-governance.test.ts`), in `pnpm plugin check` (`<unit>:trifecta`) and at run time (logged). It becomes a refusal in a later release.
- `AgentMeta.maxAutonomy?: 'suggest' | 'approve'` is optional. Every tool loop handed `ctx.journal` is judged before its first turn, and a loop above the ceiling settles the run `failed` with event code `agent_autonomy_exceeded`. No kit agent sets it, so nothing changes until an agent opts in.
- `GET /api/agents/inventory` (admin+) lists every unit, core first, with its tools, agents, crons, events, `dependsOn` both ways, surfaces and each set's tier and trifecta. Settings → Domains shows it under "Agents and tools" and in each unit's view, and `rocketflare agents inventory [--json]` prints it.
- `GET /api/agents` items carry `unit` and, when set, `maxAutonomy`, and `agents list` shows both.
- `ToolLoopJournal` has an optional `admit(tools, key)` hook, and `ctx.scope` / `ctx.map` journals forward it.

## How to apply

- Run `pnpm plugin check` and `pnpm test config apps/web/tests/config/tool-governance.test.ts`, then read every `trifecta` warning. For each egress tool it names, set `requiresApproval: true` if the tool sends data out. If the handler really sends nothing out, answer `egress: false` from what the handler does, never to silence the warning.
- Pass `journal: ctx.journal` to every `runToolLoop` call in your own agents, or use `ctx.toolLoop` in a plugin agent. A loop without the journal is never judged, so `maxAutonomy` cannot refuse it.
- To guard an agent against a later tool change raising its tier, set `maxAutonomy` on its `meta`. Then run it once, because a loop above the ceiling now fails the run.

## Conflicts to expect

- `apps/web/src/ui/pages/settings/DomainAccess.tsx` → the view also handles `?view=inventory` and renders `UnitInventorySection` in each unit's view → keep both changes beside your own.
- `apps/web/src/ui/pages/settings/DomainNav.tsx` → `useUnitHref` also takes `{ view: 'inventory' }` and the nav has an "Agents and tools" entry → keep both changes beside your own.

## Verify

- `pnpm test config apps/web/tests/config/tool-governance.test.ts` passes.
- `pnpm test api apps/web/tests/api/agent-autonomy.test.ts` passes.
- `pnpm gate` passes.
