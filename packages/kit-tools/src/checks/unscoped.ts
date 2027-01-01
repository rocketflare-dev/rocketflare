/**
 * The unscoped-query scanner (`unscoped-allowlist`, a kit check). The invariant in
 * `.claude/rules/kit/database.md`: every domain query filters by `tenantId` from the auth context.
 * The check pins the exceptions, so a new one is a deliberate entry rather than something that
 * arrives with a feature: the kit's here, an app's in its `kit-checks.ts`, a plugin's on its
 * `ServerPlugin`, an app domain's in its `defineDomain`.
 *
 * What it proves, exactly: no source file queries a table that HAS a `tenant_id` column from inside
 * a function that never mentions a tenant at all. That is narrower than "only these files are
 * cross-tenant" — `routes/admin.ts` does not appear below because its queries DO name a tenant, the
 * one from the URL rather than the session; `globalAdminMiddleware` is what makes that safe, and no
 * static check replaces reading it.
 *
 * How it reads the source: every table with a `tenant_id` column is found from the drizzle schema
 * itself (no hand-kept list), then each `.ts` under `src/` and under every workspace package's
 * `src/` (`sourceFiles`, keyed `../../packages/<name>/src/…`) is parsed and every drizzle query naming
 * one of those tables — `.from(t)`, `.insert(t)`, `.update(t)`, `.delete(t)`, `db.query.t.…` — is
 * checked for a tenant predicate anywhere in its enclosing statement.
 *
 * Its limit, stated plainly because the docs once claimed a coverage this file did not have: the
 * unit is the enclosing FUNCTION, so a handler that mentions the tenant in one query and forgets it
 * in a second reads as scoped. It catches the realistic mistake — a route that queries a tenant
 * table and never mentions the tenant at all — not a determined author. The RLS coverage check is the
 * other half: every tenant table carries a policy, for the day RLS is enforced.
 *
 * The check that runs it is `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts`; its
 * rules, over fixture trees, are `packages/kit-tools/tests/config/unscoped.test.ts`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import ts from 'typescript6'
import { hidesWords } from './escapes'

/**
 * The kit's files with a query on a tenant table inside a function that never names a tenant, and
 * why each is correct. Adding an entry is a design decision — say so in the PR; it is not a
 * refactor. Keyed by package and subpath (`../repository/kit-files.mjs`), so an entry names its
 * file wherever the package is. An app's own entries are its `kit-checks.ts` `unscopedAllowlist`;
 * a plugin's or a domain's, its own `unscopedAllowlist` (`unitAllowlists`).
 */
export const CORE_UNSCOPED_ALLOWLIST: Readonly<Record<string, string>> = {
  'kit-core/identity/api-keys/internal/api-keys':
    'touchApiKeyUsage stamps last_used_at by primary key on a key that has already authenticated (and which carries its own tenantId)',
  'kit-core/identity/admission':
    'the pre-tenant login path: hasPendingInvitation looks an invitation up by email before any membership exists, and membershipCount counts a user across every tenant — that is the "has no memberships" gate',
  'kit-core/files/internal/storage':
    'deleteStoredFile removes a row by primary key that its caller already resolved under the tenant predicate',
  'kit-core/org/invitations':
    "pruneInvitations is the nightly cron: expired invitations are deleted across every tenant, which is the job; revokeEveryInvitationIssuedBy ends a blocked person's pending invitations in every tenant, because a block withdraws their authority everywhere",
  'kit-core/features/organisation-choices':
    'clearOrganisationChoices drops a flag choice in an app with ONE organisation, when its global admin decides the flag; the admin console calls it in single-tenant mode only',
  'kit-core/jobs/internal/scheduled':
    'runPruneAiSpans is the nightly trace-store retention: spans past the cutoff are deleted across every tenant in ONE statement, which Postgres answers from the (tenant_id, started_at) index — one DELETE per tenant cost a round trip each under neon; runPruneEvents is the same for plugin_events past EVENTS_RETENTION_DAYS (D42), from its (tenant_id, created_at) index; runPruneEmailOutbox is the same for email_outbox (#389): pending rows past EMAIL_OUTBOX_CONTENT_DAYS are expired and their content cleared, every row past EMAIL_OUTBOX_RETENTION_DAYS deleted, from its (tenant_id, created_at) index',
  'kit-agents/governance/audit-retention':
    'the kit:agents nightly audit retention, like the span prune: runPruneAuditEvents deletes audit_events past AGENT_AUDIT_RETENTION_DAYS across every tenant in one statement, from its (tenant_id, at) index',
  'kit-agents/runs/sweeps':
    'the kit:agents nightly retention, like the span prune: runPruneAgentTurns deletes the agent_run_turns journal of runs settled past AGENT_TRANSCRIPT_RETENTION_DAYS across every tenant in one statement, from its (tenant_id, updated_at) index; the hourly sweeps pick due runs and asks across every tenant and then act on each row under its own tenantId',
  'kit-core/org/internal/tenant-creation':
    'assertMayOwnAnother counts the organisations ONE person owns across every tenant — that is the MAX_OWNED_TENANTS_PER_USER ceiling, read under a lock on the user row',
  'kit-mcp/retention':
    'runPruneMcp is the nightly MCP retention: calls past MCP_CALL_RETENTION_DAYS, tokens past their own expiry and spent refresh tokens past the retry grace and grants whose code was never redeemed are cleared across every tenant in one statement each, like the span prune; a stale client metadata cache row goes only when no grant in any tenant names its client',
  'kit-core/files/uploads':
    "receiveLocalUpload is the Worker's own stand-in for R2's presigned PUT, served whenever the R2 key pair is not set (development, and a deployed Worker up to 10 MB): it runs before any session, so the upload id names the row and the token hash stored on it is the credential, exactly as a signature is on R2; prunePendingUploads is the nightly cron deleting upload reservations past their confirm deadline across every tenant, from the (tenant_id, expires_at) index, and looking the confirmed ones' keys up in files by key alone (a key embeds its tenant's prefix and is unique)",
  'kit-integrations/webhook-routing':
    "the receiving webhook route's two reads before any organisation is known, each answering only a tenant id: endpointOwner reads an endpoint's organisation by its id, a random uuid that is the URL a vendor was given (as an upload's token names its row); accountOwner, in app mode and only after the operator's app secret verified the delivery, reads the organisation whose installation is bound to the vendor account the payload names, through the unique index on integration_installations (integration_id, external_tenant_id). Everything after is read under that tenant id",
  'kit-core/observability/internal/span-store':
    'insertSpans is an INSERT, never a read: every row carries the tenant_id of the trace that recorded it (a span without one is dropped by toSpanRow), and one flush may hold spans from more than one tenant',
}

