/**
 * The container `pnpm test` runs in on a Mac (`scripts/lib/test-container.mjs`): when it is used,
 * and what must hold for a run in it to mean what one on the Mac means. No Docker here.
 */
import { describe, expect, it } from 'vitest'
import {
  dockerfile,
  insideUrl,
  staleVolumes,
  wantsContainer,
} from '../../../../scripts/lib/test-container.mjs'

describe('the test container', () => {
  it('is for a Mac, unless switched off; a CI runner is Linux already', () => {
    expect(wantsContainer({ platform: 'darwin', env: {} })).toBe(true)
    expect(wantsContainer({ platform: 'darwin', env: { TEST_CONTAINER: 'off' } })).toBe(false)
    expect(wantsContainer({ platform: 'darwin', env: { CI: 'true' } })).toBe(false)
    expect(wantsContainer({ platform: 'linux', env: {} })).toBe(false)
  })

  it('reaches the same database, by the port the server has inside', () => {
    expect(insideUrl('postgresql://u:p@localhost:5433/app_test', 5432)).toBe(
      'postgresql://u:p@localhost:5432/app_test'
    )
    expect(insideUrl('', 5432)).toBe('')
  })

  it('is built from the versions the checkout pins', () => {
    const file = dockerfile({ node: '26', pnpm: 'pnpm@10.34.9' })
    expect(file).toContain('FROM node:26-')
    expect(file).toContain('pnpm@10.34.9')
  })

  it('removes only a volume whose checkout is gone, never one without a path', () => {
    const volumes = 'a\t/gone\nb\t/here\nc\t\n'
    expect(staleVolumes(volumes, p => p === '/here')).toEqual(['a'])
    expect(staleVolumes('', () => false)).toEqual([])
  })
})
