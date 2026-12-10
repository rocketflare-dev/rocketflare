/**
 * The cross-tenant allow-list. The invariant in `.claude/rules/kit/database.md`: every domain query
 * filters by `tenantId` from the auth context. This test pins the exceptions, so a new one is a
 * deliberate edit here rather than something that arrives with a feature.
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
 * table and never mentions the tenant at all — not a determined author. `rls-coverage.test.ts` is
 * the other half: every tenant table carries a policy, for the day RLS is enforced.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sourceFiles, WEB_ROOT } from '@rocketflare/kit-testkit/fixtures/source-files'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import ts from 'typescript6'
import { afterAll, describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import { serverPlugins } from '@/plugins/server'

/** A repo-relative path as `sourceFiles` lists it: relative to `apps/web`. */
const webRelative = (repoRelative: string) =>
  path
    .relative(WEB_ROOT, path.join(WEB_ROOT, '../..', repoRelative))
    .split(path.sep)
    .join('/')

/**
 * Files with a query on a tenant table inside a function that never names a tenant, and why each
 * is correct. Adding an entry is a design decision — say so in the PR; it is not a refactor.
 * Keyed by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`), so an entry names its file wherever
 * the package is.
 */
const CORE_UNSCOPED_ALLOWLIST: Record<string, string> = {
  'kit-core/identity/api-keys/internal/api-keys':
    'touchApiKeyUsage stamps last_used_at by primary key on a key that has already authenticated (and which carries its own tenantId)',
  'kit-core/identity/admission':
    'the pre-tenant login path: hasPendingInvitation looks an invitation up by email before any membership exists, and membershipCount counts a user across every tenant — that is the "has no memberships" gate',
  'kit-core/files/internal/storage':
    'deleteStoredFile removes a row by primary key that its caller already resolved under the tenant predicate',
  'kit-core/org/invitations':
    "pruneInvitations is the nightly cron: expired invitations are deleted across every tenant, which is the job; revokeEveryInvitationIssuedBy ends a blocked person's pending invitations in every tenant, because a block withdraws their authority everywhere",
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
  'kit-core/observability/internal/span-store':
    'insertSpans is an INSERT, never a read: every row carries the tenant_id of the trace that recorded it (a span without one is dropped by toSpanRow), and one flush may hold spans from more than one tenant',
}

/**
 * Plus every installed plugin's own exceptions, keyed exactly the same way — a path relative
 * to `apps/web/` (so `src/plugins/<id>/…`) mapped to the reason it is correct. The scan already
 * walks `src/**`, so a plugin's files are checked like the kit's; what a plugin cannot do is add a
 * line to a kit test file, which is why the reason travels with the plugin instead.
 */
const UNSCOPED_ALLOWLIST: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(CORE_UNSCOPED_ALLOWLIST).map(([key, why]) => [webRelative(kitFile(key)), why])
  ),
  ...Object.assign({}, ...serverPlugins.map(p => p.unscopedAllowlist ?? {})),
}

/** Anything in an enclosing statement that shows the query knows about a tenant. */
const SCOPED = /tenantId|tenant_id|tenantIdOf|withTenantScope|TENANT_ID/

/** Table export name → true, for every table carrying a `tenant_id` column. */
function tenantTableNames(): Set<string> {
  const names = new Set<string>()
  for (const [exportName, value] of Object.entries(schema)) {
    if (!(value instanceof PgTable)) continue
    if (getTableConfig(value).columns.some(c => c.name === 'tenant_id')) names.add(exportName)
  }
  return names
}

interface Finding {
  file: string
  table: string
  line: number
}

/** Every drizzle query on a tenant table whose enclosing statement never mentions the tenant. */
function unscopedQueries(tables: Set<string>, root: string = WEB_ROOT): Finding[] {
  return tenantQueries(tables, root)
    .filter(f => !f.scoped)
    .map(({ file, table, line }) => ({ file, table, line }))
}

