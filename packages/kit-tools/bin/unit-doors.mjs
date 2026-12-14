#!/usr/bin/env node
/**
 * Write the functions each unit publishes to the others, for the unit inventory:
 * `apps/web/src/units/public-functions.json`.
 *
 *     node packages/kit-tools/bin/unit-doors.mjs            write the file
 *     node packages/kit-tools/bin/unit-doors.mjs --check    exit 2 if it is out of date, write nothing
 *
 * Every `definePublic(...)` export of a domain's `public.ts` or a plugin's server entry, and the
 * units whose code imports it — read from source by the boundary check's own parser
 * (`publicFunctions` in `packages/kit-tools/src/plugins/internal/units.mjs`), because a Worker cannot read its source and a
 * bundled module does not know the names it was exported under. The inventory
 * (`GET /api/agents/inventory`) serves this file; `packages/kit-testkit/checks/config/units.test.ts` fails when
 * it no longer matches the source, naming this command. Run it after changing a `public.ts`, an
 * import of one, or the installed plugins, and commit what it writes.
 *
 * Exit codes: 0 ok · 1 error · 2 out of date (`--check`).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicFunctionsJson, UNIT_DOORS_FILE } from '../src/plugins/internal/units.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const target = path.join(REPO_ROOT, UNIT_DOORS_FILE)

try {
  const next = publicFunctionsJson(REPO_ROOT)
  const current = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (process.argv.includes('--check')) {
    if (current === next) process.exit(0)
    console.error(
      `${UNIT_DOORS_FILE} is out of date — run: node packages/kit-tools/bin/unit-doors.mjs`
    )
    process.exit(2)
  }
  if (current !== next) writeFileSync(target, next)
  console.log(current === next ? `${UNIT_DOORS_FILE} is up to date` : `wrote ${UNIT_DOORS_FILE}`)
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
}
