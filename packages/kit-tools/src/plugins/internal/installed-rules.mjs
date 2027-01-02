/**
 * What an app can break about the plugins it has installed, by an edit or by the set it chose: the
 * gate's half of the plugin rules. `packages/kit-testkit/checks/config/plugins.test.ts` fails on these in
 * every app, and `pnpm plugin check` prints the same findings.
 *
 * Where the other rules about a plugin are: what a release and the app show before a byte is written
 * is refused by `plugin add` and `upgrade` (`installRefusals`); what only the plugin's author can
 * break is `plugin check <id>`'s, in the plugin's own CI; what the typecheck, `units.mjs` or another
 * kit check proves is not said again here.
 *
 * A finding is `{ severity: 'fail' | 'warn', choice, key, others, file, line, problem, fix }`. `choice`
 * marks one an app may have decided (a half it does not mount): the gate warns about it in an app.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readManifest } from '../../repository/internal/manifest.mjs'
import { pluginSourceDirs } from '../convert/places.mjs'
import {
  awaitsFinish,
  FINISH_COMMAND,
  isPackageSurface,
  packageBarrelKinds,
  packageBarrelView,
  packageDirOf,
  rolesToRegister,
} from '../package/plugin-package.mjs'
import {
  BARRELS,
  barrelLines,
  CLAUDE_SETTINGS_FILE,
  checkRequirements,
  declaredTools,
  hasBarrelLine,
  pluginSecretProblems,
  stringConstants,
  tableClashes,
  toolProblems,
} from './plugin-lib.mjs'
import { incomingPluginFindings } from './units.mjs'

/** The barrels whose missing line loses something: a table at the next migration, a Worker class. */
const LOSES_DATA = new Set(['schema', 'worker'])

const readText = (root, rel) => readFileSync(path.join(root, rel), 'utf8')

/** The installed plugins of the checkout at `root`, each with its parsed manifest (null: unreadable). */
function installed(root) {
  const { manifest, manifestPath } = readManifest(root)
  const surfaces = manifest?.surfaces ?? []
  const plugins = surfaces
    .filter(s => s.kind === 'plugin')
    .map(surface => {
      if (!existsSync(path.join(root, surface.anchor))) return { surface, missing: true }
      try {
        return { surface, manifest: JSON.parse(readText(root, surface.anchor)) }
      } catch (err) {
        return { surface, error: err instanceof Error ? err.message : String(err) }
      }
    })
  return {
    plugins,
    recordsFile: manifestPath ? path.basename(manifestPath) : '.rocketflare.json',
    presentSurfaces: surfaces.filter(s => existsSync(path.join(root, s.anchor))).map(s => s.id),
    installedPlugins: plugins.map(p => ({
      id: p.surface.id,
      version: p.surface.source?.version ?? null,
    })),
  }
}