/**
 * The exceptions the composed units declare (`unscopedAllowlist`, keyed relative to `apps/web`):
 * every unit's, a plugin's and an app domain's alike, as the RLS coverage check reads each unit's
 * `rlsExcludedTables`. A domain fills the same slots as a plugin (`docs/CONCEPTS.md` §20).
 */
export function unitAllowlists(units: readonly object[]): Record<string, string> {
  return Object.assign(
    {},
    ...units.map(
      u =>
        (u as { readonly unscopedAllowlist?: Readonly<Record<string, string>> })
          .unscopedAllowlist ?? {}
    )
  )
}

/** Anything in an enclosing statement that shows the query knows about a tenant. */
const SCOPED = /tenantId|tenant_id|tenantIdOf|withTenantScope|TENANT_ID/

/** The export names of `schema`'s tables that carry a `tenant_id` column. */
export function tenantTableNames(schema: Readonly<Record<string, unknown>>): Set<string> {
  const names = new Set<string>()
  for (const [exportName, value] of Object.entries(schema)) {
    if (!(value instanceof PgTable)) continue
    if (getTableConfig(value).columns.some(c => c.name === 'tenant_id')) names.add(exportName)
  }
  return names
}

/** A drizzle query on a tenant table. */
export interface TenantQuery {
  readonly file: string
  readonly table: string
  readonly line: number
}

/**
 * Every drizzle query on a tenant table whose enclosing function never mentions the tenant, in
 * `files` (as the test kit lists the sources under `root`, `apps/web`).
 */
export function unscopedQueries(
  tables: ReadonlySet<string>,
  files: readonly string[],
  root: string
): TenantQuery[] {
  return tenantQueries(tables, files, root)
    .filter(f => !f.scoped)
    .map(({ file, table, line }) => ({ file, table, line }))
}

/** A word of every form `queriedTable` knows. */
const QUERY_WORDS = /\b(?:from|insert|update|delete|query)\b/

/** Matches a text holding any of `words` as a whole identifier; with no words, no text. */
const anyWord = (words: ReadonlySet<string>): RegExp =>
  words.size === 0
    ? /(?!)/
    : new RegExp(
        `(?<![\\w$])(?:${[...words].map(w => w.replace(/\$/g, '\\$&')).join('|')})(?![\\w$])`
      )

/** Every drizzle query on a tenant table, each with whether its enclosing function names a tenant. */
export function tenantQueries(
  tables: ReadonlySet<string>,
  files: readonly string[],
  root: string
): Array<TenantQuery & { scoped: boolean }> {
  const found: Array<TenantQuery & { scoped: boolean }> = []
  const named = anyWord(tables)
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), 'utf8')
    // A query names its table and its method: a file without both holds none, and is not parsed.
    if (!hidesWords(text) && !(QUERY_WORDS.test(text) && named.test(text))) continue
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)

    const visit = (node: ts.Node): void => {
      const table = queriedTable(node, tables)
      if (table) {
        found.push({
          file: rel,
          table,
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          scoped: SCOPED.test(scopeOf(node).getText(sf)),
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return found
}

/**
 * The text a tenant predicate may live in: the enclosing FUNCTION, not the statement. Routes
 * routinely build `const where = eq(t.tenantId, tenantId)` and pass it to `.where(where)` a line
 * later, so a statement-level unit reports every one of those as a leak. The function is the unit
 * the invariant is actually written in — "this handler knows which tenant it is serving".
 */
function scopeOf(node: ts.Node): ts.Node {
  let current: ts.Node = node
  while (current.parent) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isArrowFunction(current) ||
      ts.isFunctionExpression(current) ||
      ts.isMethodDeclaration(current)
    ) {
      return current
    }
    current = current.parent
  }
  return current
}

/** The tenant table this node queries, if it is a drizzle query at all. */
function queriedTable(node: ts.Node, tables: ReadonlySet<string>): string | null {
  // db.select().from(t) · db.insert(t) · db.update(t) · db.delete(t)
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const method = node.expression.name.text
    const arg = node.arguments[0]
    if (
      /^(from|insert|update|delete)$/.test(method) &&
      arg &&
      ts.isIdentifier(arg) &&
      tables.has(arg.text)
    ) {
      return arg.text
    }
  }
  // db.query.<table>.findFirst / findMany
  if (ts.isPropertyAccessExpression(node) && tables.has(node.name.text)) {
    const parent = node.expression
    if (ts.isPropertyAccessExpression(parent) && parent.name.text === 'query') return node.name.text
  }
  return null
}
