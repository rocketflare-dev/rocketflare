/**
 * The replant's destructive-SQL check: reads a generated migration and names every statement
 * that is not plainly additive, so nothing that destroys data or protection runs until a person
 * has said why, in a file reviewed with the migration.
 *
 * It is an ALLOW list, not a deny list: a statement passes only when it is one of the forms below,
 * and everything else is flagged with what it is. That way a form nobody thought of is refused,
 * never waved through.
 *
 * Passes: `CREATE …` (not `OR REPLACE`), `ALTER TABLE` whose every action is `ADD …`,
 * `ALTER COLUMN … SET|DROP DEFAULT`, `… SET|DROP NOT NULL`, `ENABLE|FORCE ROW LEVEL SECURITY` or
 * `VALIDATE CONSTRAINT`, `ALTER TYPE … ADD VALUE`, `COMMENT ON`, `GRANT`, `INSERT`, and `DO`.
 * A dollar-quoted body (a `DO` block, a function) is lexed in turn and refused when it holds a
 * word that changes or removes something (`DROP`, `TRUNCATE`, `DELETE`, `UPDATE`, `REVOKE`,
 * `DISABLE`, `RENAME`, a column `TYPE` change) or `EXECUTE` (SQL it cannot read). A body can call a
 * function whose effects no text shows; that limit is stated, not hidden.
 *
 * The explanations live beside the migration, `<migration>.explained.json`:
 *
 *     { "statements": [ { "statement": "<the statement as this check prints it>", "reason": "…" } ] }
 *
 * matched on the statement's text, so a statement that changes needs explaining again, and an
 * entry that matches nothing is refused too: the record says exactly what the migration does.
 */
import { existsSync, readFileSync } from 'node:fs'
import { reasonProblems } from '../../packages/kit-tools/src/upgrade/ownership.mjs'
import { lex, splitStatements } from './sql-lexer.mjs'

/** The record of explanations for `<name>.sql`. */
export const EXPLAINED_SUFFIX = '.explained.json'

/**
 * Drops drizzle-kit writes that a 1.0 SQL supplement undoes on every migrate: the replant takes
 * the statement out of its generated migration and reports it, as the kit did in its own `0046`.
 * `apps/web/tests/kit-only/replant-database.test.ts` proves each supplement recreates its object.
 */
export const SUPERSEDED_DROPS = Object.freeze([
  Object.freeze({
    table: 'ai_usage',
    constraint: 'ai_usage_agent_run_id_agent_runs_id_fk',
    unit: 'kit:agents',
    supplement: 'ai-usage-agent-run-fk',
  }),
])

/** Words that mean a body changes or removes something. */
const BODY_WORDS = new Set([
  'drop',
  'truncate',
  'delete',
  'update',
  'revoke',
  'disable',
  'rename',
  'execute',
])
/** `ON DELETE`, `FOR UPDATE`, `BEFORE DELETE`…: the word names an event, not an action. */
const EVENT_BEFORE = new Set(['on', 'for', 'before', 'after', 'or', 'of'])

/** @param {import('./sql-lexer.mjs').Token[]} tokens */
function words(tokens) {
  return tokens.map(t => (t.type === 'word' ? t.value : null))
}

/** The tokens split at top-level commas (outside parentheses). */
function splitActions(tokens) {
  /** @type {any[][]} */
  const out = [[]]
  let depth = 0
  for (const t of tokens) {
    if (t.type === 'op' && t.text === '(') depth++
    if (t.type === 'op' && t.text === ')') depth--
    if (depth === 0 && t.type === 'op' && t.text === ',') out.push([])
    else out[out.length - 1]?.push(t)
  }
  return out.filter(a => a.length > 0)
}

/**
 * Why a dollar-quoted body is not plainly additive, or null.
 * @param {string} body
 */
function bodyProblem(body) {
  let tokens
  try {
    tokens = lex(body)
  } catch (error) {
    return `its body cannot be read (${/** @type {Error} */ (error).message})`
  }
  const w = words(tokens)
  for (let i = 0; i < w.length; i++) {
    const word = w[i]
    if (!word) continue
    if (BODY_WORDS.has(word)) {
      if ((word === 'delete' || word === 'update') && EVENT_BEFORE.has(w[i - 1] ?? '')) continue
      if (
        word === 'drop' &&
        (w[i + 1] === 'default' || (w[i + 1] === 'not' && w[i + 2] === 'null'))
      )
        continue
      return `its body holds ${word.toUpperCase()}`
    }
    if (
      word === 'type' &&
      (w[i - 1] === 'data' || w.slice(Math.max(0, i - 3), i).includes('column'))
    )
      return 'its body changes a column type'
  }
  for (const t of tokens) {
    if (t.type === 'dollar') {
      const inner = bodyProblem(t.body)
      if (inner) return inner
    }
  }
  return null
}

