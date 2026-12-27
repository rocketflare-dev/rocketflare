#!/usr/bin/env node
/**
 * Scaffold an integration.
 *
 *     pnpm integration new <id> [--auth apikey|oauth2] [--in <domain|plugin>] [--new-domain|--new-plugin]
 *                          [--title <name>] [--host <api host>] [--login-host <oauth host>]
 *
 * Writes a `defineIntegration` (logo, permission sentences, hosts, auth, health, a tool that reads and
 * one that changes something, each behind a permission), its test, and, for OAuth, the operator's
 * secret names in the unit's contracts and `apps/web/.dev.vars.example`. With `--new-domain` the domain `--in` names (default: the id) is
 * created too, with its line in `apps/web/src/app.ts` and `packages/shared/src/app.ts`; with
 * `--new-plugin` the package of a plugin of the app's own is. The new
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

const USAGE = `usage: pnpm integration new <id> [options]

  --auth apikey|oauth2     how people connect it (apikey)
  --in <domain|plugin>     whose it is (the app's one domain)
  --new-domain             create that domain, named as --in or as the integration
  --new-plugin             create that plugin, as a package of this app's own
  --title <name>           the name people read
  --host <host>            the vendor's API host
  --login-host <host>      its sign-in host, for oauth2`

function main(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }
  const [command, id, ...rest] = argv
  if (command !== 'new' || !id || id.startsWith('-')) throw new ScaffoldError(USAGE)
  const option = name => {
    const i = rest.indexOf(name)
    return i === -1 ? undefined : rest[i + 1]
  }
  const newDomain = rest.includes('--new-domain')
  const newPlugin = rest.includes('--new-plugin')
  const unit = option('--in') ?? (newDomain || newPlugin ? id.replace(/_/g, '-') : onlyDomain())
  if (!unit) {
    throw new ScaffoldError(
      'Which domain or plugin owns it? Add --in <domain|plugin>, or --new-domain or --new-plugin to create one.'
    )
  }
  const plan = planIntegration({
    id,
    auth: option('--auth') ?? 'apikey',
    unit,
    exists,
    read,
    newDomain,
    newPlugin,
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
