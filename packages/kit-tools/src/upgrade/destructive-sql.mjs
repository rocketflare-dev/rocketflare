/**
 * The destructive-SQL check over a generated migration: names every statement that is not plainly
 * additive, so nothing that destroys data or protection runs unread. `kit:upgrade` runs it over
 * the migration `drizzle-kit generate` writes (each flagged statement an item in the report); the
 * replant's database step builds its record of explanations on it.
 *
 * It is an ALLOW list, not a deny list: a statement passes only when it is one of the forms below,
 * and everything else is flagged with what it is. That way a form nobody thought of is flagged,
 * never waved through.
 *
 * Passes: `CREATE …` (not `OR REPLACE`), `ALTER TABLE` whose every action is `ADD …`,
 * `ALTER COLUMN … SET|DROP DEFAULT`, `… SET|DROP NOT NULL`, `ENABLE|FORCE ROW LEVEL SECURITY` or
 * `VALIDATE CONSTRAINT`, `ALTER TYPE … ADD VALUE`, `COMMENT ON`, `GRANT`, `INSERT`, and `DO`.
 * A dollar-quoted body (a `DO` block, a function) is lexed in turn and flagged when it holds a
 * word that changes or removes something (`DROP`, `TRUNCATE`, `DELETE`, `UPDATE`, `REVOKE`,
 * `DISABLE`, `RENAME`, a column `TYPE` change) or `EXECUTE` (SQL it cannot read). A body can call a
 * function whose effects no text shows; that limit is stated, not hidden.
 *
 * A second list, `reviewStatements`, is what `kit:upgrade` also shows for reading though it is
 * additive: what changes who sees or may write what, or runs code later (`CREATE POLICY`, a
 * `CREATE RULE` or `TRIGGER`, `GRANT`), writes rows (`INSERT`, `ON CONFLICT DO UPDATE` rewriting
 * them), or runs SQL built at run time (`dblink`, `dblink_exec` in a body). The replant's record
 * of explanations covers the first list only.
 */
import { lex, splitStatements } from './sql-lexer.mjs'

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

/** Words in a body that run SQL this check cannot read (EXECUTE is already destructive). */
const DYNAMIC_WORDS = new Set(['dblink', 'dblink_exec'])

/** Does a body (or a body inside it) call one of `DYNAMIC_WORDS`? */
function bodyRunsDynamicSql(body) {
  let tokens
  try {
    tokens = lex(body)
  } catch {
    return false
  }
  if (tokens.some(t => t.type === 'word' && DYNAMIC_WORDS.has(t.value))) return true
  return tokens.some(t => t.type === 'dollar' && bodyRunsDynamicSql(t.body))
}

/** Does `( true )` follow `using` or `with check` among `w`? */
function letsEverythingThrough(w) {
  for (let i = 0; i < w.length; i++) {
    const at = w[i] === 'using' ? i + 1 : w[i] === 'with' && w[i + 1] === 'check' ? i + 2 : -1
    if (at > 0 && w[at] === null && w[at + 1] === 'true' && w[at + 2] === null) return true
  }
  return false
}

/**
 * What an additive statement does that a person should still read: `{ kind, why }`, or null.
 * A statement `classifyStatement` flags is not reviewed again here.
 * @param {import('./sql-lexer.mjs').Statement} statement
 */
export function reviewStatement(statement) {
  if (classifyStatement(statement)) return null
  const w = words(statement.tokens)
  const [first] = w
  const flag = (kind, why) => ({ kind, why })
  for (const t of statement.tokens) {
    const body = t.type === 'dollar' ? t.body : null
    if (body !== null && bodyRunsDynamicSql(body))
      return flag(
        `${(first ?? 'statement').toUpperCase()} with a body`,
        'runs SQL built at run time (dblink), which this check cannot read'
      )
  }
  if (first === 'create') {
    let i = 1
    if (w[i] === 'or' && w[i + 1] === 'replace') i += 2
    if (w[i] === 'constraint') i++
    const what = w[i]
    if (what === 'policy') {
      const restrictive = w.includes('as') && w.includes('restrictive')
      return flag(
        'CREATE POLICY',
        letsEverythingThrough(w)
          ? 'a policy that lets every row through (USING (true) or WITH CHECK (true)): read whom it applies to'
          : restrictive
            ? 'a new restrictive row-level policy: read what it now refuses'
            : 'a new permissive row-level policy: read whom it applies to and which rows it lets through'
      )
    }
    if (what === 'rule') return flag('CREATE RULE', 'rewrites the queries run on a table')
    if (what === 'trigger') return flag('CREATE TRIGGER', 'runs code on every write it names')
    return null
  }
  if (first === 'grant') return flag('GRANT', 'gives a privilege: read to whom, and on what')
  if (first === 'insert') {
    for (let i = 0; i < w.length; i++) {
      if (w[i] === 'on' && w[i + 1] === 'conflict') {
        const doAt = w.indexOf('do', i)
        if (doAt > 0 && w[doAt + 1] === 'update')
          return flag('INSERT … ON CONFLICT DO UPDATE', 'writes rows and rewrites existing ones')
      }
    }
    return flag('INSERT', 'writes rows')
  }
  return null
}

/**
 * Every statement of `sql` that is additive but should be read (`reviewStatement`), in order.
 * Throws `SqlLexError` when the file cannot be read as SQL.
 * @param {string} sql
 * @returns {Flagged[]}
 */
export function reviewStatements(sql) {
  const out = []
  splitStatements(sql).forEach((statement, index) => {
    const found = reviewStatement(statement)
    if (found) out.push({ index: index + 1, line: statement.line, text: statement.text, ...found })
  })
  return out
}
