# What an upgrade does, and carrying a diff over, per kind of file

Contents: [What the upgrade does](#what-the-upgrade-does-to-each-kind-of-file) ·
[Migrations](#migrations) · [The wrangler tomls](#the-wrangler-tomls) · [`.dev.vars.example` and `.env.test`](#devvarsexample-and-envtest) · [`package.json`](#packagejson) ·
[The unit lists](#the-unit-lists) · [An import that stopped resolving](#an-import-that-stopped-resolving) · [Hooks, workflows and scripts](#hooks-workflows-and-scripts)

## What the upgrade does to each kind of file

| Kind | On upgrade |
| --- | --- |
| Package file, unchanged by the app | replaced |
| Package file, edited | merged three ways; a conflict is written with markers, and `kit:verify` fails until it is resolved |
| Scaffold, unchanged | replaced, in the app's names |
| Scaffold, changed | merged; where that conflicts the app's file stays and the change is a suggestion |
| Scaffold, deleted by the app | stays deleted, with the diff in the report |
| New file | added, unless the app has one there or removed its example |
| File the release deleted | deleted if untouched, else kept; a kept example's files are always kept, as the app's own domain (`pnpm examples remove <id>` takes one out) |
| The app's assembly (`src/kit.ts`), prompts, unit lists, tomls and guidance | never replaced: the change is a diff, or a porting-note step the upgrade makes only as one exact edit |
| Database | a migration file generated, never a database migrated |
| An installed plugin | never written; one that does not fit the target is an item |

Nothing is recorded between upgrades: the next one merges from the release this one lands on.

For step 4 of SKILL.md, the kinds of file where the obvious way goes wrong quietly:

## Migrations

**Never copy a migration or a `meta/` snapshot from the release tree**: the app's next `pnpm db:generate`
would drop the app's own tables. The upgrade generated the app's own migration. A data backfill is a
porting-note step. A change of embedding dimension is a new table and a re-embed (`.claude/skills/rf-adapt/adapting.md` §4),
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

## An import that stopped resolving

The report's "Export changes" names what changed. Apply the first answer that fits:

1. A replacement is named: import that.
2. The name was a re-export: import it from the module that declares it.
3. It was a type of a schema or a route contract: write `z.infer<typeof schema>` or `RouteResponse<typeof route>`,
   never `Parameters<typeof fn>`, which changes when the function does.
4. It was a module's own helper: copy it into the app's code, or put `export` back in the package file, an edit
   every later upgrade merges.

## Hooks, workflows and scripts

Read a merged one as you would a replaced one. For one left alone, carry the kit's change over and check that
the commands it names exist in this app.
