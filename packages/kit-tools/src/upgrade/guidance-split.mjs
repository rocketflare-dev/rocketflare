/**
 * The guidance split (docs/CONCEPTS.md §13): which agent guidance file is the kit's and which the
 * app's, and how a copy's own text is found in a kit file before `kit:upgrade` replaces it whole.
 * Pure and dependency-free, like everything under `scripts/lib/`; `scripts/upgrade.mjs` reads the
 * files and writes the results.
 *
 * A kit-owned file (`guidance.kit` in `packages/kit-tools/kit.json`) the copy edited is merged by
 * `kit:upgrade` with the kit's change (`planScaffold`), or left with a suggestion where that
 * conflicts. To take the target release's text whole, whatever the copy wrote into it is SEPARATED
 * first: the file is cut into
 * blocks (a paragraph, a list item, a table row, a heading, a fenced block), and a block equal to
 * one of any kit release's version of the file is the kit's and dropped. The rest is the copy's,
 * and goes to the app's file (`appFileFor`): as loaded text when it resembles no kit block (the
 * app's own), inside an HTML comment for a person when it does (an edit of kit text, which may be a
 * correction the kit has since made itself, or a stale line from an older release).
 */

import { matchesAny } from './internal/upgrade-lib.mjs'

/** @typedef {{ kit: string[], app: string[] }} Guidance */

/** `'kit'`, `'app'` or null: who owns `rel` under `guidance` (the target release's lists). */
export function guidanceOwner(rel, guidance) {
  if (!guidance) return null
  if (matchesAny(rel, guidance.kit ?? [])) return 'kit'
  if (matchesAny(rel, guidance.app ?? [])) return 'app'
  return null
}

/** The import a split `CLAUDE.md` opens with. */
export const KIT_IMPORT = '@KIT.md'

/** True when `text` imports `KIT.md` on a line of its own (the split has reached this file). */
export const importsKit = text => text.split('\n').some(l => l.trim() === KIT_IMPORT)

/**
 * Where the app's half of a kit-owned file lives: a `KIT.md`'s sibling `CLAUDE.md`, a kit rule's
 * namesake in `.claude/rules/app/`, a kit document's in `docs/app/`, a kit skill's `SKILL.md` in
 * `docs/app/skills/<skill>.md` (the app's additions, which the kit skill tells the agent to read),
 * and any other skill file a copy under `docs/app/kit-edits/` for a person to turn into a skill of
 * the app's own.
 */
export function appFileFor(kitPath) {
  const dir = kitPath.includes('/') ? kitPath.slice(0, kitPath.lastIndexOf('/')) : ''
  if (/(^|\/)KIT\.md$/.test(kitPath)) return dir ? `${dir}/CLAUDE.md` : 'CLAUDE.md'
  if (kitPath.startsWith('.claude/rules/kit/'))
    return `.claude/rules/app/${kitPath.slice('.claude/rules/kit/'.length)}`
  // A rule at its pre-split path (`.claude/rules/<name>.md`) moves under `app/` the same way.
  if (/^\.claude\/rules\/[^/]+\.md$/.test(kitPath))
    return `.claude/rules/app/${kitPath.slice('.claude/rules/'.length)}`
  const additions = skillAdditionsFor(kitPath)
  if (additions) return additions
  if (kitPath.startsWith('.claude/skills/')) return `docs/app/kit-edits/${kitPath}`
  if (kitPath.startsWith('docs/')) return `docs/app/${kitPath.slice('docs/'.length)}`
  return `docs/app/${kitPath}`
}

/**
 * The app's additions to a skill: `docs/app/skills/<skill>.md` for `.claude/skills/<skill>/SKILL.md`,
 * else null. Every kit skill tells the agent to read that file before it starts, so the app's
 * lines there are loaded with the skill and the skill itself stays the kit's to replace.
 */
export function skillAdditionsFor(skillPath) {
  const skill = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(skillPath)
  return skill ? `docs/app/skills/${skill[1]}.md` : null
}

/** A rule's frontmatter (`---` … `---`, with its newline), or ''. */
export function frontmatterOf(text) {
  if (!text.startsWith('---\n')) return ''
  const end = text.indexOf('\n---', 4)
  if (end === -1) return ''
  const close = text.indexOf('\n', end + 4)
  return close === -1 ? `${text}\n` : text.slice(0, close + 1)
}