/**
 * Why one `ALTER TABLE` action is not additive, or null.
 * @param {(string | null)[]} w the action's words (null for a non-word token)
 */
function alterTableActionProblem(w) {
  const [a, b, c, d] = w
  if (a === 'add') return null
  if (a === 'validate' && b === 'constraint') return null
  if ((a === 'enable' || a === 'force') && b === 'row' && c === 'level' && d === 'security')
    return null
  if (a === 'alter') {
    // ALTER [COLUMN] <name> …: the action words after the name.
    const rest = b === 'column' ? w.slice(3) : w.slice(2)
    const [x, y, z] = rest
    if ((x === 'set' || x === 'drop') && y === 'default') return null
    if ((x === 'set' || x === 'drop') && y === 'not' && z === 'null') return null
    if (x === 'type' || (x === 'set' && y === 'data' && z === 'type')) {
      return 'changes a column type (the data may not survive it)'
    }
    return `ALTER COLUMN … ${rest.filter(Boolean).slice(0, 3).join(' ').toUpperCase()}`
  }
  if (a === 'drop' && b === 'constraint') return 'drops a constraint'
  if (a === 'drop') return 'drops a column and its data'
  if (a === 'disable' || (a === 'no' && b === 'force'))
    return 'turns row-level security or a trigger off'
  if (a === 'rename') return 'renames (code that names the old name stops working)'
  return `${w.filter(Boolean).slice(0, 3).join(' ').toUpperCase()} is not an additive action`
}

/**
 * What a statement does that is not plainly additive: `{ kind, why }`, or null when it passes.
 * @param {import('./sql-lexer.mjs').Statement} statement
 */
export function classifyStatement(statement) {
  const w = words(statement.tokens)
  const [first, second] = w
  const flag = (kind, why) => ({ kind, why })
  // A body may be dollar-quoted or, for DO and a function, a plain string: both are read.
  const bodied =
    first === 'do' || (first === 'create' && (w.includes('function') || w.includes('procedure')))
  for (const t of statement.tokens) {
    let body = null
    if (t.type === 'dollar') body = t.body
    else if (t.type === 'string' && bodied) {
      if (!t.text.startsWith("'")) {
        return flag(
          `${(first ?? '').toUpperCase()} with a body`,
          'its body is a prefixed string this check does not read'
        )
      }
      body = t.text.slice(1, -1).replaceAll("''", "'")
    }
    if (body === null) continue
    const problem = bodyProblem(body)
    if (problem) return flag(`${(first ?? 'statement').toUpperCase()} with a body`, problem)
  }
  switch (first) {
    case 'create':
      if (second === 'or' && w[2] === 'replace') {
        return flag('CREATE OR REPLACE', 'replaces an existing definition')
      }
      return null
    case 'comment':
    case 'grant':
    case 'insert':
    case 'do':
      return null
    case 'alter': {
      if (second === 'table') {
        let i = 2
        while (w[i] === 'if' || w[i] === 'exists' || w[i] === 'only') i++
        // The table name: one token, or schema . name.
        i++
        if (statement.tokens[i]?.text === '.') i += 2
        const problems = splitActions(statement.tokens.slice(i))
          .map(action => alterTableActionProblem(words(action)))
          .filter(Boolean)
        return problems.length ? flag('ALTER TABLE', problems.join('; ')) : null
      }
      if (second === 'type' && w.includes('add') && w.includes('value')) return null
      if (second === 'policy')
        return flag('ALTER POLICY', 'changes who a policy applies to, or what it allows')
      return flag(
        `ALTER ${(second ?? '').toUpperCase()}`,
        'is not an additive statement this check recognises'
      )
    }
    case 'drop': {
      const two = ['materialized', 'foreign', 'event', 'text', 'access', 'operator']
      const what = w.slice(1, two.includes(w[1] ?? '') ? 3 : 2).filter(Boolean)
      return flag(
        `DROP ${what.join(' ').toUpperCase()}`,
        w[1] === 'policy' || w[1] === 'role' || w[1] === 'user' || w[1] === 'owned'
          ? 'removes protection'
          : 'removes an object and whatever it holds'
      )
    }
    case 'truncate':
      return flag('TRUNCATE', 'deletes every row')
    case 'delete':
      return flag('DELETE', 'deletes rows')
    case 'update':
      return flag('UPDATE', 'rewrites rows')
    case 'revoke':
      return flag('REVOKE', 'removes a privilege')
    default:
      return flag(
        (first ?? statement.tokens[0]?.text ?? '?').toUpperCase(),
        'is not an additive statement this check recognises'
      )
  }
}

