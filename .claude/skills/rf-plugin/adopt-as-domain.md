# Adopting an app-owned plugin as a domain

Move one only when it holds this app's own concepts, no other app installs it and no other repository imports its
entries; otherwise it works as it is. The id and every table name stay, so there is no migration.

**Before you start.** A domain cannot fill `loginMethods`, `ssoPolicy`, `publicSites` or `apiPrefixes`. A plugin that does
keeps those in a plugin: split them into a small plugin of their own, or leave the whole thing a
plugin. A plugin never imports a domain, so another plugin that imports this one's entries, or
names it in `requires.plugins`, moves with it or first. Start from a clean branch.

1. **Copy the files to their domain places**, same id, and **commit the copies**: step 2 deletes the originals.

   | From | To |
   |---|---|
   | `packages/plugin-<id>/src/contracts/` | `packages/shared/src/<id>/` |
   | `packages/plugin-<id>/src/schema/` | `apps/web/src/<id>/db/`, every table exported from `schema.ts` |
   | `packages/plugin-<id>/src/ui/`, `apps/web/src/plugins/<id>/ui/` | `apps/web/src/<id>/ui/` |
   | the rest of `packages/plugin-<id>/src/`, `apps/web/src/plugins/<id>/api/` | `apps/web/src/<id>/server/`; `public.ts` stays at the domain's top |
   | `packages/plugin-<id>/tests/`, `apps/web/src/plugins/<id>/tests/` | `apps/web/tests/<id>/`, keeping `api/`, `ui/`, `config/` |
   | `apps/cli/src/plugins/<id>/` | `apps/cli/src/<id>/` |

   Move the package's own dependencies to `apps/web/package.json`.
2. **Unwire the plugin**: `pnpm plugin remove <id> --force-app-owned`, read the plan, add `--apply`, then `pnpm install`.
   It deletes `packages/plugin-<id>/` and the plugin's folders (git keeps them) and takes out its barrel lines and its
   surface. **Skip the human step it prints**: there is no drop migration, because the tables come back under the same
   names. Never edit the barrels by hand.
3. **Rewrite the imports**:
   - `@rocketflare/plugin-<id>/contracts` → `@rocketflare/shared/<id>`;
   - the package's other subpaths → a relative path inside the domain;
   - in any other unit → `@/<id>/public`, or `@/<id>/ui/public` for a page. `public.ts` holds types, contracts and
     functions that take the caller's context, never module state.
4. **Declare it.** The server entry's object `satisfies ServerPlugin<typeof shared>` becomes
   `defineDomain({ id: shared.id, shared, …the same slots })` from `@rocketflare/kit-sdk/domain`;
   the UI entry's becomes `defineDomainUi({ id: shared.id, shared, … })` from
   `@rocketflare/kit-sdk/ui-wiring`. The shared and CLI entries keep their shapes (`SharedDomain` is `SharedPlugin`). Then:
   - **tables**: the plugin's tables already start with the id's first segment and `_`, which is
     also a domain's default, so declare nothing. Add `tablePrefix` only when they do not. When
     another unit's id shares that first segment (`crm-leads` and `crm-deals`), give each an exact
     `tables: [...]` list;
   - **`dependsOn: ['<other>']`** for every domain whose `public.ts` it now imports, and every
     plugin whose published entries it imports;
   - a test that read a slot off an entry (`server.mounts[0]`, `ui.queryKeys`) now sees
     `ServerDomain` or `UiDomain`, where every slot is optional: write `server.mounts?.[0]` and
     `ui.queryKeys ?? {}`;
   - a domain may keep importing a plugin's published entry (`@/plugins/<other>`): only the other
     direction is refused.
5. **List it**: one line in each app list it has a half for — `apps/web/src/app.ts`, `app-ui.ts`,
   `app-schema.ts` (`export * from './<id>/db/schema'`), `packages/shared/src/app.ts`,
   `apps/cli/src/app.ts`. These files are app-owned; nothing else names the domain.
6. **Check**, in this order: `pnpm lint:fix`, `pnpm typecheck`, `pnpm db:generate` (it must print
   "No schema changes, nothing to migrate"), `pnpm test config packages/kit-testkit/checks/config/units.test.ts`
   (the boundary check), `pnpm test api apps/web/tests/<id>`, then `pnpm gate`.

What the checks say when a step is missed:

| Missed | Who says it | What it says |
|---|---|---|
| step 2 (trees moved, plugin not removed) | `pnpm plugin check` | `<manifest> is missing, and the surface says '<id>' is installed` |
| an identity slot left in `defineDomain` | `pnpm typecheck` | TS2353 `'loginMethods' does not exist in type 'DomainDefinition<…>'` |
| two units in one table namespace | boundary check | `defines the table <t>, inside the domain '<d>'s namespace ('<p>_') — give '<d>' an exact tables: [...] list` |
| `dependsOn` | boundary check | `imports '@/<d>/public' from the domain '<d>', which its dependsOn does not list` |
| `dependsOn` on a plugin (a warning) | boundary check | `imports '@/plugins/<p>' from the plugin '<p>', which its dependsOn does not list` |
| a caller reaching past `public.ts` | boundary check | `imports '@/<d>/…', inside the domain '<d>' — reach '<d>' through '@/<d>/public'` |
| a plugin still importing it | boundary check | `imports '…' from the app's domain '<d>'` |
| a table name changed | `pnpm db:generate` | a rename prompt or a new migration: put the old name back |

`pnpm plugin check` runs the same boundary check, but once the last plugin is gone it prints "No
plugins installed — nothing to check" when nothing fails, so use the config test as the record.
A domain becomes a plugin by the same steps reversed, plus a `plugin.json` (SKILL.md step 6).
