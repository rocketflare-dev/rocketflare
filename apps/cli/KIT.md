# apps/cli — @rocketflare/cli

The app's CLI. The framework and every kit command are `@rocketflare/kit-cli`
(`packages/kit-cli/README.md`); this folder assembles them (`src/cli.ts`) and adds the app's own.

## Where a command goes

- A domain's: its folder under `src/`, one line in `src/app.ts` (a worked one:
  `packages/kit-examples/src/example-sales/cli/`).
- A plugin's: its folder under `src/plugins/`, wired by `pnpm plugin add`; it sits under the
  plugin's id, so it can never shadow a kit command.
- Never in `packages/kit-cli`.

## Rules

- Import contracts by subpath (`@rocketflare/kit-contracts/<module>`, a unit's own
  `@rocketflare/shared/…` entry), never a barrel: esbuild bundles the workspace packages (Node
  cannot load their `.ts` exports), so a barrel drags everything into `dist/cli.js`.
- Output, errors, keys and tests: `.claude/rules/kit/cli.md`, which loads with `src/`.
