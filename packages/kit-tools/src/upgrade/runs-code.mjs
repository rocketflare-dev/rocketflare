/**
 * The scaffold files that run code without the app importing them: hooks, workflows, scripts,
 * containers, tool configs. An upgrade replaces such a file like any other scaffold file the app
 * has not changed, and its content then runs on its own trigger (an agent hook at the next
 * session, a workflow at the next push), so the upgrade's report lists every one the release
 * touches, before `--apply` is asked for (`./upgrade-plan.mjs` `planRunsCode`, the report's "Files
 * that run code").
 *
 * **The set is these rules, and only these.** Each names the paths it matches (globs over the
 * repository path), what runs the file and when (`trigger`, printed in the report), and why it is
 * listed (`why`, for whoever reads or extends the list). The first rule that matches a path wins.
 * A rule with `changed` lists a file only when the part of it that runs changed (a
 * `package.json`'s `scripts`, a wrangler toml's `[build]`), and says how. To add a kind of file:
 * add a rule here, and a case to `tests/config/upgrade-runs-code.test.ts`.
 *
 * Sealed packages are not listed: an upgrade replaces them whole, and the report's package
 * section names each. Only `node:` modules and relative imports: the upgrader runs from a fetched
 * release with no `node_modules`.
 */
import { matchesAny } from './internal/upgrade-lib.mjs'

/**
 * `{ script, from, to }` for each `scripts` entry whose command differs between two
 * `package.json` texts (`from`/`to` null where the script is absent). Text that is not JSON reads
 * as no scripts.
 */
export function scriptChanges(beforeText, afterText) {
  const scripts = text => {
    if (text == null) return {}
    try {
      const s = JSON.parse(text)?.scripts
      return s && typeof s === 'object' ? s : {}
    } catch {
      return {}
    }
  }
  const before = scripts(beforeText)
  const after = scripts(afterText)
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  return names
    .filter(n => before[n] !== after[n])
    .map(n => ({ script: n, from: before[n] ?? null, to: after[n] ?? null }))
}

/** The `[build]` tables of a wrangler toml (`[build]`, `[env.<name>.build]` and their sub-tables), as text. */
export function buildTables(text) {
  if (text == null) return ''
  const out = []
  let inBuild = false
  for (const line of text.split('\n')) {
    const header = /^\s*\[\[?([^\]]+)\]\]?\s*(#.*)?$/.exec(line)
    if (header) inBuild = /^(env\.[^.]+\.)?build(\.|$)/.test(header[1].trim())
    if (inBuild) out.push(line.trimEnd())
  }
  return out.join('\n').trim()
}

/**
 * The rules, in the order they are tried. `paths`: globs; `trigger`: what runs the file and when;
 * `why`: the reason the file is listed; `changed(before, after)`: optional, for a file whose
 * running part is only a piece of it, returns what changed there, or null when nothing did.
 */
