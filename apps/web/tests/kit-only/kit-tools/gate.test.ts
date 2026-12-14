/**
 * `pnpm gate` and `pnpm test` over this checkout's own files: the runner config the web vitest
 * runs are handed resolves from `apps/web`, the root scripts run the gate and the test runner,
 * and the test ports the compose file and `.env.test` give agree.
 *
 * Split from kit-tools' package test (`packages/kit-tools/tests/config/gate.test.ts`, which keeps
 * the step list and the test plan over inputs it writes): these read the checkout.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  envTestDatabasePort,
  testPorts,
  VITEST_CONFIG,
} from '../../../../../packages/kit-tools/src/gate/internal/test-plan.mjs'

const REPO = path.resolve(__dirname, '../../../../..')

describe('pnpm test: the always tier is collected by the kit, not by the app config', () => {
  it("hands every web vitest run the test kit's config, which is there from apps/web", () => {
    expect(
      existsSync(path.resolve(import.meta.dirname, '../../../../../apps/web', VITEST_CONFIG))
    ).toBe(true)
  })

  it('is wired: the root scripts run the gate and the test runner', () => {
    const scripts = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')).scripts
    expect(scripts.gate).toBe('node packages/kit-tools/bin/gate.mjs')
    expect(scripts.test).toBe('node packages/kit-tools/bin/test.mjs')
    // One test command: the profiles it replaced are gone, with no aliases.
    expect(scripts['test:neon']).toBeUndefined()
    expect(scripts['test:ephemeral']).toBeUndefined()
    expect(scripts['test:gate']).toBeUndefined()
    const web = JSON.parse(readFileSync(path.join(REPO, 'apps/web/package.json'), 'utf8')).scripts
    // The gate's `typecheck` step owns the typecheck; `build` does not repeat it.
    expect(web.build).not.toMatch(/typecheck/)
  })
})

describe('the test ports are read, never assumed (#178)', () => {
  // This checkout's own ports, whatever they are: a copy may move them (the kit's own :5433 /
  // :4433 are pinned kit-only, `apps/web/tests/kit-only/kit-files-parse.test.ts`).
  it("reads this checkout's compose file and .env.test, and they agree", () => {
    const compose = readFileSync(path.join(REPO, 'apps/web/docker-compose.test.yml'), 'utf8')
    const envTest = readFileSync(path.join(REPO, 'apps/web/.env.test'), 'utf8')
    const ports = testPorts(compose)
    expect(ports.postgres).toBeGreaterThan(0)
    expect(ports.proxy).toBeGreaterThan(0)
    expect(envTestDatabasePort(envTest)).toBe(ports.postgres)
  })
})
