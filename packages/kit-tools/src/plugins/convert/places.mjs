/**
 * Where a plugin's files are, as a tree and as a package: names only, no parser, so
 * `bin/plugin.mjs` can read it wherever it runs.
 */
import { PACKAGE_SCOPE } from '../../repository/source-roots.mjs'

/** The folder a plugin package lives in. */
export const pluginPackageDir = id => `packages/plugin-${id}`

/** Where Claude Code finds a skill; a plugin's skills land in `<id>` or `<id>-<suffix>` here. */
const SKILLS_DIR = '.claude/skills/'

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
 * The app folders a plugin package's scaffold may lay a file under, each ending in `/`, in the
 * order a surface lists them: the server and UI half, its tests, the CLI commands.
 */
export function packageScaffoldRoots(id) {
  return [
    `apps/web/src/plugins/${id}/`,
    `apps/web/tests/plugins/${id}/`,
    `apps/cli/src/plugins/${id}/`,
  ]
}

/** Where a host keeps a plugin's copied release notes and docs: the tree plugin's `add` writes it. */
export const pluginDocsRoot = id => `docs/plugins/${id}/`

/**
 * The folders a plugin package owns in an app, each ending in `/`: the package, its scaffold
 * roots and the docs folder (`manifestPathProblems` holds a package surface's `anchor` and `paths`
 * inside these, as `pluginRoots` does a tree plugin's).
 */
export function packagePluginRoots(id) {
  return [`${pluginPackageDir(id)}/`, ...packageScaffoldRoots(id), pluginDocsRoot(id)]
}

/**
 * A plugin package's surface `paths`, from the app paths its install lays (`appPaths`: scaffold
 * files, skill files, and any files already in its docs folder): the package folder, then each
 * scaffold root, skill directory and the docs folder that holds at least one of them, in that
 * order, then any other app path by itself. A folder that holds nothing is not listed. The one answer for `plugin convert` and
 * `plugin add`, so converting a plugin and installing its release record the same surface.
 */
export function packageSurfacePaths(id, appPaths) {
  const holds = root => appPaths.some(p => p.startsWith(root))
  const skills = [
    ...new Set(
      appPaths
        .filter(p => p.startsWith(SKILLS_DIR))
        .map(p => `${SKILLS_DIR}${p.slice(SKILLS_DIR.length).split('/')[0]}/`)
    ),
  ].sort()
  const unplaced = appPaths.filter(
    p =>
      !packageScaffoldRoots(id).some(r => p.startsWith(r)) &&
      !p.startsWith(SKILLS_DIR) &&
      !p.startsWith(pluginDocsRoot(id))
  )
  return [
    `${pluginPackageDir(id)}/**`,
    ...packageScaffoldRoots(id)
      .filter(holds)
      .map(r => `${r}**`),
    ...skills.map(r => `${r}**`),
    ...(holds(pluginDocsRoot(id)) ? [`${pluginDocsRoot(id)}**`] : []),
    ...[...new Set(unplaced)].sort(),
  ]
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
