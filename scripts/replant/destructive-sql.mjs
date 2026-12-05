/**
 * The replant's destructive-SQL check: reads a generated migration and names every statement
 * that is not plainly additive, so nothing that destroys data or protection runs until a person
 * has said why, in a file reviewed with the migration. The classification itself is kit-tools'
 * (`packages/kit-tools/src/upgrade/destructive-sql.mjs`, which `kit:upgrade` runs too); this
 * module adds the record of explanations and the drops a supplement undoes.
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
import {
  classifyStatement,
  destructiveStatements,
} from '../../packages/kit-tools/src/upgrade/destructive-sql.mjs'
import { splitStatements } from '../../packages/kit-tools/src/upgrade/sql-lexer.mjs'

export { classifyStatement, destructiveStatements }

/** Shortest reason accepted: long enough to say what and why. */
const REASON_MIN = 20
const VAGUE_REASON =
  /^\s*(?:(?:the\s+)?user\s+(?:asked|wanted|requested|said)|as\s+(?:asked|requested)|requested|asked\s+for|needed|required|per\s+(?:the\s+)?(?:user|request)|because\s+(?:i|we)\s+(?:had|needed)\s+to)\b/i

/** What is wrong with a reason as an explanation; empty when it says what and why. */
export function reasonProblems(reason) {
  const text = typeof reason === 'string' ? reason.trim() : ''
  if (text.length < REASON_MIN) {
    return [`the reason must say what changed and why, in at least ${REASON_MIN} characters`]
  }
  if (VAGUE_REASON.test(text))
    return ['the reason must say why the change is needed, not who asked']
  return []
}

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
