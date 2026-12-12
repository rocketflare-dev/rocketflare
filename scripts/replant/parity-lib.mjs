/**
 * The replant's database parity: what a person compares before trusting the migration on a branch
 * of production data. A snapshot holds, for the `public` schema:
 * - every table's exact row count, and whether row-level security is on (and forced);
 * - for every table with a `tenant_id` column, the row count per tenant;
 * - every policy (table, name, permissive, roles, command, USING, WITH CHECK);
 * - every privilege granted on a table, view or sequence, and the default privileges;
 * - the roles all of those name, with the attributes that matter to RLS.
 * Two snapshots are equal, or the difference is listed line by line. Column changes are not
 * compared (an additive migration adds columns by design); `drizzle`'s own bookkeeping schema is
 * not read.
 *
 * Read-only by construction: the whole snapshot is taken in ONE transaction opened
 * `READ ONLY, ISOLATION LEVEL REPEATABLE READ`, so Postgres refuses any write and every count is
 * from the same moment.
 */

/** @typedef {(text: string, params?: unknown[]) => Promise<any[]>} Query */

/**
 * @typedef {{
 *   tables: Record<string, { rows: number, rls: boolean, force: boolean }>,
 *   tenants: Record<string, Record<string, number>>,
 *   policies: string[],
 *   grants: string[],
 *   defaults: string[],
 *   roles: string[],
 * }} ParitySnapshot
 */

