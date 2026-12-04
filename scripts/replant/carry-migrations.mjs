#!/usr/bin/env node
/**
 * `node scripts/replant/carry-migrations.mjs <replant worktree> [--apply]` (kit-only): the role
 * rewrite of the carried `apps/web/migrations/` (`./migrations-carry.mjs` says what and why). The
 * legacy role is read from the worktree's `.rocketflare.json` `replanted.legacyRole`. Without
 * `--apply` it lists what it would change and writes nothing.
 *
 * Exit 0: done (or nothing to do) · 1: refused (the name appears where it is not a role
 * reference; nothing written) · 2: a usage error, or no `replanted` record.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  readKitManifest,
  readReplanted,
} from '../../packages/kit-tools/src/upgrade/release-manifest.mjs'
import { carryMigrations } from './migrations-carry.mjs'

/** @param {string[]} argv @returns {{ code: number, lines: string[] }} */
export function carryMigrationsCommand(argv) {
  const root = argv.find(a => !a.startsWith('--'))
  const apply = argv.includes('--apply')
  if (!root || argv.some(a => a.startsWith('--') && a !== '--apply')) {
    return {
      code: 2,
      lines: ['usage: node scripts/replant/carry-migrations.mjs <replant worktree> [--apply]'],
    }
  }
  const dir = path.join(root, 'apps/web/migrations')
  if (!existsSync(dir)) return { code: 2, lines: [`✖ ${dir} does not exist`] }
  const { replanted, problems } = readReplanted(readKitManifest(root))
  if (problems.length > 0) return { code: 2, lines: problems.map(p => `✖ ${p}`) }
  if (!replanted) {
    return {
      code: 2,
      lines: [
        `✖ ${root}/.rocketflare.json has no \`replanted\` record: nothing names the legacy role`,
      ],
    }
  }
  const result = carryMigrations(dir, replanted.legacyRole, { write: apply })
  const lines = result.files.map(
    f => `• ${f.path}: ${f.replaced} × '${replanted.legacyRole}' → 'rocketflare_app'`
  )
  if (result.refused.length > 0) {
    for (const r of result.refused)
      lines.push(`✖ ${r.file}${r.line ? `:${r.line}` : ''}${r.path ? ` ${r.path}` : ''}: ${r.what}`)
    lines.push(
      'Refused: nothing was written. Each place above names the role where it is not a role reference; decide each by hand.'
    )
    return { code: 1, lines }
  }
  lines.push(
    result.replaced === 0
      ? '✔ nothing to rewrite'
      : `${apply ? '✔ rewrote' : 'would rewrite'} ${result.replaced} reference(s) in ${result.files.length} file(s)${apply ? '' : ' (run with --apply)'}`
  )
  return { code: 0, lines }
}

/** The entry point's form (`node scripts/replant.mjs carry-migrations …`): prints the lines, returns the exit code. */
export function main(argv) {
  const { code, lines } = carryMigrationsCommand(argv)
  // Asked for the usage, it is an answer, not an error.
  const asked = argv.includes('--help') || argv.includes('-h')
  for (const line of lines) (code === 0 || asked ? console.log : console.error)(line)
  return asked ? 0 : code
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { code, lines } = carryMigrationsCommand(process.argv.slice(2))
  for (const line of lines) (code === 0 ? console.log : console.error)(line)
  process.exit(code)
}
