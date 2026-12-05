/**
 * A Postgres SQL lexer for the destructive-SQL check (`./destructive-sql.mjs`, run by `kit:upgrade`
 * and the replant's database step): enough of the language to tell a keyword
 * from the same word in a comment, a string, a quoted identifier or a dollar-quoted body, and to
 * split a migration file into its statements. Not a parser: the checks built on it read token
 * sequences, and anything they do not recognise they refuse.
 *
 * What it knows (Postgres 17, `standard_conforming_strings` on, as on every supported server):
 * - `--` line comments (drizzle-kit's `--> statement-breakpoint` is one) and nested `/* … *\/`
 *   block comments;
 * - `'…'` strings with `''`, `E'…'` strings with backslash escapes, and the `U&`, `B`, `X` and
 *   `N` prefixes;
 * - `"…"` identifiers with `""`;
 * - `$tag$ … $tag$` dollar quoting (a body is kept, so a caller can lex it in turn), told apart
 *   from `$1` parameters and from `$` inside an identifier;
 * - `;` ends a statement outside all of those.
 * An unterminated comment, string, identifier or dollar quote is an error: the file is refused,
 * never guessed at.
 */

/**
 * @typedef {{ type: 'word', value: string, text: string, start: number, end: number }
 *   | { type: 'ident', value: string, text: string, start: number, end: number }
 *   | { type: 'string', text: string, start: number, end: number }
 *   | { type: 'dollar', body: string, bodyStart: number, text: string, start: number, end: number }
 *   | { type: 'param' | 'number' | 'op' | 'semicolon', text: string, start: number, end: number }
 * } Token
 */

export class SqlLexError extends Error {
  /** @param {string} message @param {number} offset */
  constructor(message, offset) {
    super(message)
    this.name = 'SqlLexError'
    this.offset = offset
  }
}

const WORD_START = /[A-Za-z_\u0080-￿]/
const WORD_PART = /[A-Za-z0-9_$\u0080-￿]/
const DOLLAR_TAG = /^\$([A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/

/** The 1-based line of `offset` in `text`, for messages. */
export function lineOf(text, offset) {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++
  return line
}

/**
 * The tokens of `sql`, comments and whitespace left out.
 * @param {string} sql
 * @returns {Token[]}
 */
export function lex(sql) {
  /** @type {Token[]} */
  const tokens = []
  let i = 0
  const n = sql.length
  while (i < n) {
    const c = sql[i]
    const next = sql[i + 1]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      i = end === -1 ? n : end + 1
      continue
    }
    if (c === '/' && next === '*') {
      const start = i
      let depth = 1
      i += 2
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++
          i += 2
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--
          i += 2
        } else i++
      }
      if (depth > 0)
        throw new SqlLexError(`unterminated /* comment from line ${lineOf(sql, start)}`, start)
      continue
    }
    // String prefixes: E'…' (backslash escapes), U&'…', B'…', X'…', N'…'.
    if (/[EeBbXxNn]/.test(c) && next === "'" && !isWordBefore(sql, i)) {
      const escapes = c === 'E' || c === 'e'
      const end = readString(sql, i + 1, escapes)
      tokens.push({ type: 'string', text: sql.slice(i, end), start: i, end })
      i = end
      continue
    }
    if ((c === 'U' || c === 'u') && next === '&' && (sql[i + 2] === "'" || sql[i + 2] === '"')) {
      if (sql[i + 2] === "'") {
        const end = readString(sql, i + 2, false)
        tokens.push({ type: 'string', text: sql.slice(i, end), start: i, end })
        i = end
      } else {
        const end = readQuoted(sql, i + 2)
        const text = sql.slice(i, end)
        tokens.push({ type: 'ident', value: text, text, start: i, end })
        i = end
      }
      continue
    }
    if (c === "'") {
      const end = readString(sql, i, false)
      tokens.push({ type: 'string', text: sql.slice(i, end), start: i, end })
      i = end
      continue
    }
    if (c === '"') {
      const end = readQuoted(sql, i)
      const text = sql.slice(i, end)
      tokens.push({
        type: 'ident',
        value: text.slice(1, -1).replaceAll('""', '"'),
        text,
        start: i,
        end,
      })
      i = end
      continue
    }
    if (c === '$') {
      if (/[0-9]/.test(next ?? '')) {
        let j = i + 1
        while (j < n && /[0-9]/.test(sql[j])) j++
        tokens.push({ type: 'param', text: sql.slice(i, j), start: i, end: j })
        i = j
        continue
      }
      const tag = DOLLAR_TAG.exec(sql.slice(i))
      if (!tag) {
        tokens.push({ type: 'op', text: c, start: i, end: i + 1 })
        i++
        continue
      }
      const open = tag[0]
      const close = sql.indexOf(open, i + open.length)
      if (close === -1) {
        throw new SqlLexError(`unterminated ${open} quote from line ${lineOf(sql, i)}`, i)
      }
      const end = close + open.length
      tokens.push({
        type: 'dollar',
        body: sql.slice(i + open.length, close),
        bodyStart: i + open.length,
        text: sql.slice(i, end),
        start: i,
        end,
      })
      i = end
      continue
    }
    if (WORD_START.test(c)) {
      let j = i + 1
      while (j < n && WORD_PART.test(sql[j])) j++
      const text = sql.slice(i, j)
      tokens.push({ type: 'word', value: text.toLowerCase(), text, start: i, end: j })
      i = j
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(next ?? ''))) {
      let j = i + 1
      while (j < n && /[0-9.eE_]/.test(sql[j])) j++
      tokens.push({ type: 'number', text: sql.slice(i, j), start: i, end: j })
      i = j
      continue
    }
    if (c === ';') {
      tokens.push({ type: 'semicolon', text: c, start: i, end: i + 1 })
      i++
      continue
    }
    tokens.push({ type: 'op', text: c, start: i, end: i + 1 })
    i++
  }
  return tokens
}