/** A role's name as an identifier would print it, for counts in SQL built here. */
function quoteIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`
}

/**
 * The snapshot, through `transaction` (a ScriptSql's: `BEGIN` … `COMMIT` on one connection).
 * @param {(fn: (query: Query) => Promise<void>) => Promise<void>} transaction
 * @returns {Promise<ParitySnapshot>}
 */
export async function collectParity(transaction) {
  /** @type {ParitySnapshot} */
  const out = { tables: {}, tenants: {}, policies: [], grants: [], defaults: [], roles: [] }
  await transaction(async query => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    const tables = await query(
      `SELECT c.relname::text AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
              EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                        AND a.attname = 'tenant_id' AND NOT a.attisdropped) AS tenanted
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       ORDER BY c.relname`
    )
    for (const t of tables) {
      const table = `public.${quoteIdent(t.name)}`
      const [counted] = await query(`SELECT count(*)::bigint::text AS n FROM ${table}`)
      out.tables[t.name] = { rows: Number(counted?.n ?? 0), rls: t.rls, force: t.force }
      if (t.tenanted) {
        const per = await query(
          `SELECT coalesce(tenant_id::text, '(none)') AS tenant, count(*)::bigint::text AS n
           FROM ${table} GROUP BY 1 ORDER BY 1`
        )
        out.tenants[t.name] = Object.fromEntries(per.map(r => [r.tenant, Number(r.n)]))
      }
    }
    const policies = await query(
      `SELECT tablename::text AS t, policyname::text AS p, permissive::text AS perm,
              array_to_string(ARRAY(SELECT unnest(roles)::text ORDER BY 1), ',') AS roles,
              cmd::text AS cmd, coalesce(qual, '') AS qual, coalesce(with_check, '') AS chk
       FROM pg_policies WHERE schemaname = 'public' ORDER BY 1, 2`
    )
    out.policies = policies.map(
      p => `${p.t}.${p.p} ${p.perm} ${p.cmd} TO ${p.roles} USING (${p.qual}) WITH CHECK (${p.chk})`
    )
    const grants = await query(
      `SELECT c.relname::text AS t,
              CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS who,
              a.privilege_type::text AS priv
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace,
            -- A NULL ACL is the owner's implicit default (what pg_restore leaves on an owner-only
            -- table): read as that default, so a later explicit REVOKE that materialises it is no
            -- difference.
            aclexplode(coalesce(c.relacl, acldefault(
              CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
       ORDER BY 1, 2, 3`
    )
    out.grants = grants.map(g => `${g.who} ${g.priv} ON ${g.t}`)
    const defaults = await query(
      `SELECT pg_get_userbyid(d.defaclrole)::text AS owner, d.defaclobjtype::text AS kind,
              CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS who,
              a.privilege_type::text AS priv
       FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace,
            aclexplode(d.defaclacl) a
       WHERE n.nspname = 'public' OR d.defaclnamespace = 0
       ORDER BY 1, 2, 3, 4`
    )
    out.defaults = defaults.map(d => `FOR ${d.owner} ON ${d.kind} TO ${d.who} ${d.priv}`)
    const named = new Set()
    for (const p of policies) for (const r of p.roles.split(',')) if (r) named.add(r)
    for (const g of grants) named.add(g.who)
    for (const d of defaults) named.add(d.who).add(d.owner)
    named.delete('PUBLIC')
    named.delete('public')
    const roles = await query(
      `SELECT rolname::text AS name, rolsuper, rolbypassrls, rolcanlogin, rolcreaterole, rolcreatedb
       FROM pg_roles WHERE rolname = ANY ($1::text[]) ORDER BY 1`,
      [[...named]]
    )
    out.roles = roles.map(
      r =>
        `${r.name}${r.rolsuper ? ' SUPERUSER' : ''}${r.rolbypassrls ? ' BYPASSRLS' : ''}` +
        `${r.rolcanlogin ? ' LOGIN' : ''}${r.rolcreaterole ? ' CREATEROLE' : ''}${r.rolcreatedb ? ' CREATEDB' : ''}`
    )
  })
  return out
}

/** `text` with each whole role name in `map` replaced (a renamed role compares as its new name). */
function mapRoles(text, map) {
  let out = text
  for (const [from, to] of Object.entries(map)) {
    out = out.replace(new RegExp(`(^|[^A-Za-z0-9_$])${from}(?=$|[^A-Za-z0-9_$])`, 'g'), `$1${to}`)
  }
  return out
}

/**
 * The tables a migration renames (`ALTER TABLE [IF EXISTS] ["schema".]"old" RENAME TO "new"`), as
 * `{ old: new }`: drizzle-kit's answer when a 0.x table moves to a plugin's name with its rows.
 */
export function tablesRenamedBy(sql) {
  const out = {}
  const name = '(?:"?[A-Za-z_][\\w$]*"?\\.)?"?([A-Za-z_][\\w$]*)"?'
  const re = new RegExp(
    `ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${name}\\s+RENAME\\s+TO\\s+${name}`,
    'gi'
  )
  for (const m of sql.matchAll(re)) out[/** @type {string} */ (m[1])] = /** @type {string} */ (m[2])
  return out
}

/**
 * `snapshot` with each table `renames` names (`{ old: new }`) read under its new name: its counts,
 * its tenants, the table of each policy and grant. A policy on a renamed table is compared without
 * its own name (`<table>.*`): the plugin's migration names it its way, and what it allows is what
 * must be equal.
 * @param {ParitySnapshot} snapshot
 * @param {Record<string, string>} renames
 * @returns {ParitySnapshot}
 */
export function renameTables(snapshot, renames) {
  const to = t => renames[t] ?? t
  const renamed = new Set(Object.values(renames))
  const keyed = rec => Object.fromEntries(Object.entries(rec).map(([k, v]) => [to(k), v]))
  return {
    ...snapshot,
    tables: keyed(snapshot.tables),
    tenants: keyed(snapshot.tenants),
    policies: snapshot.policies.map(line => {
      const m = /^([^.\s]+)\.(\S+)( .*)$/.exec(line)
      if (!m) return line
      const table = to(/** @type {string} */ (m[1]))
      return renamed.has(table) ? `${table}.*${m[3]}` : `${table}.${m[2]}${m[3]}`
    }),
    grants: snapshot.grants.map(line => {
      const m = / ON (\S+)$/.exec(line)
      return m ? `${line.slice(0, m.index)} ON ${to(/** @type {string} */ (m[1]))}` : line
    }),
  }
}

/** The tables a migration's SQL creates (`CREATE TABLE [IF NOT EXISTS] ["schema".]"name"`). */
export function tablesCreatedBy(sql) {
  const names = new Set()
  const re =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?[A-Za-z_][\w$]*"?\.)?"?([A-Za-z_][\w$]*)"?/gi
  for (const m of sql.matchAll(re)) names.add(/** @type {string} */ (m[1]))
  return names
}

/**
 * The differences between two snapshots, one line each; empty when they are equal. `roleMap`
 * (`{ old: new }`) reads the BEFORE snapshot's role names as the new ones, for a rename.
 * @param {ParitySnapshot} before
 * @param {ParitySnapshot} after
 * @param {{ roleMap?: Record<string, string> }} [options]
 */
export function diffParity(before, after, options = {}) {
  return compareParity(before, after, options).differences
}

/**
 * `diffParity` that also knows what the replant's own migration adds: `added` (table names it
 * creates) lets a table that is only after WITH NO ROWS, and the policies and grants on it that
 * are only after, through as `added` lines instead of differences. Everything else, rows in such a
 * table and anything only before, is still a difference.
 * @param {ParitySnapshot} before
 * @param {ParitySnapshot} after
 * `renames` (`{ old: new }`, a table the migration renamed) reads the BEFORE snapshot's table as
 * the new name (`renameTables`) before anything is compared.
 * @param {{ roleMap?: Record<string, string>, added?: Set<string>, renames?: Record<string, string> }} [options]
 * @returns {{ differences: string[], added: string[] }}
 */
export function compareParity(rawBefore, rawAfter, options = {}) {
  const renames = options.renames ?? {}
  const before = renameTables(rawBefore, renames)
  // After the migration a renamed table has its new name already: only its policies' own names
  // are set aside, as before's are.
  const after = renameTables(rawAfter, Object.fromEntries(Object.values(renames).map(t => [t, t])))
  const map = options.roleMap ?? {}
  const addedTables = options.added ?? new Set()
  const newTables = new Set()
  const lines = []
  const added = []
  const names = [...new Set([...Object.keys(before.tables), ...Object.keys(after.tables)])].sort()
  for (const name of names) {
    const b = before.tables[name]
    const a = after.tables[name]
    if (!a) lines.push(`table ${name}: only before (${b?.rows} rows)`)
    else if (!b) {
      if (addedTables.has(name) && a.rows === 0) {
        newTables.add(name)
        added.push(`table ${name} (0 rows)`)
      } else lines.push(`table ${name}: only after (${a.rows} rows)`)
    } else {
      if (a.rows !== b.rows) lines.push(`table ${name}: ${b.rows} rows before, ${a.rows} after`)
      if (a.rls !== b.rls)
        lines.push(
          `table ${name}: row-level security ${b.rls ? 'on' : 'off'} before, ${a.rls ? 'on' : 'off'} after`
        )
      if (a.force !== b.force)
        lines.push(`table ${name}: FORCE row-level security ${b.force} before, ${a.force} after`)
    }
  }
  const tenantTables = [
    ...new Set([...Object.keys(before.tenants), ...Object.keys(after.tenants)]),
  ].sort()
  for (const name of tenantTables) {
    const b = before.tenants[name] ?? {}
    const a = after.tenants[name] ?? {}
    for (const tenant of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
      if (b[tenant] !== a[tenant]) {
        lines.push(
          `table ${name}, tenant ${tenant}: ${b[tenant] ?? 0} rows before, ${a[tenant] ?? 0} after`
        )
      }
    }
  }
  // A policy line starts `<table>.<policy>`; a grant line ends ` ON <table>`.
  const onNewTable = (key, line) =>
    [...newTables].some(t =>
      key === 'policies' ? line.startsWith(`${t}.`) : key === 'grants' && line.endsWith(` ON ${t}`)
    )
  for (const key of /** @type {const} */ (['policies', 'grants', 'defaults', 'roles'])) {
    const b = new Set(before[key].map(line => mapRoles(line, map)))
    const a = new Set(after[key])
    const label = {
      policies: 'policy',
      grants: 'grant',
      defaults: 'default privilege',
      roles: 'role',
    }[key]
    for (const line of [...b].filter(x => !a.has(x)).sort())
      lines.push(`${label} only before: ${line}`)
    for (const line of [...a].filter(x => !b.has(x)).sort()) {
      if (onNewTable(key, line)) added.push(`${label} ${line}`)
      else lines.push(`${label} only after: ${line}`)
    }
  }
  return { differences: lines, added }
}

/** A count of what a snapshot holds, for a one-line summary. */
export function summarise(snapshot) {
  const rows = Object.values(snapshot.tables).reduce((sum, t) => sum + t.rows, 0)
  return (
    `${Object.keys(snapshot.tables).length} tables, ${rows} rows, ` +
    `${Object.keys(snapshot.tenants).length} tenant tables, ${snapshot.policies.length} policies, ` +
    `${snapshot.grants.length} grants, ${snapshot.defaults.length} default privileges, ` +
    `${snapshot.roles.length} roles`
  )
}
