/**
 * The replant's guidance rules (docs/plans/hybrid-kit-1-0.md §18 "Guidance";
 * docs/plans/hybrid-kit-1-0-phase-b4.md Part 6): where the copy's own text in each old guidance
 * file goes in the 1.0 tree, and how it is written there. Pure: texts and small lookups in, texts
 * and findings out. The command is `./guidance.mjs`.
 *
 * The kit's text never travels: the fresh 1.0 tree brings every `KIT.md`, `.claude/rules/kit/`,
 * the `rf-*` skills and the kit's documents. What travels is the copy's own blocks, found by
 * `separate()` (`packages/kit-tools/src/upgrade/guidance-split.mjs`) against the file at every
 * kit release up to the pin:
 *
 *   old file                          the copy's own text goes to
 *   <dir>/CLAUDE.md, <dir>/AGENTS.md  <dir>/CLAUDE.md, below `@KIT.md` when a KIT.md sits there;
 *                                     parked as docs/app/guidance/<dir>/CLAUDE.parked.md when <dir> is gone from
 *                                     1.0 or now inside a sealed package (an item)
 *   .claude/rules/<name>.md           .claude/rules/app/<name>.md, with the copy's `paths:`
 *   docs/<rest>, SETUP.md, README.md  docs/app/<rest>
 *   .claude/skills/rf-<x>/SKILL.md    docs/app/skills/rf-<x>.md, the app's additions the 1.0 skill
 *                                     tells the agent to read
 *   .claude/skills/rf-<x>/<file>.md   docs/app/kit-edits/.claude/skills/rf-<x>/<file>.md (a non-
 *                                     markdown skill file: its diff, `<file>.diff`)
 *   any other .claude/<file>          docs/app/kit-edits/.claude/<file> (`appFileFor`)
 *
 * Text resembling a kit block (`separate`'s `edited`) is written inside an HTML comment, not
 * loaded, beside the kit block it resembles and the releases that held it. Own text naming a 0.x
 * path that moved gets the 1.0 path where the kit's move gives one; any other 0.x path is left and
 * listed. A rule whose `paths:` glob matches nothing in the 1.0 tree is listed with what it matched
 * before. An app file left over 40,000 characters is listed with its largest sections and a
 * proposed split by directory.
 *
 * Kit repository only (`kitOnly`).
 */
import path from 'node:path'
import { KIT } from '../../packages/kit-tools/src/setup/internal/rename-lib.mjs'
import {
  appFileFor,
  blocksOf,
  frontmatterOf,
  KIT_IMPORT,
  separate,
} from '../../packages/kit-tools/src/upgrade/guidance-split.mjs'

/** The per-file cap Claude Code reads whole (`rf-agent-docs`' `onDemandChars`). */
export const SIZE_LIMIT = 40_000

/** True for a path inside a sealed package (or a plugin package) of the 1.0 tree. */
export const isSealedPath = p => /^packages\/(?:kit|plugin)-[^/]+\//.test(p)

/** True for an auto-loaded guidance file: a CLAUDE.md / AGENTS.md / KIT.md, or a rule. */
export const isAutoLoaded = p =>
  /(^|\/)(CLAUDE|AGENTS|KIT)\.md$/.test(p) || (p.startsWith('.claude/rules/') && p.endsWith('.md'))

/**
 * Where guidance with no loadable home is kept: under `docs/app/guidance/`, a `CLAUDE.md` renamed
 * `CLAUDE.parked.md` so that nothing loads it and no check reads it as an agent's file.
 */
export const parkedPath = p =>
  `docs/app/guidance/${p.replace(/(^|\/)(CLAUDE|AGENTS)\.md$/, '$1CLAUDE.parked.md')}`

const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const join = (dir, name) => (dir ? `${dir}/${name}` : name)

/**
 * Where the copy's own text of the kit guidance file `old` goes:
 * `{ target, kind, parked?, reason? }`. `kind`: `claude-md`, `rule`, `doc`, `skill-edit`,
 * `skill-diff` or `parked`. `has(p)` answers for a file or a directory of the 1.0 tree.
 */
