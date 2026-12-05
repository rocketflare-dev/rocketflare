#!/usr/bin/env node
/**
 * The permanent refuser of a 0.x copy's `kit:upgrade` to 1.0 and later.
 *
 *   node scripts/upgrade.mjs [any flags a 0.x upgrader takes]
 *
 * A copy on the 0.x line hands every `kit:upgrade` run to the TARGET release's copy of this file
 * (since 0.44.0; `scripts/lib/replant.mjs` says how). From the replant release (1.0.0) on, that
 * target never ports: it prints the replant guide and exits 1, whatever the flags, and writes
 * nothing. A 0.52.3 copy refuses a jump to a release tag itself, before it hands over; older 0.x
 * copies, and a 0.52.3 copy aimed at a branch, reach this file. So it stays at this path, keeps
 * naming `UPGRADE_ROOT_ENV`, and imports only `scripts/lib/` (`tests/kit-only/upgrade-replant.test.ts`
 * holds all three).
 *
 * Kit-only (`.rocketflare.json` `kitOnly`): a 0.x copy reaches it in the release it fetched, never
 * in its own tree, and a copy born from 1.0 never has it. The 0.x upgrader itself lives on in the
 * 0.x releases (the last is 0.52.3); an app on 1.0 or later upgrades with kit-tools' own
 * `packages/kit-tools/bin/upgrade.mjs`.
 *
 * Exit 1, always.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { refuse, UPGRADE_ROOT_ENV } from './lib/replant.mjs'

// A handed-over run lives under the copy's `.upgrade/tool/`, so its own location is not the
// checkout: the copy's upgrader that started it names the checkout in this variable.
const root = process.env[UPGRADE_ROOT_ENV]
  ? path.resolve(process.env[UPGRADE_ROOT_ENV])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const { code, lines } = refuse({ argv: process.argv.slice(2), root })
for (const line of lines) process.stderr.write(`${line}\n`)
process.exitCode = code
