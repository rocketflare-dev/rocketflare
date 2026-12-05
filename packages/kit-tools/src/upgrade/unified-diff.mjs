/**
 * Unified diffs, as `git diff` writes them: one file's part from two texts (`createFilePatch`) and
 * a whole patch from the parts (`formatPatch`), with repository paths (`--- a/packages/kit-ai/src/x.ts`,
 * `+++ b/…`), a new file from `/dev/null` and a deleted one to it. The upgrade's and the plugin
 * tooling's reports write them beside the files they describe. No binary hunks and no renames.
 *
 * Texts are handled as `latin1` strings, one character per byte, so every byte (a `\r`, a missing
 * final newline, UTF-8 sequences) round-trips exactly.
 */

/** A text's lines, each with its newline (the last one without, when the text has none). */
export function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** Lines of context around each change, as `git diff` writes them. */
export const CONTEXT_LINES = 3

/**
 * True when `bytes` (a Buffer) is binary by git's rule: a NUL byte in its first 8,000 bytes. A
 * diff holds text only, so a binary file is never diffed or merged as text.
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
