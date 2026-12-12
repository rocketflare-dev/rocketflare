# The replant's database step (kit repository only)

How a 0.x app's database crosses to 1.0. The tools are in `scripts/replant/`, kit-only; the
behaviour that ships to apps is the role phase in `packages/kit-tools/src/database/db-roles.ts`
(`docs/RLS.md` "After a replant"). The design is `docs/plans/hybrid-kit-1-0-phase-b4.md` Part 4;
what was measured is its "As built: R5" entry.

## What the replant does to the tree

In the replant worktree, after the app's `apps/web/migrations/` is copied in and `.rocketflare.json`
has `replanted: { from, at, legacyRole }`:

1. **Carry the role name.** `node scripts/replant/carry-migrations.mjs <worktree> --apply`
   rewrites `<snake>_app` to `rocketflare_app` in every migration SQL file (identifiers only: a
   word or a quoted identifier, inside `DO` bodies too) and in every snapshot's policy `to` list.
   Without `--apply` it lists what it would change. It refuses, and changes nothing, when the old
   name appears anywhere else (a string literal, or any snapshot field other than a policy's roles).
   The journal is untouched. Why: a migration naming the old role cannot run on a database made
   from nothing, where only `rocketflare_app` exists (CI, a new environment, the test databases,
   `db:generate`'s scratch check). An applied migration is never re-run, so changing its bytes
   changes no database; drizzle's migrator does not compare stored hashes.
2. **Generate.** `pnpm db:generate --name replant` against the composed 1.x schema. On a 0.51
   copy the result is 1.x's own additive changes (1.0's kit `0047`, `0048`, and each later release's) plus one statement:
   `ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk"`. No policy
   statement, because step 1 moved the snapshots too.
3. **Check.** `node scripts/replant.mjs db-check <worktree> apps/web/migrations/<n>_replant.sql
   --remove-superseded` from the workbench (the worktree is optional when run inside it). It takes out the foreign-key drop (the `kit:agents` SQL supplement
   `ai-usage-agent-run-fk` recreates it in the same `db:migrate`) and lists what it took out. Then
   every statement must be additive: `CREATE` (not `OR REPLACE`), `ALTER TABLE … ADD`, a
   column's default or `NOT NULL`, `ENABLE`/`FORCE` row-level security, `ALTER TYPE … ADD VALUE`,
   `COMMENT`, `GRANT`, `INSERT`, and `DO` or function bodies holding none of the destructive
   words. Anything else exits 1 with the statement, its line, and the skeleton of
   `<n>_replant.explained.json`, where a person writes why each one is intended. That file is
   committed with the migration and checked again on every run; an entry matching no statement is
   reported as stale. Comments, strings and dollar-quoted bodies cannot hide a statement: the
   lexer reads them as Postgres does, and an unterminated one refuses the file.

## Reading the generated migration

`db-check` proves a statement is additive or explained; it cannot say the statement is what the
app means. Read the generated SQL whole before accepting it, and give every refused statement its
own entry in `<n>_replant.explained.json`, saying what it does to the rows and why that is meant.
Three cases the real replants met:

- **A table that moves to a plugin's name** (a 0.x table the plugin's 1.x package now declares
  under its prefix) with the same columns, keys and indexes: a rename, not a drop and a create.
  drizzle-kit asks whether the new table was created or renamed from the old: answer rename, and
  the rows stay. Then prove it: `pnpm db:generate` again reports no changes (the shapes match), and
  the renamed table's policy and grants are the plugin's, as on a table it created. The parity
  compare reads the rename from the statement's entry in the explained file (`--added-by`), or
  from `--rename <old>=<new>`: the old table's rows, tenants and grants are compared under the new
  name, and its policies by what they allow (their own names set aside). It prints the rename. A drop and create would leave the table empty until whatever fills
  it runs again.
- **A column a later data migration still reads** (a key split into two columns): take its `DROP
  COLUMN` out of the replant's migration and put it in the data migration, after the fill. That
  migration's reverse script restores the column before it reverses the fill.
- **A foreign key from a plugin's table to a domain's**: a plugin may not name a domain's table,
  so the generated migration drops it. Carry the behaviour as app logic (the domain calls the
  plugin's published function in every transaction that deletes the row, with a test:
  `.claude/skills/rf-replant/seams.md`, "A plugin that needs a domain"); the drop is then intended,
  its explained entry says so, and the parity compare shows it as the only constraint difference.

The dispatch lines for the replant's command (R3 owns it and its dispatch):

```
db-check          → scripts/replant/db-check.mjs           dbCheck(argv)
parity            → scripts/replant/parity.mjs             parity(argv)
carry-migrations  → scripts/replant/carry-migrations.mjs   carryMigrationsCommand(argv)
```

## What a person runs on the live system

Rehearse first, on a copy of production data: a Neon branch of production, or a restored dump in
a scratch database. Never production for the rehearsal.

```sh
# 1. Before: a snapshot of the branch (row counts per table and per tenant, policies, grants,
#    default privileges, the roles they name). Read-only: one READ ONLY transaction.
DATABASE_URL=<branch> DATABASE_DRIVER=<neon|postgres> \
  node scripts/replant/parity.mjs snapshot before.json
# 2. The replant's migrate, from the replanted app's checkout, against the same branch:
pnpm db:migrate        # role phase: "rename legacy role: '<snake>_app' renamed to …"
# 3. After, and the compare:
DATABASE_URL=<branch> node scripts/replant/parity.mjs snapshot after.json
node scripts/replant/parity.mjs compare before.json after.json --role-map <snake>_app=rocketflare_app \
  --added-by apps/web/migrations/<n>_replant.sql
```

`compare` exits 0 only when every row count, tenant count, policy (with its role mapped), grant,
default privilege and role attribute is equal. The one exception is what the replant's own
migration (`--added-by`) creates: a table only after, with no rows, and the policies and grants on
it, listed as added. Rows in such a table, or anything only before, still fail. Rehearse on a
server of its own (a Neon branch, or a scratch Postgres): on a server where `rocketflare_app`
already exists the role phase renames nothing, and the compare cannot be equal. A snapshot names tables and tenant ids: keep it
out of every repository. A table whose ACL is empty (what `pg_restore` leaves on a table only its
owner uses) is read as the owner's default grants, so the grants phase's explicit `REVOKE` is no
difference.

**A restored dump** for the rehearsal: restore it into a scratch database on a server of its own
(a container), not the test server. The role is the server's: on a server where `rocketflare_app`
already exists (any replanted app's test database made it) the role phase renames nothing, and
the dump's policies keep the old name. The same holds for the app's own test databases after the
hand-over: drop the checkout's pre-replant test database by name, and `pnpm test` makes a new one.

Then staging (its deploy migrates), then production: the deploy workflow's `db:migrate:ci` runs
before the Worker. The 0.x Worker keeps working against the migrated database in between: the
new columns are nullable, and in `TENANT_SCOPE_MODE=off` nothing connects as the role.

**Who runs it.** The migration owner, which created the 0.x role and so holds admin option on it.
If another role created it, the role phase stops with 42501 and prints the statement for a
superuser: `ALTER ROLE <snake>_app RENAME TO rocketflare_app;`, then migrate again.

**When the role phase refuses**, nothing has changed. The reasons and the order for an app in
`enforce` are in `docs/RLS.md` "After a replant". The short form: off, then `APP_DATABASE_URL` as
`rocketflare_app`, migrate, the Worker's credential, enforce.

## Rollback

```sql
ALTER ROLE rocketflare_app RENAME TO <snake>_app;
```

as the migration owner, then redeploy the 0.x Worker. The 0.x `db:migrate` runs again unchanged
(measured: it applies nothing new, and parity against the snapshot taken before is equal apart
from the role's LOGIN flag where the 1.x run set a password).

**What the undo does not reverse:** the columns and index 1.x added (additive; the 0.x code
ignores them), and the replant's migration row in `drizzle.__drizzle_migrations`. A later 0.x
migration whose timestamp is older than that row would be skipped by drizzle's migrator, so after
a rollback the app stays on the 0.x line it was on and does not take new 0.x migrations until it
replants again.

**Server-wide.** A role belongs to the server, not the database. The rename and its undo act on
every database on that server whose policies name the role, at once. On Neon a project's branches
are separate servers for this purpose; on a self-hosted server they are not. A server that
already has `rocketflare_app` (another 1.x app on it, or one made by hand)
is the "both exist" case: nothing is renamed, and the policies stay on the old role until
someone moves them. The role phase says so, with the counts.
