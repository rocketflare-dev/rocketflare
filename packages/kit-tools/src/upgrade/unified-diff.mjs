/**
 * Unified diffs, the format of `patches/<package>.patch`: parse one, and apply one file's part to
 * a text, forwards or in reverse, with no fuzz (every hunk must sit exactly where it says).
 *
 * The patch format a recorded patch keeps: what `git diff` writes from the shipped package to the
 * patched one, with repository paths (`--- a/packages/kit-ai/src/x.ts`, `+++ b/…`), a new file
 * from `/dev/null` and a deleted one to it; `git apply patches/kit-ai.patch` applies it to a shipped
 * tree. No binary hunks and no renames (a rename is a deletion and an addition).
 *
 * Texts are handled as `latin1` strings, one character per byte, so every byte (a `\r`, a missing
 * final newline, UTF-8 sequences) round-trips exactly.
 */

/** A diff line's `@@ -a,b +c,d @@` header; a count left out is 1. */
const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** `a/packages/x` → `packages/x`; `/dev/null` → null. A timestamp after a tab is dropped. */
function headerPath(raw, prefix) {
  const value = raw.split('\t')[0]
  if (value === '/dev/null') return null
  return value.startsWith(prefix) ? value.slice(prefix.length) : value
}

/**
 * The file parts of a unified diff: `{ files: [{ oldPath, newPath, hunks }] }`, or `{ error }`.
 * `oldPath` is null for a new file, `newPath` null for a deleted one. Each hunk is
 * `{ oldStart, oldLines, newStart, newLines, lines: [{ op: ' ' | '-' | '+', text }] }`, where `text`
 * is the line with its newline, or without one when the diff marks it `\ No newline at end of file`.
 */
export function parsePatch(patch) {
  const lines = patch.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const files = []
  let file = null
  let hunk = null
  // Lines a hunk still expects on its old and new sides: inside a hunk, a line is the hunk's
  // whatever it starts with (a removed `-- x` reads `--- x`), so headers count only outside one.
  let oldLeft = 0
  let newLeft = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const op = line[0] ?? ' '
      if (op === '\\') {
        const last = hunk.lines.at(-1)
        if (!last) return { error: `line ${i + 1}: a no-newline marker before any line` }
        last.text = last.text.slice(0, -1)
        continue
      }
      if (op !== ' ' && op !== '-' && op !== '+') {
        return { error: `line ${i + 1}: the hunk ends early (${oldLeft}/${newLeft} lines left)` }
      }
      hunk.lines.push({ op, text: `${line.slice(1)}\n` })
      if (op !== '+') oldLeft -= 1
      if (op !== '-') newLeft -= 1
      continue
    }
    if (hunk && line.startsWith('\\')) {
      const last = hunk.lines.at(-1)
      if (!last) return { error: `line ${i + 1}: a no-newline marker before any line` }
      last.text = last.text.slice(0, -1)
      continue
    }
    if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      file = {
        oldPath: headerPath(line.slice(4), 'a/'),
        newPath: headerPath(lines[i + 1].slice(4), 'b/'),
        hunks: [],
      }
      if (file.oldPath === null && file.newPath === null) {
        return { error: `line ${i + 1}: both sides are /dev/null` }
      }
      files.push(file)
      hunk = null
      i += 1
      continue
    }
    if (line.startsWith('@@')) {
      const m = HUNK_RE.exec(line)
      if (!m || !file) return { error: `line ${i + 1}: a hunk header outside a file part` }
      hunk = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      }
      oldLeft = hunk.oldLines
      newLeft = hunk.newLines
      file.hunks.push(hunk)
      continue
    }
    if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) {
      return { error: `line ${i + 1}: a binary patch, which a recorded patch cannot hold` }
    }
    // `diff --git`, `index`, `new file mode` and the like: headers this reader does not need.
    hunk = null
  }
  if (hunk && (oldLeft > 0 || newLeft > 0)) {
    return { error: `the last hunk ends early (${oldLeft}/${newLeft} lines left)` }
  }
  for (const f of files) {
    for (const [n, h] of f.hunks.entries()) {
      const old = h.lines.filter(l => l.op !== '+').length
      const now = h.lines.filter(l => l.op !== '-').length
      if (old !== h.oldLines || now !== h.newLines) {
        return {
          error: `${f.newPath ?? f.oldPath}: hunk ${n + 1} counts ${h.oldLines}/${h.newLines} lines but holds ${old}/${now}`,
        }
      }
    }
  }
  return { files }
}

/** A text's lines, each with its newline (the last one without, when the text has none). */
export function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/**
 * Apply one file part to `text` (`latin1`; '' for a file that does not exist on the source side).
 * Forwards turns the old side into the new; `reverse` turns the new side back into the old. Every
 * hunk must match exactly at its line: `{ text }`, or `{ error }` naming the first hunk that does not.
 */
export function applyFilePatch(text, filePart, { reverse = false } = {}) {
  const source = splitLines(text)
  const from = reverse ? '+' : '-'
  const to = reverse ? '-' : '+'
  const out = []
  let cursor = 0
  for (const [n, hunk] of filePart.hunks.entries()) {
    const start = reverse ? hunk.newStart : hunk.oldStart
    const count = reverse ? hunk.newLines : hunk.oldLines
    // A side of no lines names the line BEFORE the change (`@@ -0,0 +1,3 @@` for a new file).
    const at = count === 0 ? start : start - 1
    if (at < cursor || at + count > source.length) {
      return { error: `hunk ${n + 1} does not fit the file (line ${start})` }
    }
    out.push(...source.slice(cursor, at))
    const expected = hunk.lines.filter(l => l.op !== to).map(l => l.text)
    for (let k = 0; k < expected.length; k += 1) {
      if (source[at + k] !== expected[k]) {
        return { error: `hunk ${n + 1} does not match at line ${at + k + 1}` }
      }
    }
    out.push(...hunk.lines.filter(l => l.op !== from).map(l => l.text))
    cursor = at + count
  }
  out.push(...source.slice(cursor))
  return { text: out.join('') }
}