export function guidanceHome(old, { has }) {
  if (/(^|\/)(CLAUDE|AGENTS)\.md$/.test(old)) {
    const dir = dirOf(old)
    if (dir === '' || (has(dir) && !isSealedPath(`${dir}/`))) {
      return { target: join(dir, 'CLAUDE.md'), kind: 'claude-md' }
    }
    return {
      target: parkedPath(join(dir, 'CLAUDE.md')),
      kind: 'parked',
      reason: isSealedPath(`${dir}/`)
        ? `${dir}/ is inside a kit or plugin package in 1.x`
        : `${dir}/ is not in the 1.x tree`,
    }
  }
  if (/^\.claude\/rules\/[^/]+\.md$/.test(old)) return { target: appFileFor(old), kind: 'rule' }
  if (/^\.claude\/skills\/rf-[^/]+\//.test(old)) {
    return old.endsWith('.md')
      ? { target: appFileFor(old), kind: 'skill-edit' }
      : { target: `${appFileFor(old)}.diff`, kind: 'skill-diff' }
  }
  if (old.startsWith('.claude/')) return { target: `docs/app/kit-edits/${old}`, kind: 'skill-edit' }
  return { target: appFileFor(old), kind: 'doc' }
}

/**
 * Where an own guidance file (no kit file at the pin) goes: the same path, unless its folder is
 * gone from 1.0 or now inside a sealed package (then parked under docs/app/guidance/, an item).
 */
export function ownGuidanceHome(p, { has }) {
  const dir = dirOf(p)
  const kept = dir === '' || p.startsWith('.claude/') || p.startsWith('docs/') || has(dir)
  if (kept && !isSealedPath(p)) return { target: p, kind: 'own' }
  return {
    target: parkedPath(p),
    kind: 'parked',
    reason: isSealedPath(p)
      ? `${dir}/ is inside a kit or plugin package in 1.x`
      : `${dir}/ is not in the 1.x tree`,
  }
}

// ---- resemblance -------------------------------------------------------------------------------

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A guidance text with what differs between one app and the kit for no reason of the app's own
 * made equal, for comparing only (never written): a port (`:5633`, `on 5633`, `port 5633`) and the
 * rename's exact domain swap (`foldDomains`). The pilot's "resembles the kit's" blocks were ~60% the kit's text
 * with the app's test port or domain in it. Never changes a line count, so blocks keep their order.
 */
