# Carrying a diff over, per kind of file

For step 4 of SKILL.md: kinds of file where the obvious way goes wrong quietly.

Contents: [Migrations](#migrations) · [The wrangler tomls](#the-wrangler-tomls) ·
[`.dev.vars.example` and `.env.test`](#devvarsexample-and-envtest) · [`package.json`](#packagejson) ·
[The unit lists](#the-unit-lists) · [Hooks, workflows and scripts](#hooks-workflows-and-scripts)

## Migrations

**Never copy a migration or a `meta/` snapshot from the release tree**: the app's next `pnpm db:generate`
would drop the app's own tables. The upgrade generated the app's own migration. A data backfill is a
porting-note step. A change of embedding dimension is a new table and a re-embed (`docs/ADAPTING.md` §3),
never a regenerate.

## The wrangler tomls

Carry only what code can observe: `compatibility_date`, `compatibility_flags`, `[limits]`,
`[triggers].crons`, `[[migrations]]`, binding names, Durable Object `class_name`s, and a new binding with
the kit's `<PLACEHOLDER>`, never a real id.

- Every edit goes in **both** files. The app keeps its account-scoped names, and staging its `-staging`
  suffix.
- **`[vars]` values are the app's.** A new var goes in with the app's value.
- **Never carry `DATABASE_DRIVER = "neon"` onto an app that deploys on Hyperdrive, and never delete its
  `[[hyperdrive]]` block**: that switches a live database on the next deploy. Switching is the app's
  decision, `pnpm provision cloudflare <env> --driver neon`.

Verify with `pnpm test config`.

## `.dev.vars.example` and `.env.test`

Add each new key with its comment and a blank value. Never take the kit's file: it names the kit's
databases. Tell the person which new keys are required; they add them to `.dev.vars`.

## `package.json`

Take the dependency changes the report lists, then `pnpm install`. Never take the kit's root `version`: it
is the app's release number.

## The unit lists

`src/kit.ts`, `src/app.ts` and its twins, and the plugin barrels are the app's. When a porting note adds an
entry, add only that entry, never the kit's whole list.

## Hooks, workflows and scripts

Read a merged one as you would a replaced one. For one left alone, carry the kit's change over and check that
the commands it names exist in this app.
