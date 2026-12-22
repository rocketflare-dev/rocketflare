# @rocketflare/kit-integrations

What every integration shares, so a provider declares one thing and gets the rest: an organisation's
installation of it, the connections under that (the organisation's own or a person's), their sealed
credentials, and the abilities that guard them. A provider is a `defineIntegration` in a unit's
`integrations` slot, never a table, a route or crypto of its own.

**Not here:** the connect flows, the HTTP client, health checks and the pages (later tickets of the
same capability). The keyring itself is kit-core's (`identity/providers/internal/keyring.ts`); this
package seals its credentials through it.

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-core`, `@rocketflare/kit-ai`,
`@rocketflare/kit-agents`.

## Folders

| Folder | What lives there |
|---|---|
| (root) | flat: the standard files, the declaration and its registry, the services, the vault and its rotation (one capability) |
| `internal/` | the database view |
| `tables/` | `integrations.ts`, the four tenant tables |

## How it works

`define.ts` validates what a provider declares (id, hosts, auth, settings) when the app starts, and
`registry.ts` composes every unit's declarations and refuses a duplicate id. An organisation's admin turns
one on (`installations.ts`: policy, settings, an own app's client id and sealed secret); a person or an
admin then makes a connection (`connections.ts`), whose credentials are stored by `credentials.ts`,
sealed with the row's id as additional data (`management.ts` starts an API-key connection and runs a test), and re-sealed by a nightly job (`rotation.ts`) when
the key changes. Everything answers 404 unless `FEATURES_ENABLED` names `integrations`.

## Where a new thing goes

- **A provider:** not here. A `defineIntegration` in the unit that owns the work, listed under `integrations`
- **Something a connection or installation may do:** an `…As` service in `connections.ts` or
  `installations.ts`; it checks the flag, the id, loads the row by tenant, then asserts the ability on that
  row. Never a role name
- **A secret at rest:** `credentials.ts`, bound to its row. Never a column of plain text
- **A table:** `tables/`, re-exported from `schema.ts`, with `tenantIsolation`
- **A background job:** a cron on `unit.ts`, its body in its own module
- **Who may do what:** the role matrix's `Integration` and `IntegrationConnection` cells, which an app
  changes with `withCells` or `withAppRoles`

## Rules you must not break

Each has a test. Never loosen one to make a change pass.

- **An ability is asked of the row** (`assertCanOn`, an instance) and a list is built from the same rules
  (`rulesToSql`). A role name never appears in a service, so an app's matrix change reaches every door
- **A row the person may not read is a 404**, the same as a row that is not there; a row they may read but
  not change is a 403
- **A secret is sealed bound to its row** and never leaves a service: a connection on the wire carries its
  state, never a credential, and a member sees an organisation connection's state only
- **A value with no key id is version 0**: it opens without additional data and is re-sealed by the rotation.
  Never refuse one
- **A hand-over of a refresh is a claim row**, never a `Map`: one caller wins, a dead holder is outlasted
- **A person leaving ends their connections** in the same transaction (`onMembershipEnded`)
- **The installation's policy narrows the matrix and never grants a power**

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test api config packages/kit-integrations/tests` (in an app: `pnpm test --kit kit-integrations`)
- `pnpm --filter @rocketflare/kit-integrations typecheck`
