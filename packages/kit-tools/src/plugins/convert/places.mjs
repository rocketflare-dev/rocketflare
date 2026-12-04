/**
 * Where a plugin's files are, as a tree and as a package: names only, no parser, so
 * `bin/plugin.mjs` can read it wherever it runs.
 */
import { PACKAGE_SCOPE } from '../../repository/source-roots.mjs'

/** The folder a plugin package lives in. */
export const pluginPackageDir = id => `packages/plugin-${id}`

/** The scope a converted package takes unless `--scope` names another: the kit packages' own. */
export const DEFAULT_SCOPE = PACKAGE_SCOPE.replace(/\/$/, '')

/** The package name: `<scope>/plugin-<id>`, the scope with or without its trailing slash. */
export function pluginPackageName(id, scope = DEFAULT_SCOPE) {
  return `${scope.replace(/\/$/, '')}/plugin-${id}`
}

/** The three trees of a tree plugin, each ending in `/`. */
export function pluginTrees(id) {
  return {
    web: `apps/web/src/plugins/${id}/`,
    shared: `packages/shared/src/plugins/${id}/`,
    cli: `apps/cli/src/plugins/${id}/`,
  }
}

/**
 * Where an installed plugin's server code and contracts are, in either form: a package
 * (`manifest.package` set) has them under `packages/plugin-<id>/src/` (`.` and `contracts/`), a
 * tree plugin in its web and shared trees; `serverEntry` is the server entry file. No trailing
 * slash.
 */
export function pluginSourceDirs(manifest) {
  if (typeof manifest?.package === 'string') {
    const dir = `${pluginPackageDir(manifest.id)}/src`
    return { server: dir, serverEntry: `${dir}/server.ts`, contracts: `${dir}/contracts` }
  }
  const trees = pluginTrees(manifest.id)
  const server = trees.web.slice(0, -1)
  return { server, serverEntry: `${server}/index.ts`, contracts: trees.shared.slice(0, -1) }
}
