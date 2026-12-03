# apps/cli — @rocketflare/cli

The app's CLI. commander + chalk + open + zod; `tsx` in dev, **esbuild** bundle to `dist/cli.js`
(it bundles the workspace packages it imports — `@rocketflare/kit-cli`, `@rocketflare/kit-contracts`,
`@rocketflare/shared` — because Node cannot load their `.ts` exports from `tsc` output). How to use
it: `README.md` beside this file.

```bash
pnpm cli <cmd>                        # from root: tsx src/cli.ts
pnpm --filter @rocketflare/cli typecheck · test · build   # vitest node env, no server needed
```

## Layout

The framework and every kit command are the sealed package `@rocketflare/kit-cli`
(`packages/kit-cli/README.md`: the context, config file, API client, login handoff, route calls,
errors, output, and one `run<Command>` per command). What is here is the app's:

- `src/cli.ts` — the program: commander wiring, the app's `NAMES` (bin, env prefix, config
  directory, API-key prefix, version), every kit command registered through `action(...)`, and the
  ONE error → exit-code mapping (`0 ok · 1 · 2 not logged in · 3 forbidden`, `exitCodeFor`).
- `src/app.ts` — `APP_COMMANDS`: one line per app domain that ships commands, each a `CliPlugin`
  in the `index.ts` of its folder under `src/` (`src/example-sales/`), registered after the plugins'.
- `apps/cli/src/plugins/index.ts` — the `CLI_PLUGINS` barrel, one line per installed plugin (written by
  `pnpm plugin add`); `cli.ts` calls each `register(program, action)` after the kit's commands, so a
  plugin's commands sit under its id and can never shadow a kit one. `apps/cli/src/plugins/api.ts` and
  `apps/cli/src/plugins/types.ts` are stubs over kit-cli's `plugins/` modules, kept for published plugins.
- `tests/` — the CLI's tests, kit-cli's included until they move into the package.

## Rules

- Contracts from `@rocketflare/kit-contracts/<module>` (or a plugin's or domain's own
  `@rocketflare/shared/…` entry) by subpath only: a barrel drags everything into the bundle.
- Data → stdout via `ctx.out.data(raw, human)`; status/errors → stderr via `ctx.log`; `--json`
  prints the raw body.
- Never print the API key in full — `redactKey`; never `process.exit` in a command, throw `CliError`.
- `open`/`fetch`/config dir are injected (`ContextOptions`, `ROCKETFLARE_CONFIG_DIR`) — tests use
  them, so keep them injectable.
- A plugin's commands live in its folder under `src/plugins/`, a domain's in its folder under
  `src/`, never in kit-cli — same rules (thin, inject everything, throw `CliError`, parse with the
  unit's own contracts). Their API is `@rocketflare/kit-cli/plugins/api`.
- Biome style; `import type`.
