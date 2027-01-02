/**
 * Which changes are gated without the whole test suite, by `pnpm gate --pull-request` in CI and by
 * `pnpm gate --changed` before a push: one whose every change is a document nothing ships, content a plugin's manifest declares, or the version of a release. `pnpm gate --pull-request` then runs every other step, and the
 * tests that read the changed files (`selectTests` in `./gate-changed.mjs`).
 *
 * The list is closed: a path, a file mode or a diff it does not know means the full gate. The
 * merge to main gates in full whatever this says, since a run that skipped tests leaves no record.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { isPluginContent } from '../plugins/internal/plugin-lib.mjs'
import { isKitRepository } from '../repository/kit-repository.mjs'
import { globToRegExp, readsFiles } from './gate-changed.mjs'

const require = createRequire(import.meta.url)

/** Folders whose Markdown is part of something that runs. A folder with a leading dot is one too. */
const CODE_DIRS = /^(apps|packages|scripts)\//
/** Instructions for agents, which the kit's checks hold to a shape. */
const AGENT_FILES = /(^|\/)(CLAUDE|KIT|AGENTS)\.md$/
/** The pages and pictures a design writes beside its Markdown. */
const DOCS_ASSET = /^docs\/.*\.(html|svg|png|jpe?g|gif|webp)$/
/** The references `plugin-api-doc` writes from the kit's exports. A test holds them to their source. */
const GENERATED_DOCS = /^docs\/kit-(sdk|testkit)\//
const VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/
const PLAIN_FILE = '100644'
const NO_FILE = '000000'

/** @param {string} file */
export function isDocument(file) {
  if (CODE_DIRS.test(file) || AGENT_FILES.test(file)) return false
  if (file.split('/').some(s => s.startsWith('.'))) return false
  return file.endsWith('.md') || DOCS_ASSET.test(file) || GENERATED_DOCS.test(file)
}

const PLUGIN_MANIFEST = /^packages\/plugin-[^/]+\/plugin\.json$/

/**
 * Which plugin's `content` a file is: its id, or null. The words and data a plugin's manifest lists are
 * shown by the app and decide nothing in it, wherever they are and whatever names them.
 * @param {string[]} files every tracked path
 * @param {(file: string) => string | null} read
 * @returns {(file: string) => string | null}
 */
export function pluginContent(files, read) {
  const manifests = files
    .filter(f => PLUGIN_MANIFEST.test(f))
    .flatMap(f => {
      try {
        return [JSON.parse(read(f) ?? '')]
      } catch {
        return []
      }
    })
  return file =>
    AGENT_FILES.test(file) ? null : (manifests.find(m => isPluginContent(m, file))?.id ?? null)
}

/** The paths at which two JSON values differ, a whole value where their shapes do. */
function differences(a, b, at = []) {
  if (a === b) return []
  const nested = v => typeof v === 'object' && v !== null
  if (!nested(a) || !nested(b) || Array.isArray(a) !== Array.isArray(b)) return [{ at, a, b }]
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].flatMap(k => differences(a[k], b[k], [...at, k]))
}

/** The versions a release writes: a package's own; the manifest's kit and surfaces. */
const VERSION_KEYS = [
  { is: f => /^((apps|packages)\/[^/]+\/)?package\.json$/.test(f), key: /^version$/ },
  { is: f => f === '.rocketflare.json', key: /^(kit\.version|surfaces\.\d+\.source\.version)$/ },
]

/** Whether a change to `file` is its version and nothing else. */
export function isVersionBump(file, before, after) {
  const known = VERSION_KEYS.find(v => v.is(file))
  if (!known) return false
  try {
    const found = differences(JSON.parse(before), JSON.parse(after))
    return (
      found.length > 0 &&
      found.every(d => known.key.test(d.at.join('.')) && VERSION.test(d.a) && VERSION.test(d.b))
    )
  } catch {
    return false
  }
}

