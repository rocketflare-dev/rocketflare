/**
 * The app's role matrix as a committed table (`docs/roles-table.md`, kit-core's `rolesTable`): the
 * committed file is the matrix the app composes now, so a change to who may do what shows up in
 * review as a diff of the table. How a cell renders is kit-core's test
 * (`packages/kit-core/tests/config/roles-table.test.ts`).
 *
 * A kit check (the always tier), and an opinion: a stale table is a review aid gone stale, not a
 * hole, so in an app it is a `⚠ [kit-check] roles-table` line; the kit fails on it.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { roleMatrixOf } from '@rocketflare/kit-core/permissions/internal/abilities'
import { ROLES_TABLE_FILE, rolesTable } from '@rocketflare/kit-core/permissions/roles-table'
import { describe, expect, it } from 'vitest'
import { kitChoice } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { loadTestApp } from '../../src/fixtures/test-app'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

describe('the roles table', () => {
  it("the committed table is the app's matrix (else run `pnpm web roles:table` and commit it)", async () => {
    const file = path.join(REPO_ROOT, ROLES_TABLE_FILE)
    const committed = existsSync(file) ? readFileSync(file, 'utf8') : null
    const now = rolesTable(roleMatrixOf((await loadTestApp()).kit.units))
    expect(
      kitChoice(
        'roles-table',
        committed === now
          ? []
          : [
              `${ROLES_TABLE_FILE} is ${committed === null ? 'missing' : 'stale'}: run pnpm web roles:table`,
            ]
      )
    ).toEqual([])
  })
})