/**
 * @typedef {{ index: number, line: number, text: string, kind: string, why: string }} Flagged
 */

/**
 * Every statement of `sql` that is not plainly additive, in order. Throws `SqlLexError` when the
 * file cannot be read as SQL.
 * @param {string} sql
 * @returns {Flagged[]}
 */
export function destructiveStatements(sql) {
  const out = []
  splitStatements(sql).forEach((statement, index) => {
    const found = classifyStatement(statement)
    if (found) out.push({ index: index + 1, line: statement.line, text: statement.text, ...found })
  })
  return out
}

/**
 * `sql` with the drops a supplement undoes taken out (each statement, its `;` and the drizzle-kit
 * breakpoint after it), and the statements taken: `{ text, removed: [{ text, by }] }`. Nothing
 * else in the file changes.
 * @param {string} sql
 * @param {readonly { table: string, constraint: string, unit: string, supplement: string }[]} [drops]
 */
export function removeSupersededDrops(sql, drops = SUPERSEDED_DROPS) {
  const removed = []
  let text = sql
  // From the end, so earlier offsets stay true.
  for (const statement of splitStatements(sql).reverse()) {
    const t = statement.tokens
    const v = t.map(x =>
      x.type === 'word' ? x.value : x.type === 'ident' ? `"${x.value}"` : x.text
    )
    let i = 2
    if (v[0] !== 'alter' || v[1] !== 'table') continue
    while (v[i] === 'if' || v[i] === 'exists' || v[i] === 'only') i++
    let table = v[i]
    if (v[i + 1] === '.' && v[i] === '"public"') {
      table = v[i + 2]
      i += 2
    }
    if (v[i + 1] !== 'drop' || v[i + 2] !== 'constraint') continue
    let j = i + 3
    if (v[j] === 'if' && v[j + 1] === 'exists') j += 2
    const name = v[j]
    if (t.length !== j + 1) continue
    const drop = drops.find(d => `"${d.table}"` === table && `"${d.constraint}"` === name)
    if (!drop) continue
    let end = statement.end
    const after = /^[ \t]*(?:\r?\n)?[ \t]*-->[ \t]*statement-breakpoint[ \t]*(?:\r?\n)?/.exec(
      text.slice(end)
    )
    if (after) end += after[0].length
    else {
      const newline = /^[ \t]*\r?\n/.exec(text.slice(end))
      if (newline) end += newline[0].length
    }
    text = text.slice(0, statement.start) + text.slice(end)
    removed.unshift({
      text: statement.text,
      by: `${drop.unit} SQL supplement '${drop.supplement}'`,
    })
  }
  return { text, removed }
}

/**
 * The record of explanations at `file`: `{ entries, problems }`. A missing file is no entries.
 * @param {string} file
 */
export function readExplanations(file) {
  if (!existsSync(file)) return { entries: [], problems: [] }
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return {
      entries: [],
      problems: [`${file} is not JSON: ${/** @type {Error} */ (error).message}`],
    }
  }
  const list = data?.statements
  if (!Array.isArray(list)) {
    return {
      entries: [],
      problems: [`${file}: \`statements\` must be a list of { statement, reason }`],
    }
  }
  const entries = []
  const problems = []
  list.forEach((entry, i) => {
    if (typeof entry?.statement !== 'string' || entry.statement.trim() === '') {
      problems.push(
        `${file}: statements[${i}].statement must be the statement as the check prints it`
      )
      return
    }
    for (const p of reasonProblems(entry.reason))
      problems.push(`${file}: statements[${i}].reason: ${p}`)
    entries.push({ statement: entry.statement, reason: entry.reason })
  })
  return { entries, problems }
}

/**
 * The check: the flagged statements of `sql`, which of them the record explains, which it does
 * not, and the record's entries that match nothing. `ok` only when every flagged statement is
 * explained, the record has no problems and no stale entry.
 * @param {{ sql: string, explanations?: { entries: { statement: string, reason: string }[], problems: string[] } }} input
 */
export function checkMigration({ sql, explanations = { entries: [], problems: [] } }) {
  const flagged = destructiveStatements(sql)
  const byText = new Map(explanations.entries.map(e => [e.statement, e]))
  const explained = []
  const unexplained = []
  for (const f of flagged) {
    const entry = byText.get(f.text)
    if (entry) explained.push({ ...f, reason: entry.reason })
    else unexplained.push(f)
  }
  const flaggedTexts = new Set(flagged.map(f => f.text))
  const stale = explanations.entries.filter(e => !flaggedTexts.has(e.statement))
  return {
    ok: unexplained.length === 0 && stale.length === 0 && explanations.problems.length === 0,
    flagged,
    explained,
    unexplained,
    stale,
    problems: explanations.problems,
  }
}