/** A TOML line up to its comment: a `#` outside a string on that line. */
const TOML_COMMENT = /^((?:[^#"'\n]|"(?:[^"\\\n]|\\.)*"|'[^'\n]*')*)#.*$/gm

/** What a `package.json` says of its own package and its page on the web: nothing the app ships. */
const ABOUT_PACKAGE = ['files', 'homepage', 'repository', 'bugs', 'description']

function withoutAbout(text) {
  try {
    const json = JSON.parse(text)
    for (const key of ABOUT_PACKAGE) delete json[key]
    return JSON.stringify(json)
  } catch {
    return text
  }
}

/** The code without its comments, which name documents all the time; whole when it does not parse. */
function withoutComments(file, text) {
  if (file.endsWith('.toml')) return text.replace(TOML_COMMENT, '$1')
  if (path.posix.basename(file) === 'package.json') return withoutAbout(text)
  if (!/\.[cm]?[jt]sx?$/.test(file)) return text
  const { comments, errors } = require('oxc-parser').parseSync(file, text)
  if (errors.length) return text
  let out = ''
  let from = 0
  for (const c of comments) {
    out += text.slice(from, c.start)
    from = c.end
  }
  return out + text.slice(from)
}

const PATH_TOKEN = /(['"`]?)([\w@.*{}$,/~-]+)(['"`]?)/g

/**
 * Whether `text`, a source file's, names `document`: an import (`?raw` too) or a URL by a path from
 * the file, or a path from the root, either with a glob in it. In code that reads files, the last
 * part of its path or a folder it is in will do, since such code joins paths from pieces. Read as
 * text, so it may be wrong only towards yes.
 */
export function namesDocument(file, text, document) {
  const code = withoutComments(file, text)
  const readsFolders = readsFiles(code)
  const here = path.posix.dirname(file)
  for (const [, open, raw, close] of code.matchAll(PATH_TOKEN)) {
    if (!/[a-z]/i.test(raw)) continue
    const token = raw.replace(/\$?\{[^}]*\}/g, '*').replace(/\/$/, '')
    const fromRoot = token.replace(/^([@~*]?\/|\.{1,2}\/)+/, '')
    for (const named of [path.posix.join(here, token), fromRoot]) {
      if (named === document) return true
      if (named.includes('*') && namesPlace(named) && globToRegExp(named).test(document))
        return true
    }
    if (!open || !close || !fromRoot) continue
    if (document.startsWith(`${path.posix.join(here, token)}/`)) return true
    const folder = document.startsWith(`${fromRoot}/`)
    if (folder && (readsFolders || /^[^./].*\/./.test(raw))) return true
    if (readsFolders && document.endsWith(`/${fromRoot}`)) return true
  }
  return false
}

/** A glob that says where, by a folder or an ending: `*` alone is also multiplication. */
const namesPlace = glob => /(^|\/)[\w.-]+\/|\*\.\w/.test(glob)

/**
 * What an app is built from. Not in it: the kit's own tools, which read documents and ship none,
 * and the app's answers to the kit checks, which cite them in their reasons.
 */
const SHIPPED = /^(apps|packages|scripts)\/.*\.([cm]?[jt]sx?|json|html|css|toml)$/
const NOT_SHIPPED =
  /^packages\/kit-(tools|testkit|evals)\/|^apps\/web\/src\/kit-checks\.ts$|^packages\/[^/]+\/release\.json$|(^|\/)(tests|migrations|ledger)\/|\.(test|cases)\.tsx?$|\.d\.[cm]?ts$/

/**
 * Why a change needs the whole test suite, or null when its documents and versions need only the
 * tests that read them.
 * @param {{
 *   entries: { file: string, status: string, oldMode: string, newMode: string }[],
 *   before: (file: string) => string | null,
 *   after: (file: string) => string | null,
 *   files: string[],
 * }} input `files`: every tracked path after the change
 * @returns {string | null}
 */
export function needsEveryTest({ entries, before, after, files }) {
  if (entries.length === 0) return 'nothing changed'
  const contentOf = pluginContent(files, after)
  const documents = []
  for (const { file, status, oldMode, newMode } of entries) {
    if (![oldMode, newMode].every(m => m === PLAIN_FILE || m === NO_FILE))
      return `${file} is not a plain file`
    if (contentOf(file) && 'AMD'.includes(status)) continue
    if (isDocument(file) && 'AMD'.includes(status)) documents.push(file)
    else if (status !== 'M' || !isVersionBump(file, before(file) ?? '', after(file) ?? ''))
      return `${file} is neither a document nor a version alone`
  }
  for (const f of documents.length ? files : []) {
    if (!SHIPPED.test(f) || NOT_SHIPPED.test(f)) continue
    const text = after(f)
    if (text === null) return `${f} cannot be read`
    const named = documents.find(d => namesDocument(f, text, d))
    if (named) return `${f} names ${named}, which may ship with the app`
  }
  return null
}

/** `git diff --raw -z --no-renames`: one entry a path, or null when it is not that. */
export function parseRawDiff(raw) {
  const parts = raw.split('\0')
  if (parts.pop() !== '' || parts.length % 2) return null
  const out = []
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) \S+ \S+ ([A-Z])$/.exec(parts[i])
    if (!m) return null
    out.push({ file: parts[i + 1], oldMode: m[1], newMode: m[2], status: m[3] })
  }
  return out
}

/**
 * What the pull request CI has checked out needs: `{ base }`, the commit to compare with, when the
 * tests that read its files will do, or `{ why }` for every test. What merging would change is the
 * diff from the merge commit's first parent, which must be on the base branch: with another
 * checkout (`ref:` set to the branch) that parent may be anything.
 * @param {string} root
 * @param {Record<string, string | undefined>} env
 * @returns {{ base: string, files: string[] } | { why: string }}
 */
export function pullRequestChange(root, env) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return { why: 'this is no pull request run' }
  const git = gitIn(root)
  const [head, base, ...more] = (git('rev-list', '--parents', '-n', '1', 'HEAD') ?? '')
    .trim()
    .split(' ')
  if (!base || more.length !== 1 || head !== env.GITHUB_SHA)
    return { why: 'the checkout is not the pull request merged into its base' }
  const onBase = ['merge-base', '--is-ancestor', base, `origin/${env.GITHUB_BASE_REF}`]
  if (!env.GITHUB_BASE_REF || git(...onBase) === null)
    return { why: 'the base branch is not in the checkout' }
  if (git('status', '--porcelain') !== '') return { why: 'the checkout has changes of its own' }
  return documentsChange(root, git, base, ['HEAD'])
}

/**
 * The same answer for a working tree against `base`: what is committed since, staged, changed or
 * new. What `pnpm gate --changed` asks, so a push of documents needs no full gate.
 * @param {string} root
 * @param {string} base
 * @returns {{ base: string, files: string[] } | { why: string }}
 */
export function localChange(root, base) {
  const git = gitIn(root)
  const added = git('ls-files', '-z', '--others', '--exclude-standard')
  if (added === null) return { why: 'the diff cannot be read' }
  return documentsChange(root, git, base, [], added.split('\0').filter(Boolean))
}

const gitIn =
  root =>
  (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
    return r.status === 0 ? r.stdout : null
  }

/** An untracked path's git mode, as far as it matters here: a plain file, or something else. */
function modeOf(abs) {
  const st = lstatSync(abs)
  return st.isFile() && !(st.mode & 0o111) ? PLAIN_FILE : 'other'
}

/** `to`: the commit to compare `base` with; none for the working tree, with its `added` files. */
function documentsChange(root, git, base, to, added = []) {
  const raw = git('diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, ...to)
  const tracked = raw === null ? null : parseRawDiff(raw)
  const listed = git('ls-files', '-z')
  if (!tracked || listed === null) return { why: 'the diff cannot be read' }
  const entries = [
    ...tracked,
    ...added.map(file => ({
      file,
      status: 'A',
      oldMode: NO_FILE,
      newMode: modeOf(path.join(root, file)),
    })),
  ]
  const ownTools = isKitRepository(root)
  const why = needsEveryTest({
    entries,
    before: f => git('show', `${base}:${f}`),
    after: f => (existsSync(path.join(root, f)) ? readFileSync(path.join(root, f), 'utf8') : null),
    // The kit's own `scripts/` are its release tools: no copy has them, and nothing is built from them.
    files: [...listed.split('\0'), ...added].filter(
      f => f && !(ownTools && f.startsWith('scripts/'))
    ),
  })
  return why ? { why } : { base, files: entries.map(e => e.file).sort() }
}
