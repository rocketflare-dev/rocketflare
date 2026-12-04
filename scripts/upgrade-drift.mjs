#!/usr/bin/env node
/**
 * `node scripts/upgrade-drift.mjs <copy> --to <ref>` — run from a KIT checkout against a copy that
 * is mid-upgrade, to sort its rejected files into "rename drift" and "really edited".
 *
 * Why it exists: a copy below 0.44.0 must hop to 0.44.1 with its OWN old upgrader (the 0.46.1
 * note), and that upgrader neither formats the kit files it translates nor 3-way merges. A
 * shorter app name lets Biome join lines `@rocketflare` wrapped and re-sort imports, so a file the
 * copy never touched rejects anyway. From 0.51.1 the upgrader handles this itself (`formatText`,
 * the formatted 3-way merge); this script is the same check for the hop that cannot have it.
 *
 * For each path — by default every `*.rej` in the copy — it compares the copy's file at `--ours`
 * (default HEAD) with the kit's file at `--from`, both translated into the copy's names and
 * formatted by the COPY's Biome over stdin:
 *
 *   drift    identical once translated and formatted: the copy never edited it
 *   edited   the copy differs from the kit's own file: a person decides
 *   no-base  the kit had no file at --from (added by the kit, or a copy-only file)
 *   no-ours  the copy had no file at --ours
 *
 *   --take    write each DRIFT file as the kit's --to version (translated, formatted), delete its
 *             .rej. Never touches an edited file, and never deletes a file the kit removed.
 *   --merge   3-way merge each EDITED file (formatted ours / base / theirs), conflict markers in
 *             place, delete its .rej. Read every result.
 *   --diff    print what an edited file changed against the kit's --from version.
 *   --from    default: `.rocketflare.json` kit.commit, else kit.version (not yet stamped mid-apply)
 *   --kit-git default: the copy's `.upgrade/kit.git` mirror, else this checkout
 *
 * Exit 0 every path is drift (or was taken/merged cleanly) · 1 usage or setup error · 2 a path
 * needs a person (edited, no-base, no-ours, or a merge with conflicts).
 *
 * Kit-only maintainer tooling (`kitOnly`): a copy never carries it, because a copy new enough to
 * have it no longer needs it.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BIOME_FILE_RE, runBiome } from '../packages/kit-tools/src/gate/biome-run.mjs'
import {
  applyReplacements,
  deriveNames,
  isExcluded,
} from '../packages/kit-tools/src/setup/internal/rename-lib.mjs'

const KIT_ROOT = path.resolve(import.meta.dirname, '..')
const SKIP_DIRS = new Set(['node_modules', '.git', '.upgrade', 'dist', '.wrangler', '.turbo'])

/** The verdict for one path from its three texts (null = no such file at that ref). */
export function classify({ ours, base }) {
  if (ours === null) return 'no-ours'
  if (base === null) return 'no-base'
  return ours === base ? 'drift' : 'edited'
}

/** Every `*.rej` under `root`, repo-relative, without the suffix: the files an apply rejected. */
export function rejectedPaths(root) {
  const found = []
  const walk = rel => {
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.posix.join(rel, entry.name))
      } else if (entry.name.endsWith('.rej')) {
        found.push(path.posix.join(rel, entry.name.slice(0, -'.rej'.length)))
      }
    }
  }
  walk('')
  return found.sort()
}

const PROBE = { rel: 'upgrade-drift-probe.ts', text: 'const a = 1\n' }

