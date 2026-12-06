/**
 * The subpaths a plugin package may export: one list for the import rules and convert
 * (`PLUGIN_SUBPATHS`), one for `plugin check` (`PLUGIN_PACKAGE_EXPORTS`). They must agree, or a
 * subpath check accepts is one no other file may import (or the reverse).
 */
import { describe, expect, it } from 'vitest'
import { PLUGIN_SUBPATHS, pluginEntriesUnder } from '../../src/plugins/internal/surface.mjs'
import { PLUGIN_PACKAGE_EXPORTS } from '../../src/plugins/package/plugin-package.mjs'

describe('plugin package subpaths', () => {
  it('the import rules and plugin check name the same subpaths', () => {
    expect(PLUGIN_SUBPATHS.map(([sub]) => `./${sub}`)).toEqual([...PLUGIN_PACKAGE_EXPORTS])
  })

  it('./build, Node-only build tooling, is an entry a scaffold config file may import', () => {
    expect(PLUGIN_PACKAGE_EXPORTS).toContain('./build')
    expect(pluginEntriesUnder('packages/plugin-', 'sites')).toContain(
      'packages/plugin-sites/src/build'
    )
  })
})
