// @vitest-isolate
// Mocks the plugin barrel and the app's domain list, so this file needs its own module registry.
/**
 * Two sources declaring one query-key root. Pinned on the base as it was: nothing refused it; a
 * unit could not displace a kit family (the kit's won), and between units the LATER one silently
 * shadowed the earlier, so the earlier unit's hooks and the merge disagreed.
 */
import { describe, expect, it, vi } from 'vitest'

const unit = (id: string, queryKeys: Record<string, unknown>) => ({
  shared: { id, label: id },
  routes: [],
  queryKeys,
})

vi.mock('@/plugins/ui', () => {
  const uiPlugins = [
    unit('alpha', { 'shared:x': { all: ['shared:x'], from: 'alpha' }, members: { from: 'alpha' } }),
    unit('beta', { 'shared:x': { all: ['shared:x'], from: 'beta' } }),
  ]
  return { uiPlugins, UI_PLUGINS: uiPlugins }
})
vi.mock('@/app-ui', () => ({ APP_DOMAIN_UIS: [] }))

describe('a query-key root two sources declare (base behaviour)', () => {
  it('the later unit shadows the earlier, and a kit family wins over a unit', async () => {
    const { queryKeys } = await import('@/ui/lib/query-keys')
    const merged = queryKeys as unknown as Record<string, { from?: string }>
    expect(merged['shared:x']?.from).toBe('beta')
    expect(merged.members?.from).toBeUndefined()
    expect(queryKeys.members.all).toEqual(['members'])
  })
})
