/** Which kit packages an app's gate leaves out of its typecheck step, and that nothing changed is left out. */
import { describe, expect, it } from 'vitest'
import {
  typecheckCommand,
  typecheckScope,
  WORKSPACE_TYPECHECK,
} from '../../src/gate/typecheck-scope.mjs'

const pkg = (dir: string, deps: string[] = []) => ({
  dir,
  name: `@x/${dir.split('/')[1]}`,
  deps: deps.map(d => `@x/${d}`),
})
/** kit-a ← kit-b ← kit-c, kit-d alone, and the app's own projects. */
const packages = [
  pkg('apps/web', ['shared', 'kit-a', 'kit-c']),
  pkg('packages/shared', ['kit-a']),
  pkg('packages/kit-a'),
  pkg('packages/kit-b', ['kit-a']),
  pkg('packages/kit-c', ['kit-b']),
  pkg('packages/kit-d'),
  pkg('packages/plugin-p', ['kit-a']),
]
const KIT = ['packages/kit-a', 'packages/kit-b', 'packages/kit-c', 'packages/kit-d']
const without = (...dirs: string[]) => KIT.filter(d => !dirs.includes(d))
const scope = (over: Partial<Parameters<typeof typecheckScope>[0]> = {}) =>
  typecheckScope({
    kitRepository: false,
    script: WORKSPACE_TYPECHECK,
    unchanged: KIT,
    packages,
    ...over,
  })

describe('the typecheck step in an app', () => {
  it('skips every unchanged kit package, never the app’s projects or a plugin, and says so', () => {
    expect(scope().skip).toEqual(KIT)
    expect(scope().why).toMatch(/^4 kit package\(s\) skipped/)
  })

  it('checks a changed package and everything that depends on it, through another package too', () => {
    const changed = scope({ unchanged: without('packages/kit-a') })
    expect(changed.skip).toEqual(['packages/kit-d'])
    expect(changed.why).toContain('packages/kit-a, packages/kit-b, packages/kit-c')
    expect(scope({ unchanged: without('packages/kit-c') }).skip).toEqual(without('packages/kit-c'))
  })

  it('checks a kit package that depends on one of the app’s, or on one it cannot find', () => {
    for (const dep of ['shared', 'nowhere']) {
      const extra = [
        ...packages.filter(p => p.dir !== 'packages/kit-d'),
        pkg('packages/kit-d', [dep]),
      ]
      expect(scope({ packages: extra }).skip).toEqual(without('packages/kit-d'))
    }
  })

  it('checks everything when the tree cannot be verified, the script is the app’s, or this is the kit', () => {
    expect(scope({ unchanged: null }).skip).toEqual([])
    expect(scope({ unchanged: null }).why).toMatch(/cannot tell/)
    expect(scope({ script: 'turbo typecheck' }).skip).toEqual([])
    expect(scope({ script: undefined }).skip).toEqual([])
    expect(scope({ kitRepository: true })).toEqual({ skip: [], why: null })
  })

  it('leaves the named folders and the root out of the run, or runs the root script', () => {
    expect(typecheckCommand([])).toEqual(['pnpm', 'typecheck'])
    expect(typecheckCommand(['packages/kit-a'])).toEqual([
      'pnpm',
      '-r',
      '--filter',
      '!.',
      '--filter',
      '!./packages/kit-a',
      'typecheck',
    ])
  })
})
