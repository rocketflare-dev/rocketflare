/**
 * The replant's migrations carry: the app's `apps/web/migrations/` comes over whole (journal,
 * snapshots, every SQL file), replacing the fresh tree's, then its role references are rewritten
 * from the app's 0.x role to `rocketflare_app` by `carryMigrations` (`./migrations-carry.mjs`,
 * which says why). The carry stops there: `pnpm db:generate`, the superseded drops and the
 * destructive check need a database and are the database step (`docs/replant/database.md`), so
 * they are an item. Kit repository only.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { leftover } from './carry-lib.mjs'
import { carryMigrations } from './migrations-carry.mjs'

export const DIR = 'apps/web/migrations'

/**
 * `files` (the app's folder: relative path → text), `legacyRole` → `{ files, rewritten,
 * refused }`: the texts with the role rewritten, or as they were with `refused` naming each place
 * the role is named where it is not a role reference (then nothing is rewritten).
 */
export function rewriteMigrations(files, legacyRole) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rf-replant-migrations-'))
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), text)
    }
    const result = carryMigrations(dir, legacyRole, { write: true })
    if (result.refused.length) return { files, rewritten: 0, refused: result.refused }
    const out = {}
    const walk = sub => {
      for (const e of readdirSync(path.join(dir, sub), { withFileTypes: true })) {
        const rel = sub ? `${sub}/${e.name}` : e.name
        if (e.isDirectory()) walk(rel)
        else out[rel] = readFileSync(path.join(dir, rel), 'utf8')
      }
    }
    walk('')
    return { files: out, rewritten: result.replaced, refused: [] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export const seam = {
  id: 'migrations',
  title: 'the migrations folder, with its role references rewritten',
  run(ctx) {
    const prefix = `${DIR}/`
    const old = {}
    for (const p of ctx.oldPaths())
      if (p.startsWith(prefix)) old[p.slice(prefix.length)] = ctx.old(p)
    const writes = []
    const leftovers = []
    const notes = []
    for (const p of ctx.nowPaths()) {
      if (p.startsWith(prefix) && !(p.slice(prefix.length) in old))
        writes.push({ path: p, delete: true })
    }
    if (Object.keys(old).length === 0) {
      notes.push(
        `the app has no ${DIR}/: the fresh tree's kit migrations are removed and nothing carried`
      )
    }
    const r = rewriteMigrations(old, ctx.legacyRole)
    for (const [rel, text] of Object.entries(r.files)) {
      if (ctx.now(prefix + rel) !== text) writes.push({ path: prefix + rel, text, format: false })
    }
    if (r.refused.length) {
      leftovers.push(
        leftover(
          'role-refused',
          r.refused.map(x => `${prefix}${x.file}`),
          `the migrations name ${ctx.legacyRole} where it is not a role reference: carried unrewritten; decide each by hand, then run \`node scripts/replant.mjs carry-migrations <worktree> --apply\``,
          r.refused
            .map(
              x => `${x.file}${x.line ? `:${x.line}` : ''}${x.path ? ` ${x.path}` : ''}: ${x.what}`
            )
            .join('\n')
        )
      )
    } else {
      notes.push(
        `${Object.keys(old).length} file(s) carried; ${r.rewritten} role reference(s) ${ctx.legacyRole} → rocketflare_app`
      )
    }
    leftovers.push(
      leftover(
        'generate',
        [DIR],
        'the database step: `pnpm db:generate` in the worktree (against a database), then `node <workbench>/scripts/replant.mjs db-check <worktree> apps/web/migrations/<new>.sql --remove-superseded`, and commit the migration with any `.explained.json` (docs/replant/database.md)'
      )
    )
    return { writes, leftovers, notes, covers: ctx.carryIds('migrations') }
  },
}
