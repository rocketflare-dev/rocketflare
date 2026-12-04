/**
 * The replant's carry of a 0.x app's `apps/web/migrations/`: the folder comes over whole, with one
 * deterministic rewrite: the app's 0.x role, `<snake>_app`, becomes `rocketflare_app` wherever the
 * migrations name it as a role, in the SQL and in drizzle-kit's snapshots. Nothing else changes:
 * not the journal, not a byte of any other statement.
 *
 * Why the history is rewritten, when an applied migration's bytes are otherwise left alone:
 * - A DATABASE THAT EXISTS never runs these files again. drizzle's migrator applies a migration
 *   only when its journal time is later than the last one recorded, and never compares the hash it
 *   stored (drizzle-orm `pg-core/dialect.js` `migrate`), so the rewrite is invisible to it. The
 *   role phase renames the role there, which moves every policy with it.
 * - A DATABASE MADE FROM NOTHING (a new environment, CI, a developer's first `db:migrate`, the
 *   scratch check of `db:generate`, every test database) runs them all, and 1.0 creates only
 *   `rocketflare_app`: an untouched `CREATE POLICY … TO "<snake>_app"` fails there with "role does
 *   not exist".
 * - The SNAPSHOTS are rewritten too, so drizzle-kit sees no difference in any policy and the
 *   replant's generated migration has no policy statement at all: an `ALTER POLICY` per tenant
 *   table would take an ACCESS EXCLUSIVE lock on each one and hold it, with every other pending
 *   migration, inside the migrator's one transaction.
 *
 * Every occurrence is found by the SQL lexer (never by a text search a comment could fool): an
 * unquoted or quoted identifier equal to the role is rewritten, inside a dollar-quoted body too;
 * the name inside a string literal (where it is data, not a role reference) or anywhere in a
 * snapshot other than a policy's `to` list is refused, and the carry writes nothing.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  KIT_APP_ROLE,
  legacyRoleProblem,
} from '../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { lex, lineOf } from './sql-lexer.mjs'

/** Does `text` name `legacy` as a whole word (not inside `shop_app_settings`)? */
function mentions(text, legacy) {
  return new RegExp(`(^|[^A-Za-z0-9_$])${legacy}($|[^A-Za-z0-9_$])`, 'i').test(text)
}

/**
 * `sql` with every role reference to `legacy` made `role`: `{ text, replaced, refused }`, where
 * `refused` lists the places the name appears that are not an identifier (a string literal),
 * by line. `bodyOffset` is internal: where a dollar-quoted body starts in the outer text.
 * @param {string} sql
 * @param {string} legacy
 * @param {string} role
 */
export function rewriteSqlRole(sql, legacy, role, outer = sql, bodyOffset = 0) {
  const edits = []
  const refused = []
  let replaced = 0
  for (const t of lex(sql)) {
    if (t.type === 'word' && t.value === legacy) {
      edits.push([t.start, t.end, role])
      replaced++
    } else if (t.type === 'ident' && t.value === legacy && t.text.startsWith('"')) {
      edits.push([t.start, t.end, `"${role}"`])
      replaced++
    } else if (t.type === 'dollar') {
      const inner = rewriteSqlRole(t.body, legacy, role, outer, bodyOffset + t.bodyStart)
      if (inner.replaced > 0) edits.push([t.bodyStart, t.bodyStart + t.body.length, inner.text])
      replaced += inner.replaced
      refused.push(...inner.refused)
    } else if ((t.type === 'string' || t.type === 'ident') && mentions(t.text, legacy)) {
      refused.push({
        line: lineOf(outer, bodyOffset + t.start),
        what: `${t.type === 'string' ? 'a string literal' : 'a Unicode-escaped identifier'} holds '${legacy}': ${t.text.slice(0, 80)}`,
      })
    }
  }
  let text = sql
  for (const [start, end, value] of edits.reverse())
    text = text.slice(0, start) + value + text.slice(end)
  return { text, replaced, refused }
}

