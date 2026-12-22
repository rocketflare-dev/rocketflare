/**
 * `pnpm integration new` (`packages/kit-tools/src/integrations/new-integration.mjs`): the plan, and
 * the real thing: what it writes for both kinds of auth typechecks against the app, and the test it
 * writes passes without edits. Kit-only: it claims something about the kit's own generator.
 *
 * The end-to-end half writes a throw-away domain's files into the checkout, typechecks only them
 * (`tsc -p` over a temporary tsconfig) and runs only the written test (`vitest` over a temporary
 * config), then removes everything it wrote, pass or fail.
 *
 * R1 (a foundation that makes building an integration fast: the scaffold's output works as written)
 * and R3 (the scaffold's test asserts who each call ran as).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  planIntegration,
  ScaffoldError,
  writePlan,
} from '../../../../packages/kit-tools/src/integrations/new-integration.mjs'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const WEB = path.join(REPO, 'apps/web')
const UNIT = 'zz-scaffold-check'
const inMemory = (present: string[]) => (rel: string) => present.includes(rel)

describe('the plan', () => {
  it('R1: an API-key integration is the integration and its test, and nothing about OAuth', () => {
    const plan = planIntegration({
      id: 'acme',
      unit: 'billing',
      exists: inMemory(['apps/web/src/billing']),
    })
    expect(plan.files.map((f: { path: string }) => f.path)).toEqual([
      'apps/web/src/billing/integrations/acme.ts',
      'apps/web/tests/billing/config/acme-integration.test.ts',
    ])
    expect(plan.devVars).toBeNull()
    const source = plan.files[0].content
    expect(source).toContain('apiKeyAuth')
    expect(source).not.toContain('operatorApp')
    for (const part of [
      'hosts:',
      'health:',
      'list_items',
      'create_item',
      'requiresApproval: true',
    ]) {
      expect(source, part).toContain(part)
    }
  })

  it('R1: an OAuth integration also names the operator secrets, in the shared contract and the dev vars', () => {
    const plan = planIntegration({
      id: 'big-co',
      auth: 'oauth2',
      unit: 'billing',
      exists: inMemory(['apps/web/src/billing']),
    })
    const shared = plan.files.find((f: { path: string }) => f.path.startsWith('packages/shared/'))
    expect(shared?.path).toBe('packages/shared/src/billing/big-co-config.ts')
    expect(shared?.content).toContain('BIG_CO_CLIENT_ID')
    expect(shared?.content).toContain('BIG_CO_CLIENT_SECRET')
    expect(plan.devVars?.append).toContain('# BIG_CO_CLIENT_SECRET=')
    expect(plan.files[0].content).toContain("clientIdKey: 'BIG_CO_CLIENT_ID'")
  })

  it('a plugin keeps its test inside itself', () => {
    const plan = planIntegration({
      id: 'acme',
      unit: 'billing',
      exists: inMemory(['apps/web/src/plugins/billing']),
    })
    expect(plan.files[1].path).toBe(
      'apps/web/src/plugins/billing/tests/config/acme-integration.test.ts'
    )
  })

  it('refuses a bad id, an unknown auth or unit, and never overwrites a file', () => {
    const exists1 = inMemory(['apps/web/src/billing'])
    expect(() => planIntegration({ id: 'Bad Id', unit: 'billing', exists: exists1 })).toThrow(
      ScaffoldError
    )
    expect(() =>
      planIntegration({ id: 'acme', auth: 'basic', unit: 'billing', exists: exists1 })
    ).toThrow(/apikey or oauth2/)
    expect(() => planIntegration({ id: 'acme', unit: 'nowhere', exists: exists1 })).toThrow(
      /No domain or plugin/
    )
    const taken = inMemory(['apps/web/src/billing', 'apps/web/src/billing/integrations/acme.ts'])
    expect(() => planIntegration({ id: 'acme', unit: 'billing', exists: taken })).toThrow(
      /Not overwriting/
    )
  })

  it('adds the dev vars block once', () => {
    const files = new Map<string, string>([['apps/web/.dev.vars.example', '# existing\n']])
    const fake = {
      mkdirSync: () => undefined,
      writeFileSync: (p: string, c: string) => void files.set(path.relative('/r', p), c),
      existsSync: (p: string) => files.has(path.relative('/r', p)),
      readFileSync: (p: string) => files.get(path.relative('/r', p)) ?? '',
    }
    const plan = planIntegration({
      id: 'big',
      auth: 'oauth2',
      unit: 'u',
      exists: inMemory(['apps/web/src/u']),
    })
    writePlan(plan, '/r', fake as never)
    const once = files.get('apps/web/.dev.vars.example')
    expect(once).toContain('# BIG_CLIENT_ID=')
    files.delete('apps/web/src/u/integrations/big.ts')
    files.delete('apps/web/tests/u/config/big-integration.test.ts')
    files.delete('packages/shared/src/u/big-config.ts')
    writePlan(plan, '/r', fake as never)
    expect(files.get('apps/web/.dev.vars.example')).toBe(once)
  })
})

describe('what it writes', () => {
  // A scratch root inside `apps/web/node_modules` (git-ignored, and not in any scan of the sources,
  // which run beside this test), so packages resolve as they do from the app.
  const SCRATCH = path.join(WEB, 'node_modules/.scaffold-check')
  const scratchExists = (rel: string) => fs.existsSync(path.join(SCRATCH, rel))
  const clean = () => fs.rmSync(SCRATCH, { recursive: true, force: true })
  let count = 0

  beforeAll(() => {
    clean()
    fs.mkdirSync(path.join(SCRATCH, 'apps/web/src', UNIT), { recursive: true })
    fs.writeFileSync(path.join(SCRATCH, 'apps/web/src', UNIT, 'index.ts'), 'export {}\n')
    for (const [id, auth] of [
      ['scaffold-key', 'apikey'],
      ['scaffold-oauth', 'oauth2'],
    ] as const) {
      count += writePlan(
        planIntegration({ id, auth, unit: UNIT, exists: scratchExists }),
        SCRATCH,
        fs
      ).length
    }
  })
  afterAll(clean)

  it('R1: the files typecheck against the app', { timeout: 180_000 }, () => {
    fs.writeFileSync(
      path.join(SCRATCH, 'tsconfig.json'),
      JSON.stringify({
        extends: path.join(WEB, 'tsconfig.json'),
        compilerOptions: {
          paths: {
            '@/*': [`${SCRATCH}/apps/web/src/*`, `${WEB}/src/*`],
            '@testkit/*': [`${REPO}/packages/kit-testkit/src/*`],
          },
        },
        // `exclude: []`: the scratch root sits in node_modules, which the app's tsconfig skips.
        exclude: [],
        include: [
          `${SCRATCH}/apps/**/*.ts`,
          `${SCRATCH}/packages/**/*.ts`,
          ...(fs.existsSync(path.join(WEB, 'worker-configuration.d.ts'))
            ? [path.join(WEB, 'worker-configuration.d.ts')]
            : []),
        ],
      })
    )
    try {
      execFileSync('pnpm', ['exec', 'tsc', '--noEmit', '-p', path.join(SCRATCH, 'tsconfig.json')], {
        cwd: WEB,
        encoding: 'utf8',
        stdio: 'pipe',
      })
    } catch (error) {
      throw new Error(
        `the scaffold's output does not typecheck:\n${(error as { stdout?: string }).stdout}`
      )
    }
    expect(count).toBeGreaterThanOrEqual(5)
    // Not vacuous: the same program does see a file of the scratch root.
    const listed = execFileSync(
      'pnpm',
      ['exec', 'tsc', '--noEmit', '--listFilesOnly', '-p', path.join(SCRATCH, 'tsconfig.json')],
      { cwd: WEB, encoding: 'utf8' }
    )
    expect(listed).toContain('scaffold-oauth.ts')
  })

  it('R3: the test it writes passes as written, and asserts who each call ran as', {
    timeout: 180_000,
  }, () => {
    fs.writeFileSync(
      path.join(SCRATCH, 'vitest.config.ts'),
      `import { defineConfig } from 'vitest/config'
export default defineConfig({
  root: ${JSON.stringify(SCRATCH)},
  test: { include: ['apps/web/tests/${UNIT}/config/*.test.ts'], exclude: [], environment: 'node' },
  resolve: {
    alias: [
      { find: /^@testkit\\/integrations$/, replacement: ${JSON.stringify(`${REPO}/packages/kit-testkit/src/integrations.ts`)} },
      { find: /^@\\//, replacement: ${JSON.stringify(`${SCRATCH}/apps/web/src/`)} },
    ],
  },
})
`
    )
    let out = ''
    try {
      out = execFileSync(
        'pnpm',
        ['exec', 'vitest', 'run', '--config', path.join(SCRATCH, 'vitest.config.ts')],
        {
          cwd: WEB,
          encoding: 'utf8',
          stdio: 'pipe',
          // CI forces colour, which puts escape codes between "Tests" and the count.
          env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        }
      )
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string }
      throw new Error(`the scaffold's test does not pass:\n${e.stdout}\n${e.stderr}`)
    }
    expect(out).toMatch(/Tests\s+8 passed/)
    const source = fs.readFileSync(
      path.join(SCRATCH, `apps/web/tests/${UNIT}/config/scaffold-key-integration.test.ts`),
      'utf8'
    )
    expect(source).toContain('ranAs')
  })
})
