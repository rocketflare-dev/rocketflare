/**
 * An app with an external role (`external: true`) says, wherever it reads its members, whether
 * outside people count: `staffOnly` or `isExternalRole` (`@rocketflare/kit-sdk/auth`) in a query,
 * `kind: 'staff'` in a page's list, or an entry in `apps/web/src/kit-checks.ts`,
 * `everyMemberQueries`, a path relative to `apps/web` → why everybody is meant. The scanner and its
 * limits are kit-tools' (`checks/staff-queries`).
 *
 * A kit check (the always tier), and harm: a partner or a customer picked, mentioned or mailed as a
 * colleague is told what the organisation keeps to itself. An app with no external role is asked
 * nothing.
 */
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { externalRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  memberLists,
  memberQueries,
  staffQueryProblems,
} from '@rocketflare/kit-tools/checks/staff-queries'
import { describe, expect, it } from 'vitest'
import { kitCheckInput } from '../../src/fixtures/kit-checks'
import { sourceFiles, WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'
import { scanTimeout } from '../../src/setup/latency'

const FILES = sourceFiles()

describe('queries on the members', () => {
  it(
    'say whether outside people count, in an app that has some',
    async () => {
      const { kit } = await loadTestApp()
      const problems = staffQueryProblems({
        external: externalRoles(roleMatrixOf(kit.units)),
        queries: () => memberQueries(FILES, WEB_ROOT),
        lists: () => memberLists(FILES, WEB_ROOT),
        everybody: await kitCheckInput('everyMemberQueries'),
      })
      expect(problems).toEqual([])
    },
    scanTimeout(FILES.length, process.env)
  )
})