export const RUNS_CODE_RULES = Object.freeze([
  {
    id: 'claude-settings',
    paths: ['.claude/settings.json'],
    trigger: 'Claude Code, from the next session: each hook command runs on the events it names',
    why: 'a hook command runs with the person’s rights on every tool call it matches, unasked',
  },
  {
    id: 'mcp-servers',
    paths: ['.mcp.json'],
    trigger: 'Claude Code, at the next session: it starts each server listed',
    why: 'each entry is a command Claude Code launches',
  },
  {
    id: 'claude-code',
    paths: ['.claude/**/*.{mjs,js,cjs,ts,mts,cts,sh,bash,py}'],
    trigger: 'a Claude Code hook or skill that runs it',
    why: 'hooks and skills run these with the person’s rights, often without a prompt',
  },
  {
    id: 'github-workflows',
    paths: ['.github/workflows/**', '.github/actions/**'],
    trigger: 'GitHub Actions, on the next push, pull request or schedule the workflow names',
    why: 'a workflow runs with the repository’s secrets and deploy credentials',
  },
  {
    id: 'git-hooks',
    paths: [
      '.husky/**',
      '.githooks/**',
      'lefthook.{yml,yaml}',
      '.lefthook.{yml,yaml}',
      '.pre-commit-config.{yml,yaml}',
    ],
    trigger: 'git, on commit or push, once hooks are installed',
    why: 'a git hook runs on every commit or push, unasked',
  },
  {
    id: 'package-scripts',
    paths: ['package.json', '**/package.json'],
    trigger:
      'pnpm, when the script runs (`pnpm gate`, `pnpm dev` and the others; `preinstall`, `postinstall` and `prepare` at every install)',
    why: 'a script is a shell command; one the release changed runs the next time its name is run',
    changed: (before, after) => {
      const scripts = scriptChanges(before, after)
      return scripts.length > 0 ? { scripts } : null
    },
  },
  {
    id: 'pnpm-settings',
    paths: ['.npmrc', 'pnpm-workspace.yaml'],
    trigger: 'pnpm, at the next install',
    why: 'these settings decide which dependencies may run their install scripts, and the hooks pnpm runs',
  },
  {
    id: 'tool-configs',
    paths: ['**/*.config.{ts,mts,cts,js,mjs,cjs}'],
    trigger:
      'the tool that loads it (Vite, Vitest, drizzle-kit, PostCSS), at `pnpm dev`, test or build',
    why: 'a config file is a module the tool runs, not one the app imports',
  },
  {
    id: 'plugin-build',
    paths: ['packages/plugin-*/src/build.{ts,mts,js,mjs}'],
    trigger:
      'Vite, at `pnpm dev` and `pnpm build`, when the plugin’s manifest names an export of it (`dev.browserPlugins`) or its build config imports it',
    why: 'the kit runs the plugin’s functions with the person’s rights, and they rewrite what the browser gets',
  },
  {
    id: 'scripts',
    paths: ['scripts/**', 'apps/*/scripts/**'],
    trigger: 'a person, or a `package.json` script that names it (the bootstrap, `pnpm seed`…)',
    why: 'a script runs with the person’s rights, often against a database or a Cloudflare account',
  },
  {
    id: 'shell',
    paths: ['**/*.{sh,bash}', '.envrc'],
    trigger: 'a person, a script or a container that runs it (direnv, on entering the folder)',
    why: 'a shell script runs whatever it says',
  },
  {
    id: 'containers',
    paths: [
      '**/Dockerfile',
      '**/Dockerfile.*',
      '**/*.dockerfile',
      '**/docker-compose*.{yml,yaml}',
      '**/compose*.{yml,yaml}',
      '.devcontainer/**',
    ],
    trigger:
      'Docker, at the next build or `docker compose up` (the dev and test databases start this way)',
    why: 'an image or a service definition runs its commands, with the folders it mounts',
  },
  {
    id: 'wrangler-build',
    paths: ['**/wrangler*.toml'],
    trigger: 'Wrangler, before `wrangler dev` and every deploy: the `[build]` command',
    why: 'the `[build]` command is a shell command; the rest of the file is configuration',
    changed: (before, after) => {
      const from = buildTables(before)
      const to = buildTables(after)
      return from === to ? null : { build: { from: from || null, to: to || null } }
    },
  },
])

/** Brace sets (`*.{ts,js}`) expanded, since `matchesAny` reads `*` and `**` only. */
function expand(glob) {
  const m = /\{([^{}]*)\}/.exec(glob)
  if (!m) return [glob]
  return m[1]
    .split(',')
    .flatMap(alt => expand(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length)))
}

const EXPANDED = RUNS_CODE_RULES.map(rule => ({ rule, globs: rule.paths.flatMap(expand) }))

/** The rule `rel` falls under, or null when it runs no code on its own. */
export function runsCodeRule(rel) {
  return EXPANDED.find(e => matchesAny(rel, e.globs))?.rule ?? null
}

/**
 * One file the upgrade touches, as the report lists it: `{ path, rule, trigger, ...changed }`, or
 * null when no rule matches or the matching rule's running part did not change. `before`/`after`
 * are the file's texts (null where it is absent).
 */
export function runsCodeEntry(rel, before, after) {
  const rule = runsCodeRule(rel)
  if (!rule) return null
  const detail = rule.changed ? rule.changed(before, after) : {}
  if (detail === null) return null
  return { path: rel, rule: rule.id, trigger: rule.trigger, ...detail }
}
