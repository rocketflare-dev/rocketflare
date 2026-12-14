/**
 * The gate's `typecheck` step typechecks every workspace package on its own: run as the gate runs
 * it (`GATE_STEPS`, the root `typecheck` script) in a fixture workspace, an import of `@/db/client`
 * from `packages/kit-x` passes the app's typecheck, whose `paths` resolve it, and fails the gate;
 * so does `process.env` or `node:fs` in a package declaring `types: []` whose dependencies bring no
 * `@types/node` (a real kit package's often do, through pino or undici: the source scan
 * `packages/kit-testkit/checks/config/node-apis.test.ts` is what holds those).
 * The rule that keeps each package reachable by that step is `packages/kit-tools/tests/config/package-typecheck.test.ts`.
 * Kit-only: it pins this checkout's root script, which an app may change.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  packageOfPath,
  packageTypecheckProblems,
} from '@rocketflare/kit-tools/repository/source-roots'
import { afterAll, describe, expect, it } from 'vitest'
import { GATE_STEPS } from '../../../../packages/kit-tools/src/gate/gate-lib.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'package-typecheck-gate-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const KIT_X = packageOfPath('packages/kit-x/src/index.ts')
if (!KIT_X) throw new Error('packages/kit-x is a package')

/** A package that stands alone, with `over` replacing any of its files. */
const standalone = (over: Record<string, string> = {}) => ({
  'packages/kit-x/package.json': json({
    name: '@rocketflare/kit-x',
    private: true,
    type: 'module',
    scripts: { typecheck: 'tsc --noEmit' },
  }),
  'packages/kit-x/tsconfig.json': json({
    // A comment, as a real tsconfig may carry.
    extends: '../../tsconfig.base.json',
    compilerOptions: { types: [] },
    include: ['src/**/*'],
  }).replace('{\n', '{\n  // the package alone\n'),
  'packages/kit-x/src/index.ts': 'export const x = 1\n',
  ...over,
})

describe('the gate’s typecheck step, run in a fixture workspace', () => {
  const rootScript = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).scripts
    .typecheck as string
  const step = GATE_STEPS.find(s => s.id === 'typecheck')
  // `tsc` from this checkout; the fixture has no node_modules of its own.
  const env = {
    ...process.env,
    PATH: [path.join(REPO_ROOT, 'node_modules/.bin'), process.env.PATH].join(path.delimiter),
  }

  /** The app aliases `@/` to its `src` and compiles the package's file it imports. */
  const workspace = (packageSource: string) =>
    fixture({
      ...standalone({ 'packages/kit-x/src/index.ts': packageSource }),
      'package.json': json({ name: 'fixture', private: true, scripts: { typecheck: rootScript } }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
      'tsconfig.base.json': readFileSync(path.join(REPO_ROOT, 'tsconfig.base.json'), 'utf8'),
      'apps/web/package.json': json({ name: 'web', scripts: { typecheck: 'tsc --noEmit' } }),
      'apps/web/tsconfig.json': json({
        extends: '../../tsconfig.base.json',
        compilerOptions: { types: [], paths: { '@/*': ['./src/*'] } },
        include: ['src/**/*'],
      }),
      'apps/web/src/db/client.ts': 'export const db = 1\n',
      'apps/web/src/app.ts':
        "import { x } from '../../../packages/kit-x/src/index'\nexport { x }\n",
    })

  const run = (cwd: string, args: string[]) =>
    spawnSync(args[0] as string, args.slice(1), { cwd, env, encoding: 'utf8' })

  it('is `pnpm -r typecheck`, so it reaches every workspace package', () => {
    expect(step?.command).toEqual(['pnpm', 'typecheck'])
    expect(rootScript).toBe('pnpm -r typecheck')
  })

  it('fails on a package importing the app alias, which the app’s own typecheck lets through', () => {
    const root = workspace("import { db } from '@/db/client'\nexport const x = db\n")
    expect(run(root, ['pnpm', '--filter', 'web', 'typecheck']).status).toBe(0)
    const gate = run(root, step?.command as string[])
    expect(gate.status).not.toBe(0)
    expect(`${gate.stdout}${gate.stderr}`).toMatch(/Cannot find module '@\/db\/client'/)
  })

  it('passes the same workspace when the package stands alone', () => {
    const root = workspace('export const x = 1\n')
    const gate = run(root, step?.command as string[])
    expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0)
  })

  it('fails on a package reaching a Node-only API, which `types: []` leaves undeclared', () => {
    for (const source of [
      'export const url = process.env.DATABASE_URL\n',
      "import { readFileSync } from 'node:fs'\nexport const read = readFileSync\n",
    ]) {
      const gate = run(workspace(source), step?.command as string[])
      expect(gate.status, source).not.toBe(0)
      // pnpm names the package and the file either as one path or as `<package> typecheck: <file>`,
      // by how it streams a recursive run's output.
      expect(`${gate.stdout}${gate.stderr}`).toMatch(
        /packages\/kit-x(\/| typecheck: )src\/index\.ts/
      )
    }
  })

  it('cannot see a package without a typecheck script: the check above is what holds it', () => {
    const root = workspace("import { db } from '@/db/client'\nexport const x = db\n")
    writeFileSync(
      path.join(root, 'packages/kit-x/package.json'),
      json({ name: '@rocketflare/kit-x' })
    )
    expect(run(root, step?.command as string[]).status).toBe(0)
    expect(packageTypecheckProblems(root, KIT_X)).toHaveLength(1)
    // And pnpm is the one this checkout runs.
    expect(execFileSync('pnpm', ['--version'], { env, encoding: 'utf8' }).trim()).toMatch(/^\d+\./)
  })
})
