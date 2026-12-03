---
breaking: false
migrations: []
areas: [shared, api, config, docs]
touches_surfaces: [example-hr, example-sales, example-cli-commands]
requires_surfaces: []
manual: false
exports:
  - row: kit-contracts/./kit/agents#AgentKeyFrom
    change: compatible
  - row: kit-tools/./web/lib/seed#runSeed
    change: compatible
---

## What changed

`pnpm examples` lists the kit's examples and what needs what, and `pnpm examples remove <id…>|--all [--apply]` removes them in one step: the plan first, then the files, registry lines and commands each surface's recipe in `.rocketflare.json` names.

- `scripts/examples.mjs` and `scripts/lib/examples-lib.mjs` (new): the command. It refuses an example a remaining one needs (`example-hr` while `example-sales` stays), hands `example-feature` to `pnpm plugin remove`, never removes `demo-seed` or `threat-model`, and prints `pnpm db:generate --name remove-examples` with the tables it drops.
- `.rocketflare.json`: every `kind: "example"` surface carries a `remove` recipe (`keep`, `edits`, `run`, `steps`); `pnpm kit:upgrade` now refreshes a copy's recipes from the target release when it stamps the upgrade.
- `AgentKeyFrom` (`@rocketflare/shared/kit/agents`) is `string` for units that declare no agent at all, so an app with every example agent removed compiles; `DeclaredAgentKeyFrom` is the raw union. The kit compiled alone keeps `never`.
- `AppUiUnit` (`apps/web/src/units/ui.ts`) falls back to `UiUnit` when no plugin or domain is installed.
- `runSeed`'s `exampleAgents.summarizeText` and `researchTopic` are optional: the demo seed records only the runs of the example agents still present.
- Tests no longer depend on the example units: they use the fixture plugin (`// @vitest-fixture-agents`) or what is installed, so a copy with no examples gates green.
- `docs/ADAPTING.md` §2 is rewritten around the command; `/rf-start` offers to remove the examples after the rename, and `/rf-adapt` names the command.

## How to apply

- Take the kit's `scripts/examples.mjs`, `scripts/lib/examples-lib.mjs` and `scripts/lib/examples-lib.d.mts`, and add `"examples": "node scripts/examples.mjs"` to the root `package.json` scripts.
- Take the kit's `packages/shared/src/kit/agents.ts`, `apps/web/src/units/ui.ts`, `apps/web/scripts/lib/seed.ts` and `apps/web/tests/config/agent-keys.ts`, and the kit's versions of the tests the diff touches.
- Let `pnpm kit:upgrade --apply` finish: it writes each example surface's `remove` recipe into `.rocketflare.json`. Nothing else in the manifest changes.
- An example the copy already deleted needs nothing: its absent anchor marks it removed, and `pnpm examples` lists it so.
- A copy's own type test asserting that an agent key is never `string`: in a copy that removed every example agent and declares none of its own, `AgentKey` is now `string`; assert it of `ClosedAgentKey` (`apps/web/tests/config/agent-keys.ts`) instead.

## Conflicts to expect

- `apps/web/src/example-hr/index.ts`, `apps/web/src/example-sales/index.ts`, `apps/cli/src/commands/{members,keys,activity}.ts` → the header comment now names the command → take the kit's comment.
- `docs/ADAPTING.md` → §2 rewritten → take the kit's §2 whole, then re-apply the copy's own lines.

## Verify

- `pnpm examples` prints a row for each example, `present` or `removed`.
- `pnpm examples remove --all` prints a plan, writes nothing (`git status --short` is empty), and exits 0.
- `pnpm gate` passes.
