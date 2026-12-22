# @rocketflare/kit-sdk

What a domain or a plugin is written against: the context family (`ctx` in a route, a job, a cron task, a
tool, an agent, a hook, an email), the slot types, `defineDomain`, the plugin UI kit, and the table symbols.

**Not here:** the capabilities themselves. This is a thin, stable face over `kit-core`, `kit-ai`,
`kit-agents` and `kit-ui`. Writing a plugin: `apps/web/src/plugins/KIT.md`,
`.claude/rules/kit/plugin-server.md`, `.claude/rules/kit/plugin-ui.md`. Writing a domain:
`.claude/rules/kit/domains.md`. Every importable member, generated: `docs/plugin-api.md`; each export's
signature and members, generated: `docs/kit-sdk/`, a page per subpath, with `llms.txt` (each export's page and
lines) and the short index in the root `KIT.md`.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`, `@rocketflare/kit-integrations`, `@rocketflare/kit-ui`.

Every module here is public but `registry.test-d.ts`, which is for this package's own typecheck.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: one module per member of the context family (`ctx.<name>` → `<name>`), the plugin slot types, the schema symbols |

## How it works

The kit builds a context for each invocation and hands it to the unit. A unit never builds one, and never
reads a binding for something the platform offers. What a unit must name rather than receive (a `Tool`, an
`AccessScope`) is a type exported here.

## Where a new thing goes

- **A capability:** the package that owns the concept; this one only adapts it
- **A context member:** the module named for it, listed in `exports`. Add what a unit needs today, nothing
  speculative
- **A slot:** `plugin-types.ts`, the reader in the owning package, the domain form, then
  `.claude/rules/kit/plugin-server.md` or `plugin-ui.md`. The shared half's slots are kit-contracts'
  `plugins/types.ts`, the CLI half's kit-cli's
- **A component for unit pages:** kit-ui, re-exported from `ui-kit.ts`. `ui-runs.ts` is separate because the
  run timeline carries the markdown renderer
- **A slot the scaffold fills, not the engine:** `withRoutes` or `withPages` in `assembly.ts`, never a new
  helper

## Rules you must not break

- **Every query a context issues is scoped to the tenant it was built for**, and every read of restrictable
  rows to its reader
- **Nothing here reads the app's assembly.** A helper takes what it needs from the context it is handed
- **No platform import**: take the neutral `Platform` from the context
- **`ui-wiring.ts` ships in the main bundle.** It holds nav and guard vocabulary and nothing that renders.
  `assembly.ts` imports only types at module scope, because `ui-wiring.ts` re-exports from it
- Never read a unit list while a module loads, and import what is only a type with `import type`
- `schema-symbols.ts` imports single table files, never a schema barrel or the plugin barrel: every unit's
  tables import it, so a barrel closes a cycle. Its imports are paths drizzle-kit can follow
- After changing an exported member or its docblock run `node packages/kit-tools/bin/plugin-api-doc.mjs`: the
  first sentence of each docblock is its line in `docs/kit-sdk/`

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config ui packages/kit-sdk/tests` (in an app: `pnpm test --kit kit-sdk`)
- `pnpm --filter @rocketflare/kit-sdk typecheck`