/** Every `.ts(x)` under `dir`, tests excluded, as `{ file, text }`. */
function sourcesUnder(root, dir) {
  if (!existsSync(path.join(root, dir))) return []
  return readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && /\.tsx?$/.test(e.name))
    .map(e => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .filter(f => !/(^|\/)(tests?|node_modules)\//.test(f.slice(dir.length)))
    .sort()
    .map(file => ({ file, text: readText(root, file) }))
}

/** The tools each plugin's server source declares, as `toolProblems` takes them. */
function toolDeclarations(root, manifests) {
  return manifests.flatMap(manifest => {
    const dirs = pluginSourceDirs(manifest)
    const sources = sourcesUnder(root, dirs.server)
    const contracts = sourcesUnder(root, dirs.contracts)
    const constants = stringConstants([...contracts, ...sources].map(s => s.text).join('\n'))
    return sources.flatMap(({ file, text }) => {
      const tools = declaredTools(text, constants)
      const integration = /\/integrations\//.test(file) || /\bdefineIntegration\s*\(/.test(text)
      return tools.length > 0 ? [{ pluginId: manifest.id, file, tools, integration }] : []
    })
  })
}

function packageJsonOf(root, id) {
  try {
    return JSON.parse(readText(root, `${packageDirOf(id)}/package.json`))
  } catch {
    return {}
  }
}

/** The findings over every installed plugin of the checkout at `root`. */
export function installedPluginFindings(root) {
  const out = []
  const add = (severity, key, f) =>
    out.push({ severity, choice: false, others: [], line: null, key, ...f })
  const app = installed(root)

  // Claude Code drops a settings file it cannot parse, and every hook in it, the plugins' included.
  if (existsSync(path.join(root, CLAUDE_SETTINGS_FILE))) {
    try {
      JSON.parse(readText(root, CLAUDE_SETTINGS_FILE))
    } catch (err) {
      add('fail', 'claude-settings', {
        file: CLAUDE_SETTINGS_FILE,
        problem: `is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
        fix: 'fix the syntax — Claude Code ignores a settings file it cannot parse, hooks included',
      })
    }
  }

  for (const { surface, manifest, missing, error } of app.plugins) {
    const { id, anchor } = surface
    if (missing) {
      add('fail', `${id}:anchor`, {
        file: anchor,
        problem: `is missing, and the surface says '${id}' is installed`,
        fix:
          `reinstall it with \`pnpm plugin add ${surface.source?.repo ?? '<repo>'} --apply\`, or drop ` +
          `the '${id}' surface from ${app.recordsFile}`,
      })
      continue
    }
    if (error) {
      add('fail', `${id}:manifest-json`, {
        file: anchor,
        problem: `is not valid JSON (${error})`,
        fix: 'fix the syntax — every other check on this plugin reads this file',
      })
      continue
    }
    if (!isPackageSurface(surface)) {
      add('fail', `${id}:tree`, {
        choice: true,
        file: anchor,
        problem: 'is a plugin copied into the app tree, the shape before 1.0',
        fix: `convert it to a plugin package: \`pnpm plugin convert ${id}\` (a plan; --apply writes it)`,
      })
      continue
    }
    if (awaitsFinish(root, id))
      add('fail', `${id}:unfinished`, {
        file: `${packageDirOf(id)}/package.json`,
        problem: 'is copied in but not installed: pnpm-lock.yaml does not hold it',
        fix: `run \`${FINISH_COMMAND}\``,
      })
    const packageJson = packageJsonOf(root, id)
    const view = packageBarrelView(manifest, packageJson)
    for (const kind of packageBarrelKinds(view)) {
      if (hasBarrelLine(readText(root, BARRELS[kind].file), kind, id, view)) continue
      add('fail', `${id}:barrel:${kind}`, {
        choice: !LOSES_DATA.has(kind),
        file: BARRELS[kind].file,
        problem: `does not wire '${id}'`,
        fix: `add: ${barrelLines(kind, id, view).join(' / ')}`,
      })
    }
    for (const problem of checkRequirements({ requires: manifest.requires, ...app }))
      add('fail', `${id}:requires`, {
        file: anchor,
        problem,
        fix: 'install what it needs, or an earlier release of it',
      })
    const roles = rolesToRegister(
      root,
      { id, roles: Array.isArray(manifest.roles) ? manifest.roles : [] },
      packageJson
    )
    if (roles)
      add('warn', `${id}:package-role-unregistered`, {
        file: anchor,
        problem: `offers the roles ${roles.offered.join(', ')}, which ${roles.file} does not register, so nobody can hold one`,
        fix: `add to APP_ROLES there: ${roles.lines.join('  ')}`,
      })
  }

  const manifests = app.plugins.flatMap(p => (p.manifest ? [p.manifest] : []))
  for (const p of toolProblems(toolDeclarations(root, manifests)))
    add(p.severity, `${p.pluginId}:tool-${p.kind}:${p.tool}`, {
      others: p.others ?? [],
      file: p.file,
      problem: p.problem,
      fix: p.fix,
    })
  return out
}

/**
 * Why `plugin add` (or `upgrade`) refuses a release before it writes: what it needs that this app
 * lacks, a secret whose name is reserved, an id or a table another unit already has. One line each.
 */
export function installRefusals(
  root,
  pluginJson,
  { allowedSecretNames = [], kitManifest = null } = {}
) {
  const app = installed(root)
  const others = app.plugins.flatMap(p =>
    p.manifest && p.manifest.id !== pluginJson.id ? [p.manifest] : []
  )
  return [
    ...checkRequirements({ requires: pluginJson.requires, ...app }),
    ...pluginSecretProblems(pluginJson, { allowedSecretNames }).map(
      p => `${p.field}: ${p.problem} — ${p.fix}`
    ),
    ...incomingPluginFindings(root, pluginJson, { kitManifest })
      .filter(f => f.severity === 'fail')
      .map(f => `${f.problem} — ${f.fix}`),
    ...tableClashes([...others, pluginJson])
      .filter(c => c.id === pluginJson.id)
      .map(
        c =>
          `schema.tables: declares the table ${c.table}, which ${c.others.map(o => `'${o}'`).join(', ')} also declares — ` +
          'one of them renames it and releases: two plugins cannot share a table'
      ),
  ]
}
