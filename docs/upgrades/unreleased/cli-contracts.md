---
breaking: true
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The CLI's command context carries the app's contracts, handed in by `cli.ts`, and the agents and features commands parse their responses with the slice they read from it.

- `CommandContext` has a new member, `contracts` (the app's `KitContracts`), and `createContext` takes it as a required option; `cli.ts` passes `contracts` from `@rocketflare/shared/contracts`, so every command a plugin or a domain registers through `action()` receives it too.
- `commands/agents.ts` and `commands/features.ts` no longer import `@rocketflare/shared/ai/agents`, `ai/agent-timeline` or `features` for a schema: they read `ctx.contracts.agents` / `ctx.contracts.features` through a parameter typed `KitContractsSlice<'agents'>` / `KitContractsSlice<'features'>`. Their output and exit codes are unchanged: a plugin's or a domain's agent or flag parses, an undeclared one is an invalid response (exit 1).
- `apps/cli/src/plugins/types.ts` imports `SharedPlugin` from `@rocketflare/shared/plugins/types` instead of the plugin barrel.
- The test helper `testContext` (`packages/kit-cli/tests/cli/helpers.ts`) fills `contracts` with the app's, or the `contracts` option it is given. Rationale: `docs/CONCEPTS.md` §11 and §20.

## How to apply

- Take the kit's `packages/kit-cli/src/context.ts`, `packages/kit-cli/src/commands/agents.ts`, `packages/kit-cli/src/commands/features.ts` and `apps/cli/src/plugins/types.ts`.
- In `apps/cli/src/cli.ts`, import `contracts` from `@rocketflare/shared/contracts` and pass it to `createContext` in `action()`: `createContext({ server: globals.server, json: globals.json, contracts })`.
- In `packages/kit-cli/tests/cli/helpers.ts`, add the `contracts?: KitContracts` option to `TestContextOptions` and `contracts: options.contracts ?? appContracts` to the context `testContext` builds (`appContracts` is `contracts` from `@rocketflare/shared/contracts`).
- A test or command of the copy's own that builds a `CommandContext` object literal adds `contracts` (the app's object from `@rocketflare/shared/contracts`); one that calls `createContext` passes it.
- A command of the copy's own that parses a schema embedding an agent or feature key may keep importing it from `@rocketflare/shared/ai/agents` or `features` (those are the app's); reading `ctx.contracts` instead lets a test hand it other contracts.
- Take the kit's `packages/kit-cli/tests/cli/contracts-paths.test.ts`, `contracts-context.test.ts` and `entry.test.ts`, `.claude/rules/kit/cli.md`, `apps/cli/CLAUDE.md` and the `docs/CONCEPTS.md` §11 and §20 sentences.

## Conflicts to expect

- `apps/cli/src/cli.ts` → the `createContext` call in `action()` gained `contracts` → keep the copy's own commands and add the argument.
- `packages/kit-cli/src/commands/agents.ts` → a copy that edited a command here keeps its edit and reads the schemas from `agentContracts(ctx.contracts)` as the kit's file does.

## Verify

- `pnpm --filter @rocketflare/cli typecheck` and `pnpm --filter @rocketflare/cli test` pass.
- `pnpm cli features list` and `pnpm cli agents list` against a running server print the app's flags and agents, a plugin's and a domain's included.
- `pnpm gate` passes.
