---
breaking: true
migrations: []
areas: [api, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
app_steps: [decision:tool-egress]
---

## What changed

An organisation's autonomy limit on a unit now reaches chat and MCP tool calls, refusing its write and egress tools there, and `Tool.egress` is a required field of the `Tool` type itself.

- Chat and MCP honour a unit's limit (`autonomy_limits`, `scope: 'domain'`): under `approve` or `suggest`, a tool of that unit with a handler that writes or may egress is still listed but refused at call time, its handler never run. Neither surface can ask a person.
- Chat's model reads a typed result, `{ error: 'autonomy_limited', tool, unit, maxAutonomy, message, hint }`; an MCP client gets a 403 `autonomy_limited` tool error (`isError`), logged in `mcp_tool_calls` with that code. Reads are untouched; an agent-scope limit still applies to agent runs only.
- New: `apps/web/src/api/services/agents/tools/surface-limits.ts` (`unitAutonomyLimits`, `limitSurfaceTools`), `unitOfTool` in `tools/index.ts`, `acts` exported from `tools/governance.ts`, `ERROR_CODES.autonomyLimited`.
- **Type-level breaking change**: `Tool.egress` in `apps/web/src/api/services/ai/agent-loop.ts` is `egress: boolean`, no longer optional. A plain `Tool` object without it no longer compiles, a terminal tool (no handler) included, and an `as Tool` cast of a literal without it can fail too (TS2352).

## How to apply

- Port `surface-limits.ts`, the `toolsFor` change in `tools/index.ts` (the limits read only for chat and MCP, and only when the offered set holds an ungated write or egress tool), the `acts` export and the new error code.
- Make `egress` required in the `Tool` type, then run `pnpm typecheck`.
- `pnpm kit:upgrade --decide tool-egress` already covers every app-owned tool WITH a handler that has no `egress` answer (domains, tools appended to core, plugins without a repository of their own), as before: it proposes an answer from the handler and writes the confirmed ones. It never asks about a terminal tool and never reads tests.
- For what typecheck still names after the decision: add `egress: false` to each terminal tool (nothing runs, so nothing can leave), and answer each `Tool` literal in your tests from what its fake handler pretends to do. A cast meant to omit it on purpose (a test of the runtime refusal) becomes `as unknown as Tool`.
- A published plugin that builds a terminal tool as a plain `Tool` without `egress` fails typecheck until it ships a release that answers it; upgrade it with `pnpm plugin upgrade <id>`.

## Conflicts to expect

`tools/index.ts` if the copy appended tools in `toolsFor` or `assembleAgentTools`; keep its additions and the new limit step.

## Verify

- `pnpm test api apps/web/tests/api/autonomy-limits-surfaces.test.ts` passes.
- `pnpm typecheck` passes.
- `pnpm gate` passes.
