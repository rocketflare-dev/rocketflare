/**
 * Kit-only: `KIT_ROOT_NAMES` (`packages/kit-tools/src/plugins/internal/units.mjs`), the names a
 * domain may not take, keeps step with the kit's own tree: every top-level entry of a domain root
 * is the app list, an example domain or a kit module. A copy's roots also hold its own code (the
 * replant puts it under `apps/web/src/<slug>/`), so this claim is true of the kit repository only.
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import {
  appDomainIds,
  DOMAIN_ROOTS,
  KIT_ROOT_NAMES,
} from '@rocketflare/kit-tools/plugins/internal/units'
import { expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

it('names every top-level module of a domain root in KIT_ROOT_NAMES', () => {
  const domains = new Set(appDomainIds(REPO_ROOT))
  const stray: string[] = []
  for (const root of DOMAIN_ROOTS) {
    for (const entry of readdirSync(path.join(REPO_ROOT, root))) {
      const stem = entry.replace(/\.(tsx?|mts|d\.ts)$/, '')
      if (stem === 'app' || domains.has(stem) || KIT_ROOT_NAMES.includes(stem)) continue
      stray.push(`${root}${entry}`)
    }
  }
  expect(stray).toEqual([])
})
