#!/usr/bin/env node
/**
 * Scaffold an integration.
 *
 *     pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>]
 *
 * Writes a `defineIntegration` (hosts, auth, health, a read tool and an approval-gated write tool),
 * its test, and, for OAuth, the operator's secret names in the shared contract and
 * `apps/web/.dev.vars.example`. Never overwrites a file. The plan is `src/integrations/new-integration.mjs`.
 *
 * Exit codes: 0 ok · 1 error.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { planIntegration, ScaffoldError, writePlan } from '../src/integrations/new-integration.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const exists = rel => fs.existsSync(path.join(REPO_ROOT, rel))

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
      'Usage: pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>]'
    )
  }
  const option = name => {
    const i = rest.indexOf(name)
    return i === -1 ? undefined : rest[i + 1]
  }
  const unit = option('--in') ?? onlyDomain()
  if (!unit) {
    throw new ScaffoldError('Which domain or plugin owns it? Add --in <domain|plugin>.')
  }
  const plan = planIntegration({ id, auth: option('--auth') ?? 'apikey', unit, exists })
  const written = writePlan(plan, REPO_ROOT, fs)
  console.log(
    `Wrote:\n${written.map(f => `  ${f}`).join('\n')}\n\nNext:\n${plan.notes.map(n => `  - ${n}`).join('\n')}`
  )
  console.log(
    '  - Replace the TODOs (hosts, URLs, scopes, the words people read), then `pnpm test config <the test>`.'
  )
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ScaffoldError ? error.message : error)
  process.exit(1)
}