/** Every drizzle query on a tenant table, each with whether its enclosing function names a tenant. */
function tenantQueries(
  tables: Set<string>,
  root: string = WEB_ROOT
): Array<Finding & { scoped: boolean }> {
  const found: Array<Finding & { scoped: boolean }> = []
  for (const rel of sourceFiles(root)) {
    const text = readFileSync(path.join(root, rel), 'utf8')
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
function queriedTable(node: ts.Node, tables: Set<string>): string | null {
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

describe('cross-tenant query allow-list', () => {
  const tables = tenantTableNames()

  it('finds the tenant tables from the schema, not a hand-kept list', () => {
    expect(tables.size).toBeGreaterThan(10)
    expect(tables).toContain('activityEvents')
    expect(tables).toContain('files')
    // `users` is global — a person belongs to many tenants — so it must NOT be in here.
    expect(tables).not.toContain('users')
  })

  it('examines the tenant queries of the app and of every kit package', () => {
    // A scan that lost a package after a move would pass with its queries out of sight. 529
    // queries on a tenant table in 110 files, 97 of them in kit packages, when this floor was set.
    const queries = tenantQueries(tables)
    expect(queries.length).toBeGreaterThan(300)
    for (const id of ['kit-core', 'kit-ai', 'kit-agents', 'kit-mcp']) {
      expect(
        queries.filter(q => q.file.startsWith(`../../packages/${id}/src/`)).length,
        id
      ).toBeGreaterThan(5)
    }
  })

  it('reads real source: every allow-listed file exists and every path is relative to apps/web', () => {
    const all = new Set(sourceFiles())
    expect(all.size).toBeGreaterThan(50)
    for (const file of Object.keys(UNSCOPED_ALLOWLIST)) {
      expect(all.has(file), `${file} (allow-listed) is a source file`).toBe(true)
    }
  })

  it('only the allow-listed files query a tenant table without naming the tenant', () => {
    const findings = unscopedQueries(tables)
    const offenders = [...new Set(findings.map(f => f.file))].sort()
    const allowed = Object.keys(UNSCOPED_ALLOWLIST).sort()

    // The message is the point of this test: it has to say what to do about a new entry.
    const detail = findings
      .filter(f => !(f.file in UNSCOPED_ALLOWLIST))
      .map(f => `  ${f.file}:${f.line} queries ${f.table} with no tenant predicate`)
      .join('\n')
    expect(
      offenders.filter(f => !(f in UNSCOPED_ALLOWLIST)),
      `A query on a tenant table must filter by tenantId from the auth context.\n${detail}\n` +
        'If it is genuinely cross-tenant, that is a design decision: add the file to ' +
        'CORE_UNSCOPED_ALLOWLIST in this test (or, in a plugin, to its own ' +
        'ServerPlugin.unscopedAllowlist) WITH A REASON, and say so in the PR.'
    ).toEqual([])

    // The other direction: an entry that no longer needs to be here is removed, so the list
    // stays a true statement about the code rather than a historical one.
    expect(
      allowed.filter(f => !offenders.includes(f)),
      'These files no longer query a tenant table unscoped — drop them from the allow-list.'
    ).toEqual([])
  })
})

describe('the scan reaches a query that moved into a workspace package', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unscoped-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }

  it('finds an unscoped query in packages/kit-*/src and passes a scoped one', () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    write(
      'apps/web/src/scoped.ts',
      'export const f = (db: any, tenantId: string) => db.select().from(activityEvents).where(tenantId)\n'
    )
    write(
      'packages/kit-core/src/activity.ts',
      'export const all = (db: any) => db.select().from(activityEvents)\n'
    )
    write(
      'packages/plugin-orders/src/rows.ts',
      'export const rows = (db: any, tenantId: string) => db.query.activityEvents.findMany(tenantId)\n'
    )
    const findings = unscopedQueries(new Set(['activityEvents']), path.join(root, 'apps/web'))
    expect(findings).toEqual([
      { file: '../../packages/kit-core/src/activity.ts', table: 'activityEvents', line: 1 },
    ])
  })
})