/** Is the character before `i` part of a word (so `e'` there is not a string prefix)? */
function isWordBefore(sql, i) {
  return i > 0 && WORD_PART.test(sql[i - 1])
}

/** The end offset of the string opening at `start` (a `'`). */
function readString(sql, start, escapes) {
  let i = start + 1
  while (i < sql.length) {
    const c = sql[i]
    if (escapes && c === '\\') {
      i += 2
      continue
    }
    if (c === "'") {
      if (sql[i + 1] === "'") {
        i += 2
        continue
      }
      return i + 1
    }
    i++
  }
  throw new SqlLexError(`unterminated string from line ${lineOf(sql, start)}`, start)
}

/** The end offset of the quoted identifier opening at `start` (a `"`). */
function readQuoted(sql, start) {
  let i = start + 1
  while (i < sql.length) {
    if (sql[i] === '"') {
      if (sql[i + 1] === '"') {
        i += 2
        continue
      }
      return i + 1
    }
    i++
  }
  throw new SqlLexError(`unterminated quoted identifier from line ${lineOf(sql, start)}`, start)
}

/**
 * @typedef {{ tokens: Token[], start: number, end: number, line: number, text: string }} Statement
 * `start`..`end` spans the statement in the source, its `;` included when it has one; `text` is
 * the statement as one line: its tokens joined by single spaces, comments gone, which is what a
 * record of explanations matches on.
 */

/**
 * `sql` split into statements at every top-level `;`. Empty statements (a stray `;`) are dropped.
 * @param {string} sql
 * @returns {Statement[]}
 */
export function splitStatements(sql) {
  const tokens = lex(sql)
  /** @type {Statement[]} */
  const out = []
  /** @type {Token[]} */
  let current = []
  const flush = end => {
    if (current.length === 0) return
    const start = /** @type {Token} */ (current[0]).start
    out.push({
      tokens: current,
      start,
      end,
      line: lineOf(sql, start),
      text: current.map(t => t.text).join(' '),
    })
    current = []
  }
  for (const token of tokens) {
    if (token.type === 'semicolon') flush(token.end)
    else current.push(token)
  }
  flush(current.length ? /** @type {Token} */ (current.at(-1)).end : sql.length)
  return out
}
