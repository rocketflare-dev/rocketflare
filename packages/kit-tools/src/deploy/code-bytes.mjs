/**
 * Code bytes: what the Worker startup budget counts (CONCEPTS §10, "Worker startup"). Private to
 * the build report; types in `code-bytes.d.mts`.
 */
import { parseSync } from 'oxc-parser'

/** The AST keys never walked: positions, and the parent link some parsers add. */
const SKIP = new Set(['start', 'end', 'range', 'loc', 'parent'])

/**
 * The UTF-8 bytes of `code` that are string and template literals (quotes and backticks
 * included), found with oxc. Measured on the kit (CONCEPTS §10, "Worker startup"), a literal costs
 * almost nothing at startup while the same bytes as code do, so the budget counts code bytes:
 * a module's rendered bytes less these. The code is already JavaScript (rendered by the bundler);
 * what does not parse counts what the parser recovered.
 */
export function literalBytes(code) {
  if (!code) return 0
  const { program } = parseSync('module.js', code, { sourceType: 'module' })
  let bytes = 0
  const stack = [program]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) {
      for (const n of node) stack.push(n)
      continue
    }
    if (
      (node.type === 'Literal' && typeof node.value === 'string') ||
      node.type === 'TemplateElement'
    ) {
      bytes += Buffer.byteLength(code.slice(node.start, node.end))
      continue
    }
    for (const key in node) {
      if (SKIP.has(key)) continue
      const value = node[key]
      if (value && typeof value === 'object') stack.push(value)
    }
  }
  return bytes
}
