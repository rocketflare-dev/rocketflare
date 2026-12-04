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

/**
 * Carry one file part across a release: the part applies to `baseText` exactly (it was made, or
 * last saved, against it), and the release turned `baseText` into `targetText`. Each hunk goes to
 * where the release's own edit script moved its lines: every line the hunk reads (its context and
 * the lines it removes) must be one the release kept, in one run, and the hunk lands on the same
 * lines in `targetText`. A hunk is never searched for, so a block of lines that appears twice
 * cannot pull it to the wrong copy, and one whose lines the release changed or removed fails: the
 * release and the patch changed the same place. Lines added or removed above a hunk move it; the
 * distance is reported.
 *
 * `{ text, offsets }` (each hunk's distance from its header's line), or `{ error, failed }` naming
 * every hunk that cannot be carried: `[{ hunk, header, at }]`, `header` as the patch writes it.
 */
export function applyFilePatchAcross(baseText, targetText, filePart) {
  const header = h => `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`
  if (baseText === targetText) {
    const same = applyFilePatch(targetText, filePart)
    if (!('error' in same)) return { text: same.text, offsets: filePart.hunks.map(() => 0) }
  }
  const before = splitLines(baseText)
  const after = splitLines(targetText)
  // Where the release put each line it kept: base line index → target line index, -1 if changed.
  const kept = new Int32Array(before.length + 1).fill(-1)
  let i = 0
  let j = 0
  for (const step of editScript(before, after)) {
    if (step.op === ' ') {
      kept[i] = j
      i += 1
      j += 1
    } else if (step.op === '-') i += 1
    else j += 1
  }
  kept[before.length] = after.length
  const out = []
  const offsets = []
  const failed = []
  let cursor = 0
  for (const [n, hunk] of filePart.hunks.entries()) {
    const want = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1
    const expected = hunk.lines.filter(l => l.op !== '+').map(l => l.text)
    // A hunk with no old lines (an insert with no context) is placed before the line it names.
    let at = want >= 0 && want <= before.length ? kept[want] : -1
    if (expected.length === 0 && at === -1 && want === 0) at = 0
    let fits = at >= cursor && at + expected.length <= after.length
    for (let k = 0; fits && k < expected.length; k += 1) {
      fits = kept[want + k] === at + k && after[at + k] === expected[k]
    }
    if (!fits) {
      failed.push({ hunk: n + 1, header: header(hunk), at: hunk.oldStart })
      continue
    }
    out.push(...after.slice(cursor, at))
    out.push(...hunk.lines.filter(l => l.op !== '-').map(l => l.text))
    offsets.push(at - want)
    cursor = at + expected.length
  }
  if (failed.length > 0) {
    return {
      error: `hunk${failed.length > 1 ? 's' : ''} ${failed.map(f => f.hunk).join(', ')} of ${filePart.hunks.length}: the release changed or removed the lines ${failed.length > 1 ? 'they need' : 'it needs'}`,
      failed,
    }
  }
  out.push(...after.slice(cursor))
  return { text: out.join(''), offsets }
}

// ------------------------------------------------------------------ writing a patch

/** Lines of context around each change, as `git diff` writes them. */
export const CONTEXT_LINES = 3

/**
 * True when `bytes` (a Buffer) is binary by git's rule: a NUL byte in its first 8,000 bytes. A
 * recorded patch holds text only, so `kit:own <package> patch --save` refuses a binary change.
 */
export function isBinary(bytes) {
  const end = Math.min(bytes.length, 8000)
  for (let i = 0; i < end; i += 1) if (bytes[i] === 0) return true
  return false
}

/**
 * The shortest edit script between two line arrays (Myers' O(ND) algorithm): a list of
 * `{ op: ' ' | '-' | '+', text }` in order, where a line equal on both sides is kept.
 */
function editScript(a, b) {
  const n = a.length
  const m = b.length
  const max = n + m
  const offset = max + 1
  let v = new Int32Array(2 * max + 3)
  const trace = []
  outer: for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x += 1
        y += 1
      }
      v[offset + k] = x
      if (x >= n && y >= m) {
        trace.push(v.slice())
        break outer
      }
    }
  }
  // Walk the trace back from the end to recover the script.
  const out = []
  let x = n
  let y = m
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d -= 1) {
    v = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1
    const prevX = v[offset + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) {
      x -= 1
      y -= 1
      out.push({ op: ' ', text: a[x] })
    }
    if (d === 0) break
    if (x === prevX) {
      y -= 1
      out.push({ op: '+', text: b[y] })
    } else {
      x -= 1
      out.push({ op: '-', text: a[x] })
    }
  }
  while (x > 0 && y > 0) {
    x -= 1
    y -= 1
    out.push({ op: ' ', text: a[x] })
  }
  return out.reverse()
}

/** A diff line: its op, the line without its newline, and the marker when it has none. */
function diffLine(op, text) {
  return text.endsWith('\n') ? `${op}${text}` : `${op}${text}\n\\ No newline at end of file\n`
}

/**
 * One file's part of a patch, as `git diff` writes it, from `oldText` to `newText` (`latin1`
 * strings). `oldText` null is a new file, `newText` null a deleted one. `rel` is the repository
 * path. Empty string when the two are equal. An empty new or deleted file is a header with no
 * hunk, which `parsePatch` and `applyFilePatch` read back exactly.
 */
export function createFilePatch(rel, oldText, newText, { context = CONTEXT_LINES } = {}) {
  if (oldText === newText) return ''
  const header = [
    `diff --git a/${rel} b/${rel}`,
    ...(oldText === null ? ['new file mode 100644'] : []),
    ...(newText === null ? ['deleted file mode 100644'] : []),
    `--- ${oldText === null ? '/dev/null' : `a/${rel}`}`,
    `+++ ${newText === null ? '/dev/null' : `b/${rel}`}`,
  ].join('\n')
  const script = editScript(splitLines(oldText ?? ''), splitLines(newText ?? ''))
  const hunks = []
  let i = 0
  let oldLine = 0
  let newLine = 0
  const positions = script.map(line => {
    const at = { old: oldLine, new: newLine }
    if (line.op !== '+') oldLine += 1
    if (line.op !== '-') newLine += 1
    return at
  })
  while (i < script.length) {
    if (script[i].op === ' ') {
      i += 1
      continue
    }
    const start = Math.max(0, i - context)
    let end = i
    // Extend while the next change is within twice the context of this one's end.
    while (end < script.length) {
      let next = end
      while (next < script.length && script[next].op !== ' ') next += 1
      let gap = next
      while (gap < script.length && script[gap].op === ' ') gap += 1
      if (gap < script.length && gap - next <= 2 * context) end = gap
      else {
        end = Math.min(script.length, next + context)
        break
      }
    }
    const lines = script.slice(start, end)
    const oldCount = lines.filter(l => l.op !== '+').length
    const newCount = lines.filter(l => l.op !== '-').length
    const oldStart = oldCount === 0 ? positions[start].old : positions[start].old + 1
    const newStart = newCount === 0 ? positions[start].new : positions[start].new + 1
    hunks.push(
      `@@ -${oldStart}${oldCount === 1 ? '' : `,${oldCount}`} +${newStart}${newCount === 1 ? '' : `,${newCount}`} @@\n${lines.map(l => diffLine(l.op, l.text)).join('')}`
    )
    i = end
  }
  return `${header}\n${hunks.join('')}`
}

/** A whole patch from its file parts, in the order given; empty parts are left out. */
export function formatPatch(parts) {
  return parts.filter(Boolean).join('')
}
