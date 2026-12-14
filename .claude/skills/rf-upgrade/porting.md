# /rf-upgrade — carrying a diff over, per kind of file

The detail behind step 4 of `SKILL.md`. Each kind of file here is scaffold the app has usually
changed, so `pnpm kit:upgrade` merged the kit's change into it (read the merge in `git diff`) or,
where the merge conflicted, left it as it was with a `scaffold-suggestion` under
`.upgrade/<version>/suggestions/`. Carrying a suggestion over the obvious way goes wrong quietly.

A porting note reads the same way every time: `## What changed` (a summary sentence, one bullet
per change), `## How to apply` (numbered, self-contained steps, top to bottom), `## Conflicts to
expect` (`path → what changed → what to do`) and `## Verify` (commands). The report copies each
note's "How to apply" into "What a person must do".

## Migrations

**Never copy a migration from the release tree.** The upgrade ran `drizzle-kit generate`, which
wrote the app's own next migration from the changed schema, at the app's own index. A kit
migration file, or a `meta/` snapshot, dropped into the app's journal collides with its numbering
and, worse, carries the kit's cumulative schema: the app's next `pnpm db:generate` would then emit
`DROP TABLE` for the app's own tables.

What drizzle cannot derive from a schema (a function, a trigger, a constraint naming another
package's table) the kit ships as an SQL supplement, which `pnpm db:migrate` applies after the
migrations (`docs/CONCEPTS.md` §4). A data backfill a release needs is a porting-note step. A
change to the embedding dimension is never a regenerate: it is a new table and a re-embed
(`docs/ADAPTING.md` §3).

## The wrangler tomls

`apps/web/wrangler.toml` and `wrangler.staging.toml` hold the app's real resource ids, routes and
`APP_URL`. Carry across only what code can observe: `compatibility_date`, `compatibility_flags`,
`[limits]`, `[triggers].crons`, `[[migrations]]`, binding names and Durable Object `class_name`s,
and a **new binding** with the kit's `<PLACEHOLDER>` value, never a real id (`pnpm provision
cloudflare <env>` fills it).

**`[vars]` values are the app's choice.** A new var goes in with the app's value; an existing var
keeps it. Never carry `DATABASE_DRIVER = "neon"` across onto an app that deploys on Hyperdrive, and
never delete its `[[hyperdrive]]` block: that switches a live deployment's driver on the next
deploy. Switching is `pnpm provision cloudflare <env> --driver neon`, the app's decision.

Every edit goes into **both** files, or the parity test fails. Account-scoped names (`queue`,
`bucket_name`, the workflow `name`) keep the app's prefix, and staging keeps its `-staging` suffix.
Verify with `pnpm web test:config`.

## `.dev.vars.example` and `.env.test`

Key by key: add each new key with its comment and a blank value, under the right heading. Do not
take the kit's file: it names the kit's databases. Say which new keys are required (the package's
config slice decides), because `.dev.vars` itself is git-ignored and the person adds them by hand.

## `package.json`

The root `version` is the app's release number (a deploy checks `tag == root version`), so never
take the kit's. Take the dependency changes the report lists, then `pnpm install`.

## The unit lists and the registries

`src/kit.ts`, `src/app.ts` and its twins, and the plugin barrels are the app's: the upgrade never
writes them. When a release adds a kit unit, an agent, a job type or a CLI command that the app
lists by hand, its porting note says so: add only that entry, not the kit's whole list.

## Hooks, workflows and scripts

The report's first section, "Files that run code", lists them. One the upgrade **replaced or
added** is the release's file now, and runs on its own trigger: read it in
`.upgrade/<version>/tree/` with the person before `--apply`, and say what it will run and when (a
`.claude/settings.json` hook at the next session, a workflow at the next push, a `package.json`
script the next time its name is run; the report shows each changed command, old and new). One
**merged** runs the merge of the app's file and the release's change: read the merge as you would
a replaced file. One **left alone** keeps the app's: carry the kit's change over like any diff, and check the commands
it names exist in this app (a kit hook calls a kit-tools bin; a kit workflow may call a kit-only
script the rename removed).
