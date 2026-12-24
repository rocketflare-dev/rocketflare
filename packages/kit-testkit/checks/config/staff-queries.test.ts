/**
 * An app with an external role (`external: true`) says, wherever it reads its members, whether
 * outside people count: `staffOnly(ctx)` or `isExternalRole` (`@rocketflare/kit-sdk/auth`), or an
 * entry in `apps/web/src/kit-checks.ts`, `everyMemberQueries`, a path relative to `apps/web` → why
 * everybody is meant. The scanner and its limits are kit-tools' (`checks/staff-queries`).
 *
 * A kit check (the always tier), and an opinion: only the app knows whom a query should name, so it
 * is a `⚠ [kit-check] staff-queries` line. An app with no external role is asked nothing.
 */
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { externalRoles } from '@rocketflare/kit-core/permissions/roles'
import { memberQueries } from '@rocketflare/kit-tools/checks/staff-queries'
import { describe, expect, it } from 'vitest'
import { kitCheckInput, kitChoice, unusedEntries } from '../../src/fixtures/kit-checks'
import { sourceFiles, WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'
import { scanTimeout } from '../../src/setup/latency'

const FILES = sourceFiles()

describe('queries on the members', () => {
  it(
    'say whether outside people count, in an app that has some',
    async () => {
      const { kit } = await loadTestApp()
      const external = externalRoles(roleMatrixOf(kit.units))
      const own = await kitCheckInput('everyMemberQueries')
      const found = external.length === 0 ? [] : memberQueries(FILES, WEB_ROOT)
      expect(
        kitChoice(
          'staff-queries',
          [
            ...found
              .filter(q => !(q.file in own))
              .map(
                q => `${q.file}:${q.line} reads tenant_users, where ${external.join(', ')} are too`
              ),
            ...unusedEntries(
              own,
              found.map(q => q.file)
            ).map(f => `kit-checks.ts everyMemberQueries: ${f} has no such query now, drop it`),
          ],
          'Add staffOnly(ctx) (@rocketflare/kit-sdk/auth) to a query that means colleagues; list a file that means everybody in apps/web/src/kit-checks.ts under `everyMemberQueries`, with why.'
        )
      ).toEqual([])
    },
    scanTimeout(FILES.length, process.env)
  )
})
