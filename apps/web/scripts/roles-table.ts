/**
 * Write the app's role matrix as a table: `docs/roles-table.md`.
 *
 *     pnpm web roles:table            write the file
 *     pnpm web roles:table --check    exit 2 if it is out of date, write nothing
 *
 * The table is `rolesTable(kit.roles)` (`src/permissions/roles-table.ts`): every role with its
 * properties, every core subject against every role. `packages/kit-testkit/checks/config/roles-table.test.ts` fails when
 * the committed file no longer matches the matrix, naming this command. Run it after changing a
 * cell, a property or a role (`src/kit.ts`, `APP_ROLES`), and commit what it writes.
 *
 * Exit codes: 0 ok · 1 error · 2 out of date (`--check`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROLES_TABLE_FILE, rolesTable } from '@rocketflare/kit-core/permissions/roles-table'
import { kit } from '@/kit'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const target = path.join(REPO_ROOT, ROLES_TABLE_FILE)

try {
  const next = rolesTable(kit.roles)
  const current = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (process.argv.includes('--check')) {
    if (current === next) process.exit(0)
    console.error(`${ROLES_TABLE_FILE} is out of date — run: pnpm web roles:table`)
    process.exit(2)
  }
  if (current !== next) writeFileSync(target, next)
  console.log(current === next ? `${ROLES_TABLE_FILE} is up to date` : `wrote ${ROLES_TABLE_FILE}`)
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