/** One Biome run over stdin: the formatted text, or null when Biome refused (config, parse). */
function biomeFormat(run, copy, rel, text, configDir) {
  const args = ['check', '--write', `--stdin-file-path=${rel}`]
  if (configDir) args.push(`--config-path=${configDir}`)
  const r = run(copy, args, {
    input: text,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  // An empty answer to a non-empty file is Biome declining, never the file's formatted form.
  const ok =
    !r.error && r.status === 0 && typeof r.stdout === 'string' && (r.stdout !== '' || text === '')
  return ok ? r.stdout : null
}

/**
 * A formatter for the copy, proved on a probe before any file is judged. Mid-apply the copy's
 * `biome.json` is often the kit's NEW one while its installed Biome is still the old release; that
 * Biome refuses the config, every text comes back unformatted, and every reject would read as
 * "edited". So: the copy's own config first, then `oursConfig` (the `biome.json` at `--ours`, the
 * one the installed Biome came with) from a temporary directory, else `{ error }`.
 *
 * Returns `{ format(rel, text), via: 'copy' | 'ours', cleanup() }` or `{ error }`. A single file
 * Biome cannot parse comes back as it was, as before.
 */
export function copyFormatter(copy, { oursConfig = null, run = runBiome } = {}) {
  let configDir = null
  const cleanup = () => {
    if (configDir) rmSync(configDir, { recursive: true, force: true })
  }
  let via = 'copy'
  if (biomeFormat(run, copy, PROBE.rel, PROBE.text, null) === null) {
    if (oursConfig === null) {
      return {
        error: "the copy's Biome refuses its own biome.json, and --ours has none to fall back to",
      }
    }
    configDir = mkdtempSync(path.join(tmpdir(), 'upgrade-drift-biome-'))
    writeFileSync(path.join(configDir, 'biome.json'), oursConfig)
    if (biomeFormat(run, copy, PROBE.rel, PROBE.text, configDir) === null) {
      cleanup()
      return { error: "the copy's Biome refuses both its current biome.json and the one at --ours" }
    }
    via = 'ours'
  }
  const cache = new Map()
  const format = (rel, text) => {
    if (typeof text !== 'string' || !BIOME_FILE_RE.test(rel)) return text
    const key = `${rel}\0${text}`
    if (!cache.has(key)) cache.set(key, biomeFormat(run, copy, rel, text, configDir) ?? text)
    return cache.get(key)
  }
  return { format, via, cleanup }
}

/** The ref the copy's in-progress apply started from: what `.rocketflare.json` still records. */
export function defaultFrom(manifest) {
  return manifest?.kit?.commit || manifest?.kit?.version || null
}

export function parseArgs(argv) {
  const args = { paths: [], take: false, merge: false, diff: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--to') args.to = value()
    else if (a === '--from') args.from = value()
    else if (a === '--ours') args.ours = value()
    else if (a === '--kit-git') args.kitGit = value()
    else if (a === '--take') args.take = true
    else if (a === '--merge') args.merge = true
    else if (a === '--diff') args.diff = true
    else if (a === '--help' || a === '-h') args.help = true
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else if (args.copy === undefined) args.copy = a
    else args.paths.push(a)
  }
  return args
}

const USAGE =
  'usage: node scripts/upgrade-drift.mjs <copy> --to <ref> [--from <ref>] [--ours <ref>]\n' +
  '         [--kit-git <dir>] [--take] [--merge] [--diff] [path...]'

/** `git show <ref>:<path>` in a repository, or null when the path does not exist there. */
function show(gitArgs, ref, rel) {
  const r = spawnSync('git', [...gitArgs, 'show', `${ref}:${rel}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return r.status === 0 ? r.stdout : null
}

/** A unified diff of two texts, labelled `kit/<path>` and `copy/<path>`. */
function textDiff(kitText, copyText, rel) {
  const dir = mkdtempSync(path.join(tmpdir(), 'upgrade-drift-'))
  try {
    writeFileSync(path.join(dir, 'kit'), kitText)
    writeFileSync(path.join(dir, 'copy'), copyText)
    const r = spawnSync(
      'diff',
      ['-u', '--label', `kit/${rel}`, '--label', `copy/${rel}`, 'kit', 'copy'],
      { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    return r.stdout
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** `git merge-file` of three texts: `{ text, conflicts }`. */
function merge3(ours, base, theirs, { from, to }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'upgrade-drift-'))
  try {
    for (const [k, v] of Object.entries({ ours, base, theirs })) writeFileSync(path.join(dir, k), v)
    const r = spawnSync(
      'git',
      [
        'merge-file',
        '-p',
        '-L',
        'this copy',
        '-L',
        `kit ${from}`,
        '-L',
        `kit ${to}`,
        'ours',
        'base',
        'theirs',
      ],
      { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    if (r.status === null || r.status < 0) throw new Error(`git merge-file failed: ${r.stderr}`)
    return { text: r.stdout, conflicts: r.status }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function main(argv, { out = console.log, err = console.error } = {}) {
  let args
  try {
    args = parseArgs(argv)
  } catch (e) {
    err(`error: ${e.message}\n${USAGE}`)
    return 1
  }
  if (args.help) {
    out(USAGE)
    return 0
  }
  if (!args.copy || !args.to) {
    err(`error: a copy directory and --to are required\n${USAGE}`)
    return 1
  }
  const copy = path.resolve(args.copy)
  const manifestPath = path.join(copy, '.rocketflare.json')
  if (!existsSync(manifestPath)) {
    err(`error: ${copy} has no .rocketflare.json — not a copy of the kit`)
    return 1
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!manifest.app?.slug) {
    err('error: .rocketflare.json has no app — this is the kit itself, not a copy')
    return 1
  }
  const from = args.from ?? defaultFrom(manifest)
  if (!from) {
    err('error: .rocketflare.json records no kit version; pass --from')
    return 1
  }
  const ours = args.ours ?? 'HEAD'
  const mirror = path.join(copy, '.upgrade', 'kit.git')
  const kitGit = args.kitGit ? path.resolve(args.kitGit) : existsSync(mirror) ? mirror : KIT_ROOT
  const kitArgs =
    existsSync(path.join(kitGit, 'HEAD')) && !existsSync(path.join(kitGit, '.git'))
      ? ['--git-dir', kitGit]
      : ['-C', kitGit]
  for (const ref of [from, args.to]) {
    const r = spawnSync('git', [...kitArgs, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
    if (r.status !== 0) {
      err(`error: ${ref} is not a commit in ${kitGit} — fetch the kit's tags first`)
      return 1
    }
  }
  if (!existsSync(path.join(copy, 'node_modules', '.bin', 'biome'))) {
    err(`error: no Biome in ${copy}/node_modules — run \`pnpm install\` in the copy first`)
    return 1
  }

  const names = deriveNames(manifest.app.slug, manifest.app.display, {
    domain: manifest.app.domain,
  })
  const paths = args.paths.length > 0 ? args.paths : rejectedPaths(copy)
  if (paths.length === 0) {
    out('No *.rej files in the copy, and no paths given — nothing to compare.')
    return 0
  }
  const formatter = copyFormatter(copy, { oursConfig: show(['-C', copy], ours, 'biome.json') })
  if (formatter.error) {
    err(
      `error: ${formatter.error} — run \`pnpm install\` in the copy, or compare by hand; ` +
        'without a working formatter every reject would read as edited'
    )
    return 1
  }
  if (formatter.via === 'ours') {
    out(
      `note: the copy's Biome refuses its current biome.json (the kit's new one?); formatting with ${ours}'s.`
    )
  }
  try {
    return compare({ args, copy, ours, from, kitArgs, names, paths, formatter, out })
  } finally {
    formatter.cleanup()
  }
}

function compare({ args, copy, ours, from, kitArgs, names, paths, formatter, out }) {
  const prepare = (text, rel) => {
    if (text === null) return null
    const translated = isExcluded(rel) ? text : applyReplacements(text, names).text
    return formatter.format(rel, translated)
  }

  const counts = {}
  let needsPerson = false
  for (const rel of paths) {
    const oursText = show(['-C', copy], ours, rel)
    const oursFmt = oursText === null ? null : formatter.format(rel, oursText)
    const base = prepare(show(kitArgs, from, rel), rel)
    let verdict = classify({ ours: oursFmt, base })
    const rej = path.join(copy, `${rel}.rej`)

    if (verdict === 'drift' && args.take) {
      const theirs = prepare(show(kitArgs, args.to, rel), rel)
      if (theirs === null) {
        out(
          `drift    ${rel} — the kit deleted it at ${args.to}; left in place, delete it once agreed`
        )
        needsPerson = true
      } else {
        writeFileSync(path.join(copy, rel), theirs)
        if (existsSync(rej)) rmSync(rej)
        out(`took     ${rel}`)
        verdict = 'took'
      }
    } else if (verdict === 'edited' && args.merge) {
      const theirs = prepare(show(kitArgs, args.to, rel), rel)
      if (theirs === null) {
        out(`edited   ${rel} — the kit deleted it at ${args.to}; nothing to merge, decide by hand`)
        needsPerson = true
      } else {
        const m = merge3(oursFmt, base, theirs, { from, to: args.to })
        writeFileSync(path.join(copy, rel), m.text)
        if (existsSync(rej)) rmSync(rej)
        out(`merged   ${rel} (${m.conflicts} conflict(s))`)
        if (m.conflicts > 0) needsPerson = true
        verdict = m.conflicts > 0 ? 'merged-conflicts' : 'merged'
      }
    } else {
      const why = {
        drift: '',
        edited: ` — differs from the kit at ${from}`,
        'no-base': ` — the kit had no such file at ${from}`,
        'no-ours': ` — the copy had no such file at ${ours}`,
      }[verdict]
      out(`${verdict.padEnd(8)} ${rel}${why}`)
      if (verdict !== 'drift') needsPerson = true
      if (verdict === 'edited' && args.diff) out(textDiff(base, oursFmt, rel))
    }
    counts[verdict] = (counts[verdict] ?? 0) + 1
  }
  out(
    `\n${paths.length} path(s): ${Object.entries(counts)
      .map(([k, v]) => `${v} ${k}`)
      .join(', ')}`
  )
  if (counts.drift && !args.take) {
    out('Drift files are untouched by the copy: `--take` writes the kit version of each.')
  }
  if (counts.took || counts.merged || counts['merged-conflicts']) {
    out('Resolve any conflict markers, `git add` the files, then run `pnpm gate` in the copy.')
  }
  return needsPerson ? 2 : 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2))
