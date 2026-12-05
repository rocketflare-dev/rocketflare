/**
 * Kit-only: THIS checkout's two tomls and its test compose file parse with the dependency-free
 * readers the kit's scripts use (`packages/kit-tools/src/repository/internal/toml-lite.mjs` for `page-identity.mjs`,
 * `packages/kit-tools/src/repository/yaml-lite.mjs` for `test-plan.mjs`), and the compose file
 * publishes the kit's default test ports. A copy's files are the app's to change, so the
 * readers' own tests (`packages/kit-tools/tests/config/lite-parsers.test.ts`) use inline documents.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import {
  DEFAULT_TEST_PORTS,
  envTestDatabasePort,
  testPorts,
} from '../../../../packages/kit-tools/src/gate/internal/test-plan.mjs'
import { parseToml } from '../../../../packages/kit-tools/src/repository/internal/toml-lite.mjs'
import { parseYaml } from '../../../../packages/kit-tools/src/repository/yaml-lite.mjs'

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

it("publishes the test ports the plan falls back to, and .env.test names the kit's", () => {
  // A copy may move its ports; kit-tools' gate test holds only that its two files agree.
  const compose = readFileSync(path.join(REPO_ROOT, 'apps/web/docker-compose.test.yml'), 'utf8')
  const envTest = readFileSync(path.join(REPO_ROOT, 'apps/web/.env.test'), 'utf8')
  expect(testPorts(compose)).toEqual(DEFAULT_TEST_PORTS)
  expect(envTestDatabasePort(envTest)).toBe(DEFAULT_TEST_PORTS.postgres)
})

it('lets both Neon proxies reuse TIME_WAIT ports for their control-plane connections', () => {
  // Without it the whole suite under neon exhausts the proxy's ephemeral ports in about a minute
  // and every query answers "Control plane request failed" (docker-compose.test.yml says why).
  for (const [file, service] of [
    ['docker-compose.test.yml', 'neon-proxy-test'],
    ['docker-compose.dev.yml', 'neon-proxy-dev'],
  ]) {
    const doc = parseYaml(readFileSync(path.join(REPO_ROOT, 'apps/web', file), 'utf8'))
    expect(doc.services?.[service]?.sysctls, file).toEqual({ 'net.ipv4.tcp_tw_reuse': '1' })
  }
})