/**
 * A drizzle-kit snapshot (parsed) with `legacy` made `role` in every policy's `to` list:
 * `{ snapshot, replaced, refused }`. Any other place the name appears is refused by its JSON path.
 * @param {any} snapshot
 */
export function rewriteSnapshotRole(snapshot, legacy, role) {
  const copy = structuredClone(snapshot)
  let replaced = 0
  const policyLists = []
  for (const table of Object.values(copy?.tables ?? {})) {
    for (const policy of Object.values(/** @type {any} */ (table)?.policies ?? {}))
      policyLists.push(policy)
  }
  for (const policy of Object.values(copy?.policies ?? {})) policyLists.push(policy)
  for (const policy of policyLists) {
    if (!Array.isArray(policy?.to)) continue
    policy.to = policy.to.map(name => {
      if (name !== legacy) return name
      replaced++
      return role
    })
  }
  const refused = []
  const walk = (value, at) => {
    if (typeof value === 'string') {
      if (mentions(value, legacy)) refused.push({ path: at, what: `holds '${legacy}'` })
    } else if (Array.isArray(value)) {
      for (const [i, v] of value.entries()) walk(v, `${at}[${i}]`)
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (mentions(k, legacy))
          refused.push({ path: `${at}.${k}`, what: `a key holds '${legacy}'` })
        walk(v, `${at}.${k}`)
      }
    }
  }
  walk(copy, '$')
  return { snapshot: copy, replaced, refused }
}

/**
 * The carry's rewrite of the migrations folder `dir` in place: every `*.sql` and every
 * `meta/*_snapshot.json`. All or nothing: with anything refused it writes nothing and returns the
 * reasons. `{ files: [{ path, replaced }], replaced, refused: [{ file, line?, path?, what }],
 * written }`. A second run finds nothing to replace and writes nothing.
 * @param {string} dir the app's `apps/web/migrations`
 * @param {string} legacy the 0.x role (`replanted.legacyRole`)
 * @param {{ write?: boolean, role?: string }} [options] `role`: the role to write (default
 *   `rocketflare_app`); tests only, a throwaway name on the shared test server
 */
export function carryMigrations(dir, legacy, options = {}) {
  const problem = legacyRoleProblem(legacy)
  if (problem) throw new Error(`The legacy role ${problem}`)
  const role = options.role ?? KIT_APP_ROLE
  const changes = []
  const refused = []
  const files = []
  const sqlFiles = readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort()
  for (const name of sqlFiles) {
    const file = path.join(dir, name)
    const before = readFileSync(file, 'utf8')
    const out = rewriteSqlRole(before, legacy, role)
    for (const r of out.refused) refused.push({ file: name, ...r })
    if (out.replaced > 0) {
      changes.push([file, out.text])
      files.push({ path: name, replaced: out.replaced })
    }
  }
  const meta = path.join(dir, 'meta')
  const snapshots = readdirSync(meta)
    .filter(f => /_snapshot\.json$/.test(f))
    .sort()
  for (const name of snapshots) {
    const file = path.join(meta, name)
    const before = readFileSync(file, 'utf8')
    const parsed = JSON.parse(before)
    const trailing = before.endsWith('\n') ? '\n' : ''
    if (`${JSON.stringify(parsed, null, 2)}${trailing}` !== before) {
      refused.push({
        file: `meta/${name}`,
        what: 'is not in the layout drizzle-kit writes, so it is not rewritten',
      })
      continue
    }
    const out = rewriteSnapshotRole(parsed, legacy, role)
    for (const r of out.refused) refused.push({ file: `meta/${name}`, ...r })
    if (out.replaced > 0) {
      changes.push([file, `${JSON.stringify(out.snapshot, null, 2)}${trailing}`])
      files.push({ path: `meta/${name}`, replaced: out.replaced })
    }
  }
  const replaced = files.reduce((sum, f) => sum + f.replaced, 0)
  const write = options.write !== false && refused.length === 0
  if (write) for (const [file, text] of changes) writeFileSync(file, text)
  return { files, replaced, refused, written: write && changes.length > 0 }
}