export function normaliseForCompare(text, { domains = [] } = {}) {
  const out = text
    .replace(/(localhost|127\.0\.0\.1):\d{2,5}\b/g, '$1:<port>')
    .replace(/(^|[\s(`'"])(:)\d{4,5}\b/g, '$1$2<port>')
    .replace(/\b(on|port|ports|host port) \d{4,5}\b/gi, '$1 <port>')
  return foldDomains(out, domains)
}

/**
 * `text` with each of `domains` made `<domain>`, for comparing only: the rename's exact swap (it
 * put the app's domain where the kit named its own, and kept a host's labels: `app.rocketflare.dev`
 * became `app.acme.example`). A host's labels are never folded, so `crm.acme.example` and
 * `app.rocketflare.dev` stay different: the app's own host is an edit of the app's.
 */
export function foldDomains(text, domains) {
  let out = text
  for (const d of domains.filter(Boolean)) {
    out = out.replace(new RegExp(`(?<![\\w-])${escapeRe(d)}(?![\\w-])`, 'g'), '<domain>')
  }
  return out
}

/**
 * The domains a comparison makes equal: the app's and the kit's own. The rename put the app's
 * domain where the kit's text named its own (`updating rocketflare.dev's changelog`), and the
 * kit's releases are read with the kit's: a block differing only there is the kit's text, not an
 * edit for the app to settle.
 */
export function compareDomains(appDomain) {
  return [...new Set([appDomain, ...KIT.domains].filter(Boolean))]
}

/**
 * `separate` (the kit's guidance split) over normalised texts (`normaliseForCompare`), answered
 * with the copy's own blocks: a block that differs from a kit release's only by a port or the
 * app's domain counts as the kit's. `{ app, edited, kit }` like `separate`.
 */
export function separateNormalised(local, kitTexts, options = {}) {
  const n = t => normaliseForCompare(t, options)
  const s = separate(
    n(local),
    kitTexts.map(t => (typeof t === 'string' ? n(t) : t))
  )
  const normal = blocksOf(n(local))
  const original = blocksOf(local)
  if (normal.length !== original.length) return separate(local, kitTexts)
  const out = { app: [], edited: [], kit: s.kit }
  let ai = 0
  let ei = 0
  for (let i = 0; i < normal.length; i++) {
    if (ai < s.app.length && s.app[ai].text === normal[i].text) {
      out.app.push(original[i])
      ai += 1
    } else if (ei < s.edited.length && s.edited[ei].text === normal[i].text) {
      out.edited.push(original[i])
      ei += 1
    }
  }
  return out
}

const norm = s => s.replace(/\s+/g, ' ').trim()
const words = s => new Set(s.toLowerCase().match(/[a-z0-9_]+/g) ?? [])
function overlap(a, b) {
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const w of a) if (b.has(w)) common += 1
  return common / (a.size + b.size - common)
}

/**
 * For each block of `edited`, the kit block it resembles most and the releases holding that block:
 * `[{ block, kit: { text, releases: [version] } | null, score }]`. `releases` is
 * `[{ release, text }]`, oldest first.
 */
export function resemblances(edited, releases) {
  const kit = new Map()
  for (const { release, text } of releases) {
    for (const b of blocksOf(text)) {
      if (b.kind === 'heading') continue
      const k = norm(b.text)
      if (!kit.has(k)) kit.set(k, { text: b.text, words: words(b.text), releases: [] })
      const e = kit.get(k)
      if (!e.releases.includes(release)) e.releases.push(release)
    }
  }
  return edited.map(block => {
    const w = words(block.text)
    let best = null
    let score = 0
    for (const e of kit.values()) {
      const s = overlap(w, e.words)
      if (s > score) {
        score = s
        best = e
      }
    }
    return {
      block,
      kit: best ? { text: best.text, releases: best.releases } : null,
      score: Math.round(score * 100) / 100,
    }
  })
}

/** "0.51.0", "0.40.0 and 0.51.0", "0.40.0 to 0.51.0, 3 releases". */
export function releaseSpan(list) {
  if (list.length === 0) return 'no release'
  if (list.length === 1) return list[0]
  if (list.length === 2) return `${list[0]} and ${list[1]}`
  return `${list[0]} to ${list[list.length - 1]}, ${list.length} releases`
}

// ---- paths in own text -------------------------------------------------------------------------

/** The path-like tokens of `text` under one of `roots` (top-level folders), with positions. */
export function pathTokens(text, roots) {
  if (roots.length === 0) return []
  const alt = roots.map(r => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`(?<![\\w@./-])((?:${alt})/[\\w@.\\-/\\[\\]]*[\\w\\]/])`, 'g')
  return [...text.matchAll(re)].map(m => ({ token: m[1], index: m.index }))
}

/**
 * `text` with each 0.x kit path the kit moved given its 1.0 path: `{ text, rewritten: [{ from,
 * to }], stale: [path] }`. `lookup(token)` answers `{ to }` (rewrite), `{ stale: true }` (a 0.x
 * kit path with no single 1.0 path) or null (leave it: it exists in 1.0, or is not a kit path).
 * A glob (`*`) is never rewritten.
 */
export function rewritePaths(text, roots, lookup) {
  const rewritten = []
  const stale = []
  let out = ''
  let at = 0
  for (const { token, index } of pathTokens(text, roots)) {
    if (token.includes('*')) continue
    const r = lookup(token)
    if (!r) continue
    if (r.stale) {
      if (!stale.includes(token)) stale.push(token)
      continue
    }
    out += text.slice(at, index) + r.to
    at = index + token.length
    if (!rewritten.some(x => x.from === token)) rewritten.push({ from: token, to: r.to })
  }
  return { text: out + text.slice(at), rewritten, stale }
}

/** A sealed package's internal source (an `internal` folder under `packages/kit-<pkg>/src`): never a guide's path. */
export const SEALED_INTERNAL = /^packages\/kit-[^/]+\/src\/(?:.*\/)?internal(?:\/|$)/

/**
 * The lookup `rewritePaths` takes, over the kit's path map and the 1.0 tree: a path the 1.0 tree
 * has is left; a 0.x kit file or folder that moved to one place gets it, unless that place is a
 * sealed package's internal source (the app's text would send an agent into code it may not
 * import or edit: stale, for the review); any other 0.x kit path is stale; anything else (the
 * app's own paths) is left.
 */
export function pathLookup(map, has) {
  return token => {
    const bare = token.replace(/\/$/, '')
    const slash = token.endsWith('/') ? '/' : ''
    if (has(bare)) return null
    if (map.isPinFile(bare)) {
      const h = map.file(bare)
      return h.path && !h.split && !SEALED_INTERNAL.test(h.path) ? { to: h.path } : { stale: true }
    }
    if (map.isPinDir(bare)) {
      const to = map.dir(bare)
      return to && !SEALED_INTERNAL.test(to) ? { to: `${to}${slash}` } : { stale: true }
    }
    return null
  }
}

// ---- rules' paths ------------------------------------------------------------------------------

/** A rule glob as `rf-agent-docs`' check reads it (double and single stars, ?, braces; a folder matches below). */
export function ruleGlob(glob) {
  let re = ''
  let brace = 0
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += glob[i + 2] === '/' ? 2 : 1
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else if (c === '{') {
      re += '(?:'
      brace += 1
    } else if (c === '}' && brace > 0) {
      re += ')'
      brace -= 1
    } else if (c === ',' && brace > 0) re += '|'
    else re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&')
  }
  return new RegExp(`^${re}(?:/.*)?$`)
}

/** A rule's `paths:` globs (a list or a one-line array), or null when it has none. */
export function rulePaths(text) {
  const fm = frontmatterOf(text)
  if (!fm) return null
  const lines = fm.split('\n')
  const out = []
  let inPaths = false
  let seen = false
  for (const line of lines) {
    const key = /^([A-Za-z_-]+):\s*(.*)$/.exec(line)
    if (key) {
      inPaths = key[1] === 'paths'
      if (inPaths) seen = true
      if (inPaths && key[2].trim() !== '') {
        for (const g of key[2].replace(/^\[|\]$/g, '').split(','))
          if (g.trim()) out.push(unquote(g))
      }
      continue
    }
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && inPaths) out.push(unquote(item[1]))
  }
  return seen ? out : null
}
const unquote = s => s.trim().replace(/^(['"])(.*)\1$/, '$2')

/**
 * Each glob of a rule that matches no file of `now` (the 1.0 tree and the app's own files): `[{
 * glob, before: n, sample: [path], wentTo: [{ where, files }] }]`. `before` is what the glob
 * matched in the copy; `wentTo` groups those files by where 1.0 has them (`home(old)` → path or
 * null).
 */
export function deadGlobs(globs, { now, before, home }) {
  const out = []
  for (const g of globs ?? []) {
    const re = ruleGlob(g)
    if (now.some(p => re.test(p))) continue
    const matched = before.filter(p => re.test(p))
    const groups = new Map()
    for (const p of matched) {
      const to = home(p)
      const where = to === null ? '(gone in 1.x)' : (sealedRoot(to) ?? dirOf(to))
      groups.set(where, (groups.get(where) ?? 0) + 1)
    }
    out.push({
      glob: g,
      before: matched.length,
      sample: matched.slice(0, 3),
      wentTo: [...groups]
        .map(([where, files]) => ({ where, files }))
        .sort((a, b) => b.files - a.files),
    })
  }
  return out
}
const sealedRoot = p => /^(packages\/(?:kit|plugin)-[^/]+)\//.exec(p)?.[1] ?? null

// ---- writing -----------------------------------------------------------------------------------

const commentSafe = s => s.replaceAll('-->', '--&gt;')

/**
 * The base an app file starts from when the 1.0 tree does not have it: `@KIT.md` for a CLAUDE.md
 * beside a KIT.md, a rule's front matter for a rule, else nothing.
 */
export function baseFor(home, { kitBeside, frontmatter }) {
  if (home.kind === 'claude-md' && kitBeside) return `${KIT_IMPORT}\n`
  if (home.kind === 'rule') return frontmatter
  return ''
}

/** A table's separator row: `|---|:--:|`. */
const SEPARATOR_ROW = /^\|[\s|:-]*\|?$/

/**
 * `blocks` (of `text`) with each table row placed in its table in `text`: `table` (the line its
 * table starts on, so rows of two tables are never joined), `separator` on a row that heads a
 * table (the separator row under it), and `header` on any other row (`{ text, separator }`, the
 * table's header and separator rows). The split counts a separator row, and a header row it
 * matched, as the kit's and drops them; `renderAppFile` puts them back so the table still renders.
 */
export function withTableSeparators(blocks, text) {
  const lines = String(text ?? '').split('\n')
  let from = 0
  return blocks.map(b => {
    if (b.kind !== 'row') return b
    let at = lines.indexOf(b.text, from)
    if (at < 0) at = lines.indexOf(b.text)
    if (at < 0) return b
    from = at + 1
    let start = at
    while (start > 0 && /^\s*\|/.test(lines[start - 1])) start -= 1
    const below = lines[start + 1]
    const separator = below !== undefined && SEPARATOR_ROW.test(below.trim()) ? below : undefined
    const out = { ...b, table: start }
    if (at === start) return separator ? { ...out, separator } : out
    if (separator && at > start + 1) out.header = { text: lines[start], separator }
    return out
  })
}

/**
 * The app file: `base` (what 1.0 has there, or `baseFor`), then the copy's own blocks (`own`, as
 * loaded text, each run after a comment naming the kit heading it sat under), then the blocks
 * resembling kit text (`resembled`, from `resemblances`) inside one comment, each beside the kit
 * block it resembles and the releases that held it. Nothing to add → `base` unchanged.
 */
export function renderAppFile(base, { own, resembled }, { source, pin, release }) {
  if (own.length === 0 && resembled.length === 0) return base
  const head = base.replace(/\n*$/, '')
  const parts = head ? [head] : []
  if (own.length > 0) {
    parts.push(
      `<!-- replant ${release}: this app's own text from ${source} (kit ${pin}), carried here. The kit's text for it comes with the release. -->`
    )
    let lastHeading
    let lastRow = false
    for (let i = 0; i < own.length; i++) {
      const b = own[i]
      if (b.kind !== 'heading' && b.heading !== lastHeading && b.heading) {
        parts.push(`<!-- under the kit's "${commentSafe(b.heading)}" -->`)
        lastRow = false
      }
      lastHeading = b.kind === 'heading' ? b.text.replace(/^#+\s*/, '').trim() : b.heading
      // A table's rows stay one table: no blank line between them, and its separator row (which
      // the split counts as the kit's) back under the header it followed.
      const row = b.kind === 'row'
      const next = own[i + 1]
      const sep =
        row && b.separator && !(next?.kind === 'row' && SEPARATOR_ROW.test(next.text.trim()))
          ? `\n${b.separator}`
          : ''
      // Rows of two tables are two tables; a run of rows below a header the app did not write
      // gets that header and separator back.
      const sameTable = row && lastRow && own[i - 1]?.table === b.table
      const header =
        row && !sameTable && b.header ? `${b.header.text}\n${b.header.separator}\n` : ''
      if (sameTable) parts[parts.length - 1] += `\n${b.text}${sep}`
      else parts.push(`${header}${b.text}${sep}`)
      lastRow = row
    }
  }
  if (resembled.length > 0) {
    const lines = [
      `<!-- replant ${release}: text in ${source} that resembles the kit's but differs: an edit`,
      "of the kit's text, or an older release's wording. Not loaded. If a line still matters, write it",
      "above as this app's own; then delete this comment.",
    ]
    for (const r of resembled) {
      lines.push('', "The copy's text:", ...commentSafe(r.block.text).split('\n'))
      if (r.kit) {
        lines.push(
          '',
          `resembles the kit's (kit ${releaseSpan(r.kit.releases)}, ${Math.round(r.score * 100)}% of words shared):`,
          ...commentSafe(r.kit.text).split('\n')
        )
      }
    }
    lines.push('-->')
    parts.push(lines.join('\n'))
  }
  return `${parts.join('\n\n')}\n`
}

// ---- size ---------------------------------------------------------------------------------------

/**
 * A file over `SIZE_LIMIT`: its largest sections (by `#`/`##` heading) and, for each, the folder
 * its paths name most, as the proposed home of that section (`<folder>/CLAUDE.md`): `{ chars,
 * sections: [{ heading, chars, folder }] }`. `folderOk(dir)` answers whether a folder may hold
 * the app's CLAUDE.md (in the 1.0 tree, outside sealed packages). Never splits anything.
 *
 * A folder is proposed only where its CLAUDE.md still loads for the files the text is about: a
 * subfolder of the file's own folder, never `docs/` (a CLAUDE.md there loads only for the docs).
 * The pilot's plugin `CLAUDE.md` had its one section sent to `docs/plugins/CLAUDE.md`, where the
 * plugin's files never load it.
 */
export function sizeReport(file, text, { roots, folderOk, top = 5 }) {
  const sections = []
  let current = { heading: '(before the first heading)', text: '' }
  for (const line of text.split('\n')) {
    if (/^#{1,2}\s/.test(line)) {
      sections.push(current)
      current = { heading: line.replace(/^#+\s*/, '').trim(), text: '' }
    }
    current.text += `${line}\n`
  }
  sections.push(current)
  const own = dirOf(file)
  const loadsHere = d => (own === '' || d.startsWith(`${own}/`)) && !/^docs(?:\/|$)/.test(d)
  const ranked = sections
    .filter(s => s.text.trim() !== '')
    .map(s => {
      const counts = new Map()
      for (const { token } of pathTokens(s.text, roots)) {
        let d = token.endsWith('/') ? token.replace(/\/$/, '') : dirOf(token)
        while (d && !folderOk(d)) d = dirOf(d)
        if (!d || d === own || !loadsHere(d)) continue
        counts.set(d, (counts.get(d) ?? 0) + 1)
      }
      const folder = [...counts].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]
      return { heading: s.heading, chars: s.text.length, folder: folder ? folder[0] : null }
    })
    .sort((a, b) => b.chars - a.chars)
    .slice(0, top)
  return { chars: text.length, own, sections: ranked }
}

/** The proposal lines for an oversized file. */
export function sizeProposal(file, report) {
  return [
    `${file}: ${report.chars.toLocaleString('en-GB')} characters (over ${SIZE_LIMIT.toLocaleString('en-GB')}, the per-file cap; the tail is not read). Largest sections:`,
    ...report.sections.map(
      s =>
        `  ${s.chars.toLocaleString('en-GB').padStart(7)}  "${s.heading}" → ${s.folder ? `move to ${s.folder}/CLAUDE.md` : report.own ? `names no subfolder of ${report.own}/: shorten it, or split it into CLAUDE.md files in the subfolders it is about (one there loads for their files; a file under docs/ never loads for code)` : 'names no folder: keep it, shorten it, or move it to docs/app/ and link it'}`
    ),
  ]
}

const LINK_INLINE = /(\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g
const LINK_DEFINITION = /^(\s{0,3}\[[^\]]+\]:\s*)(\S+)/gm

/**
 * `text` moved from the file `from` to the file `to` (repository paths), its relative markdown
 * links (inline, images, reference definitions) rebased so each still names the same file. A URL,
 * an anchor, a `mailto:`, a root-absolute path, a target in an inline code span, and one that
 * climbs out of the repository are left as they are.
 */
export function rebaseLinks(text, from, to) {
  const fromDir = path.posix.dirname(from)
  const toDir = path.posix.dirname(to)
  if (fromDir === toDir) return text
  const rebase = target => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || /^[#/<]/.test(target)) return target
    const cut = target.search(/[#?]/)
    const file = cut < 0 ? target : target.slice(0, cut)
    const suffix = cut < 0 ? '' : target.slice(cut)
    if (file === '') return target
    const resolved = path.posix.normalize(path.posix.join(fromDir, file))
    if (resolved === '..' || resolved.startsWith('../')) return target
    return `${path.posix.relative(toDir, resolved) || '.'}${suffix}`
  }
  return text
    .split(/(`[^`\n]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(LINK_INLINE, (_, open, target, close) => `${open}${rebase(target)}${close}`)
            .replace(LINK_DEFINITION, (_, head, target) => `${head}${rebase(target)}`)
    )
    .join('')
}
