#!/usr/bin/env node
/**
 * `pnpm design:lint [path…] [--json]` — the UI lint (`src/design/ui-lint.mjs`) over the UI tree:
 * `apps/web/src/ui/**`, every plugin's `apps/web/src/plugins/<id>/ui/**`, every app domain's
 * `apps/web/src/<id>/ui/**`, and the UI of every workspace package (`packages/kit-ui/src/**`, a
 * plugin package's `src/ui/**`; `lib/source-roots.mjs`), or only the paths given. Bans are failures (exit 1); reflexes print as notes and never fail.
 *
 * The rules and their reasons are `.claude/rules/kit/ui.md` "Visual quality". Silence one finding with
 * `// ui-allow <rule>: <reason>` on the line above it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  formatFinding,
  isUiPath,
  lintSource,
  splitFindings,
  UI_ROOTS,
} from '../src/design/ui-lint.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

function walk(dir, out) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/**
 * The files the lint reads under `root`: every UI path under `UI_ROOTS` (`isUiPath`), or, when
 * paths are given, every TSX/TS/JSX/CSS file under them. Repo-relative and sorted.
 */
export function lintedFiles(root, args = []) {
  const roots = (args.length > 0 ? args : UI_ROOTS).map(p => path.resolve(root, p))
  return roots
    .flatMap(p => (existsSync(p) && statSync(p).isDirectory() ? walk(p, []) : [p]))
    .map(p => path.relative(root, p).replaceAll('\\', '/'))
    .filter(rel => (args.length > 0 ? /\.(tsx|ts|jsx|css)$/.test(rel) : isUiPath(rel)))
    .sort()
}

/** Every ban and reflex in `files` (repo-relative, under `root`). */
export function lintFiles(root, files) {
  return splitFindings(
    files.flatMap(rel =>
      existsSync(path.join(root, rel))
        ? lintSource(readFileSync(path.join(root, rel), 'utf8'), rel)
        : []
    )
  )
}

function main(argv) {
  const json = argv.includes('--json')
  const args = argv.filter(a => a !== '--json')
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write('usage: pnpm design:lint [path…] [--json]\n')
    return 0
  }
  const files = lintedFiles(ROOT, args)
  const { bans, reflexes } = lintFiles(ROOT, files)
  if (json) {
    process.stdout.write(`${JSON.stringify({ files: files.length, bans, reflexes }, null, 2)}\n`)
    return bans.length > 0 ? 1 : 0
  }
  for (const f of bans) process.stdout.write(`ban     ${formatFinding(f)}\n`)
  for (const f of reflexes) process.stdout.write(`reflex  ${formatFinding(f)}\n`)
  process.stdout.write(
    `design:lint: ${files.length} file(s), ${bans.length} ban(s), ${reflexes.length} reflex note(s)` +
      (reflexes.length > 0
        ? ' — reflexes are questions, not failures: does the brief earn it?'
        : '') +
      '\n'
  )
  return bans.length > 0 ? 1 : 0
}

// Run as a command; imported (by its test), it only exports.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
