# The plugin seam

A plugin is a git repository copied into the app as `packages/plugin-<id>/`. Adding, upgrading, removing
and checking one: **`/rf-plugin`**. Known gaps: `docs/CONCEPTS.md` §16. Importable names:
`docs/plugin-api.md`. The pattern: `packages/plugin-example-feature/`. Server slots:
`.claude/rules/kit/plugin-server.md`; UI slots: `.claude/rules/kit/plugin-ui.md`.

**Never hand-edit the six barrels** (the files in this folder, `packages/shared/src/plugins/index.ts`,
`apps/cli/src/plugins/index.ts`): `pnpm plugin` writes them. Never delete the empty `export {}` in
`schema.ts` and `worker-exports.ts`: without it the file stops being a module.

## Engine and scaffold

The **engine** is the package, the same in every app. The **scaffold** (routes, pages, nav, settings tabs,
CLI commands and their tests) is copied here under `<id>/` and is the app's.

- **The engine imports no scaffold file.** The scaffold's `server.ts` (`withRoutes`) and `ui.ts`
  (`withPages`) attach it to the engine
- A phone or desktop app signs people in through `nativeSignIn`, never a WebView or a token route of the plugin's own
- A route lives under `/api/<id>`, public ones under `/api/hooks/<id>`; a path another party fixes is an
  `outsideMounts` entry

## Boundaries

- Never import into a plugin past its package's `exports`, and never import another plugin's files
- **A plugin imports the kit only from a declared entry** (`docs/plugin-api.md`), never an app path
  (`@/…`). Everything else arrives as context
- **`<id>/app/` is the app's own code**: there the app hands the plugin its sites, sources and words, and may
  import a domain's `public.ts`, contracts and `blocks/index.ts`, nothing deeper. So may a `support/` folder of
  the scaffold's tests, which also reads `apps/web/tests/<domain>/support/`. Nothing else of a plugin imports a domain
- What a plugin's pages load reaches a domain's server code only through `import type` or `await import(…)`
- Annotate a request context: `const ctx: RequestCtx = requestCtx(c)`. Without the type,
  `ctx.notFound()` does not narrow
- Use `ctx.platform` for the queue, storage, hub and models; `ctx.env` only for the plugin's own bindings
- **On an API-key request `ctx.userId` is the key's creator.** Key a per-client limit or an audit line on
  `ctx.apiKeyId`. It is `null` for an AI client over MCP too: `ctx.actor.via` says which way in it was
- Pass `ctx.actor` on; never build one
- **Never read a barrel's value while a module loads**: in the import cycle it is `undefined`, a crash the
  compiler cannot see. Use `import type`, or import the file that defines the value
- It ships no migration and edits no toml, no `package.json` and no `src/worker.ts`: declare bindings,
  crons, vars and dependencies in `plugin.json`. A Durable Object or Workflow class goes through
  `worker-exports.ts` and `workerExports`
- Never rename a published name across releases: expand, then contract
- **A vendor an organisation connects is the `integrations` slot**: `defineIntegration` and the client, never
  a credential of the plugin's own. Its rules: `.claude/rules/kit/integrations.md`
- A tenant's credential otherwise goes through `sealSecret` / `openSecret`, never its own cryptography
- Never edit `uses` in `plugin.json` by hand: `pnpm plugin export` writes it

## Namespacing

The id matches `^[a-z][a-z0-9-]*$`, never contains `rocketflare`, and is never `api` or a barrel's file
name. Everything carries it:

| Thing | Form |
|---|---|
| tables | the id's first segment: `example-feature` → `example_*` |
| job types, CUSTOM events, upload targets | `<id>.<name>` |
| query-key roots | `<id>:<name>` |
| routes | `/api/<id>`, `/api/hooks/<id>` |
| CLI command, skills | `<id>`, `<id>-<what>` |
| subjects, prompts, agents, feature keys | prefixed with the id |
| roles it offers | `<id>_<name>` |

Never `kit.`, the core's namespace. A plugin may subscribe to the kit's events, `kit.notification.created` among
them: `.claude/skills/rf-plugin/reference.md`, "Events and agent triggers".

## What a plugin owns

- Skills in `skills/<dir>/`, declared in `"skills"`: one for anything a person sets up or operates
- Hooks for the coding agent in `"claudeHooks"`, each only `node` over a script a declared skill ships
- `"hostFiles"` are seeded once and then the developer's: never put there what the plugin must keep in step
- **A tenant-isolation test for every tenant-scoped table.** `plugin check` proves only that one exists