const LIST_ITEM = /^\s{0,3}(?:>\s*)?(?:[-*+]|\d+[.)])\s/
const TABLE_ROW = /^\s*\|/
const HEADING = /^#{1,6}\s/
const FENCE = /^\s*(```|~~~)/

/**
 * `text` cut into blocks, in order: `{ text, kind, heading }`. A fenced block is one block whatever
 * it holds; each table row, list item (with its indented continuation lines) and heading is one; a
 * paragraph is the lines between blank lines. `heading` is the nearest heading above, for context.
 * Frontmatter is not a block (a rule's `paths:` belong to the rule, not to its text).
 */
export function blocksOf(text) {
  const lines = text.slice(frontmatterOf(text).length).split('\n')
  const blocks = []
  let current = null
  let heading = null
  const close = () => {
    if (current) blocks.push({ ...current, text: current.lines.join('\n') })
    current = null
  }
  const open = (kind, line) => {
    close()
    current = { kind, lines: [line], heading }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (FENCE.test(line)) {
      const marker = line.trim().slice(0, 3)
      open('fence', line)
      while (++i < lines.length) {
        current.lines.push(lines[i])
        if (lines[i].trim().startsWith(marker)) break
      }
      close()
      continue
    }
    if (line.trim() === '') {
      close()
      continue
    }
    if (HEADING.test(line)) {
      open('heading', line)
      close()
      heading = line.replace(/^#+\s*/, '').trim()
      continue
    }
    if (TABLE_ROW.test(line)) {
      open('row', line)
      close()
      continue
    }
    if (LIST_ITEM.test(line)) {
      open('item', line)
      continue
    }
    if (current) current.lines.push(line)
    else open('para', line)
  }
  close()
  return blocks.map(({ lines: _lines, ...b }) => b)
}

const norm = s => s.replace(/\s+/g, ' ').trim()
const words = s => new Set(s.toLowerCase().match(/[a-z0-9_]+/g) ?? [])

/** Share of the two word sets they have in common (Jaccard). */
function overlap(a, b) {
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const w of a) if (b.has(w)) common += 1
  return common / (a.size + b.size - common)
}

/** At or above this word overlap with a kit block, a block is an edit of it rather than the app's own. */
export const EDITED_THRESHOLD = 0.6

/**
 * The copy's own blocks of `local`, against `kitTexts` (every kit version of the file the copy may
 * have started from, translated into the copy's names): `{ app, edited, kit }` — `app` and
 * `edited` are block lists in file order, `kit` the count of blocks dropped as the kit's. A table's
 * separator row (`|---|`) is the kit's; a heading is never `edited`.
 */
export function separate(local, kitTexts) {
  const known = new Set()
  const kitWords = []
  for (const t of kitTexts) {
    if (typeof t !== 'string') continue
    for (const b of blocksOf(t)) {
      const k = norm(b.text)
      if (known.has(k)) continue
      known.add(k)
      kitWords.push(words(b.text))
    }
  }
  const out = { app: [], edited: [], kit: 0 }
  for (const b of blocksOf(local)) {
    const k = norm(b.text)
    if (known.has(k) || /^\|[\s|:-]*\|?$/.test(k)) {
      out.kit += 1
      continue
    }
    // A heading the kit does not have is the app's: a two-word title shares its words with too
    // many kit headings (`## My App` with the kit's `# My App`) for the overlap to mean anything.
    const w = words(b.text)
    const close = b.kind !== 'heading' && kitWords.some(kw => overlap(w, kw) >= EDITED_THRESHOLD)
    ;(close ? out.edited : out.app).push(b)
  }
  return out
}

/** `-->` closes an HTML comment early: written so it cannot. */
const commentSafe = s => s.replaceAll('-->', '--&gt;')

/**
 * The app file's text with the copy's separated blocks appended: `base` is the app file as it is
 * (or the kit's stub when it is being created), `source` the kit file they came from, `release`
 * the version that moved them. Own text is appended as loaded text, each run of blocks after an
 * HTML comment naming the kit heading it sat under; edited kit text inside one comment for a
 * person. Nothing to add → `base` unchanged.
 */
export function appendSeparated(base, { app, edited }, { source, release }) {
  if (app.length === 0 && edited.length === 0) return base
  const parts = [base.replace(/\n*$/, '')]
  if (app.length > 0) {
    parts.push(
      `<!-- kit:upgrade ${release} moved this app's own text here from \`${source}\`, which the kit now replaces whole. -->`
    )
    let lastHeading
    for (const b of app) {
      if (b.kind !== 'heading' && b.heading !== lastHeading && b.heading)
        parts.push(`<!-- under the kit's "${commentSafe(b.heading)}" -->`)
      lastHeading = b.kind === 'heading' ? b.text.replace(/^#+\s*/, '').trim() : b.heading
      parts.push(b.text)
    }
  }
  if (edited.length > 0) {
    parts.push(
      [
        `<!-- kit:upgrade ${release}: text in \`${source}\` that resembles the kit's but differs —`,
        "an edit of the kit's text, or an older release's wording. Not loaded. If a line still",
        "matters, write it above as this app's own; then delete this comment.",
        '',
        ...edited
          .map(b => commentSafe(b.text))
          .join('\n\n')
          .split('\n'),
        '-->',
      ].join('\n')
    )
  }
  return `${parts.join('\n\n')}\n`
}
