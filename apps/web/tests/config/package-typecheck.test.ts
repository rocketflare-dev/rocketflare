/**
 * Each workspace package (`packages/kit-*`, `packages/plugin-*`) is typechecked on its own by the
 * gate's `typecheck` step, with no app alias and no ambient app types. The step is
 * `pnpm typecheck`, the root script `pnpm -r typecheck`: it runs every package's own `typecheck`
 * script and silently skips a package that has none, so `packageTypecheckProblems`
 * (`packages/kit-tools/src/repository/source-roots.mjs`) holds each package to a script and a `tsconfig.json` that stand
 * alone. A checkout with no packages (every app so far) has nothing to hold. The proof that the
 * gate's own command then fails a package importing `@/db/client`, which the app's typecheck lets
 * through, is the kit's (`tests/kit-only/package-typecheck-gate.test.ts`).
 * The `config` project: no database.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  allPackageTypecheckProblems,
  packageOfPath,
  packageTypecheckProblems,
} from '@rocketflare/kit-tools/repository/source-roots'
import { afterAll, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const roots: string[] = []
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'package-typecheck-'))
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

describe('every package in this checkout', () => {
  it('is typechecked on its own by the gate', () => {
    expect(allPackageTypecheckProblems(REPO_ROOT)).toEqual([])
  })
})

describe('packageTypecheckProblems', () => {
  it('passes a package that stands alone', () => {
    expect(packageTypecheckProblems(fixture(standalone()), KIT_X)).toEqual([])
  })

  it('fails a package pnpm -r would skip, or whose typecheck is not its own', () => {
    const missing = fixture(
      standalone({ 'packages/kit-x/package.json': json({ name: '@rocketflare/kit-x' }) })
    )
    expect(packageTypecheckProblems(missing, KIT_X)).toEqual([
      expect.stringMatching(/scripts\.typecheck .* \(it is missing\)/),
    ])
    const borrowed = fixture(
      standalone({
        'packages/kit-x/package.json': json({
          scripts: { typecheck: 'tsc --noEmit -p ../../apps/web/tsconfig.json' },
        }),
      })
    )
    expect(packageTypecheckProblems(borrowed, KIT_X)).toHaveLength(1)
    expect(packageTypecheckProblems(fixture({}), KIT_X)).toEqual([
      'packages/kit-x: no package.json',
    ])
  })

  it('fails a tsconfig that lends the package the app’s alias, types or files', () => {
    const root = fixture(
      standalone({
        'packages/kit-x/tsconfig.json': json({
          extends: '../../apps/web/tsconfig.json',
          compilerOptions: { paths: { '@/*': ['../../apps/web/src/*'] }, baseUrl: '.' },
          include: ['src/**/*', '../../apps/web/worker-configuration.d.ts'],
          references: [{ path: '../../apps/web' }],
        }),
      })
    )
    const problems = packageTypecheckProblems(root, KIT_X).join('\n')
    expect(problems).toMatch(/compilerOptions\.paths/)
    expect(problems).toMatch(/compilerOptions\.baseUrl/)
    expect(problems).toMatch(/compilerOptions\.types must be an explicit list/)
    expect(problems).toMatch(/include '\.\.\/\.\.\/apps\/web\/worker-configuration\.d\.ts'/)
    expect(problems).toMatch(/references '\.\.\/\.\.\/apps\/web'/)
    expect(problems).toMatch(/extends '\.\.\/\.\.\/apps\/web\/tsconfig\.json'/)
  })
})
