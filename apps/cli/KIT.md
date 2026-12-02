# apps/cli — @rocketflare/cli

CLI for the kit server (D26). commander + chalk + open + zod; `tsx` in dev, **esbuild** bundle to
`dist/cli.js` (bundles `@rocketflare/shared` — Node can't load its `.ts` exports from `tsc` output).

```bash
pnpm cli <cmd>                        # from root: tsx src/cli.ts
pnpm --filter @rocketflare/cli typecheck · test · build   # vitest node env, no server needed
```

## Layout

- `src/cli.ts` — commander wiring + the ONE error → exit-code mapper (`0 ok · 1 · 2 not logged in · 3 forbidden`)
- `src/context.ts` — `createContext({ names, server, json, contracts })` → `{ store, config, log, out, fetch, open, names, contracts }`; `requireClient` / `publicClient`. `contracts` is the app's, handed in by `cli.ts`; a command parses a closed set with its slice of it
- `src/config.ts` — `~/.rocketflare/config.json` (0700/0600), `DEFAULT_SERVER_URL`, `redactKey`
- `src/cli-names.ts` — `CliNames` (command, env prefix, config dir, key prefix) and `envNames`; the
  values are the app's `NAMES` literal in `cli.ts`, handed to every context as `ctx.names`
- `src/api.ts` — `createApiClient` → `request/get/post/del`, envelope → `CliApiError { status, code, body }`
- `src/routes.ts` — `callRoute(client, route, call)` / `routeLines`: every kit command's request,
  built from its contract in `@rocketflare/shared/routes/<area>`; no kit command holds a path
  literal. Pins: `tests/route-pins*.ts`
- `src/auth.ts` — loopback `127.0.0.1:8765–8770/callback`, `/auth/cli?redirect_uri=&state=` (a callback without this login's `state` is ignored), 5-min timeout, `/api/me`
- `src/commands/*.ts` — thin `run<X>(ctx, opts)`; `src/utils/{logger,output}.ts`
- `src/plugins/{index.ts,types.ts}` + `src/plugins/<id>/index.ts` (D31) — the `CLI_PLUGINS` barrel
  and the `CliPlugin` type. `cli.ts` calls each `register(program, action)` LAST, so a plugin's
  commands sit under its id and can never shadow a kit one

## Rules

- Contracts from `@rocketflare/shared/<module>` subpaths only (the barrel drags everything into the bundle)
- Data → stdout via `ctx.out.data(raw, human)`; status/errors → stderr via `ctx.log`; `--json` prints the raw body
- Never print the API key in full — `redactKey`; never `process.exit` in a command, throw `CliError`
- `open`/`fetch`/config dir are injected (`ContextOptions`, `ROCKETFLARE_CONFIG_DIR`) — tests use them, so keep them injectable
- A plugin's commands live in `src/plugins/<id>/`, never `src/commands/` — same rules (thin, inject
  everything, throw `CliError`, parse with the plugin's own `@rocketflare/shared/plugins/<id>` schema)
- Header comment per file referencing D26; Biome style; `import type`
