/**
 * Kit-only: THIS checkout's two tomls and its test compose file parse with the dependency-free
 * readers the kit's scripts use (`scripts/lib/toml-lite.mjs` for `page-identity.mjs`,
 * `scripts/lib/yaml-lite.mjs` for `test-plan.mjs`). A copy's files are the app's to change, so the
 * readers' own tests (`tests/kit-only/lite-parsers.test.ts`) use inline documents.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { parseToml } from '../../../../scripts/lib/toml-lite.mjs'
import { parseYaml } from '../../../../scripts/lib/yaml-lite.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

it('parses both of the app tomls', () => {
  for (const f of ['wrangler.toml', 'wrangler.staging.toml']) {
    const doc = parseToml(readFileSync(path.join(REPO_ROOT, 'apps/web', f), 'utf8'))
    expect(doc.main).toBe('src/worker.ts')
  }
})

it('parses the test compose file', () => {
  const doc = parseYaml(
    readFileSync(path.join(REPO_ROOT, 'apps/web/docker-compose.test.yml'), 'utf8')
  )
  expect(Object.keys(doc.services ?? {})).toContain('postgres-test')
})
