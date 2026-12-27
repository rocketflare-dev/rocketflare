#!/usr/bin/env node
/**
 * Scaffold an integration.
 *
 *     pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain]
 *                          [--title <name>] [--host <api host>] [--login-host <oauth host>]
 *
 * Writes a `defineIntegration` (logo, permission sentences, hosts, auth, health, a tool that reads and
 * one that changes something, each behind a permission), its test, and, for OAuth, the operator's
 * secret names in the unit's contracts and `apps/web/.dev.vars.example`. With `--new-domain` the domain `--in` names (default: the id) is
 * created too, with its line in `apps/web/src/app.ts` and `packages/shared/src/app.ts`. The new
 * TypeScript is formatted with biome. Never overwrites a file. The plan is `src/integrations/new-integration.mjs`.
 *
 * Exit codes: 0 ok · 1 error.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatWritten,
  planIntegration,
  ScaffoldError,
  writePlan,
} from '../src/integrations/new-integration.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const exists = rel => fs.existsSync(path.join(REPO_ROOT, rel))
const read = rel => (exists(rel) ? fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8') : null)

/** The one domain the app has, when `--in` is left out. */
function onlyDomain() {
  const base = path.join(REPO_ROOT, 'apps/web/src')
  const found = fs
    .readdirSync(base, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .filter(e => {
      const index = path.join(base, e.name, 'index.ts')
      return fs.existsSync(index) && /defineDomain\(/.test(fs.readFileSync(index, 'utf8'))
    })
    .map(e => e.name)
  return found.length === 1 ? found[0] : null
}

function main(argv) {
  const [command, id, ...rest] = argv
  if (command !== 'new' || !id) {
    throw new ScaffoldError(
      'Usage: pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain] [--title <name>] [--host <host>] [--login-host <host>]'
    )
  }
  const option = name => {
    const i = rest.indexOf(name)
    return i === -1 ? undefined : rest[i + 1]
  }
  const newDomain = rest.includes('--new-domain')
  const unit = option('--in') ?? (newDomain ? id.replace(/_/g, '-') : onlyDomain())
  if (!unit) {
    throw new ScaffoldError(
      'Which domain or plugin owns it? Add --in <domain|plugin>, or --new-domain to create one.'
    )
  }
  const plan = planIntegration({
    id,
    auth: option('--auth') ?? 'apikey',
    unit,
    exists,
    read,
    newDomain,
    title: option('--title'),
    host: option('--host'),
    loginHost: option('--login-host'),
  })
  const written = writePlan(plan, REPO_ROOT, fs)
  const skipped = formatWritten(written, { cwd: REPO_ROOT, run: execFileSync })
  if (skipped) console.error(skipped)
  console.log(
    `Wrote:\n${written.map(f => `  ${f}`).join('\n')}\n\nNext:\n${plan.notes.map(n => `  - ${n}`).join('\n')}`
  )
  console.log(
    '  - Replace the TODOs (logo, hosts, URLs, scopes, the words people read), then `pnpm test config <the test>`.'
  )
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ScaffoldError ? error.message : error)
  process.exit(1)
}
