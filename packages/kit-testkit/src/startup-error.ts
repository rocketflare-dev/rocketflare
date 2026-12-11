/**
 * A startup failure — no `.env.test` loaded (so no `DATABASE_URL`), a migration Postgres refuses,
 * the database down — printed as itself. Rethrown as is, vitest maps its stack through Vite's
 * module runner, which crashed with `TypeError: code.charCodeAt is not a function` and hid the
 * real error (and printed "No test files found"). So the message, the Postgres fields and the
 * cause chain go to stderr first, read without touching `.stack`, and the error rethrown carries
 * a stack set as plain text, which nothing has to map. Used by `packages/kit-testkit/src/setup/setup.ts` (the api
 * projects' globalSetup); unit-tested in `tests/config/startup-error.test.ts`.
 */
/** `code` of the error `ensureTestDatabase` throws for a diverged database it will not drop. */
export const TEST_DB_DIVERGED = 'ROCKETFLARE_TEST_DB_DIVERGED'

export function plainStartupError(
  error: unknown,
  write: (text: string) => void = text => process.stderr.write(text)
): never {
  const lines: string[] = []
  let current: unknown = error
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as { name?: unknown; message?: unknown; code?: unknown; detail?: unknown }
    const name = typeof e.name === 'string' ? e.name : 'Error'
    const message = typeof e.message === 'string' ? e.message : String(current)
    lines.push(`${depth === 0 ? '' : 'caused by: '}${name}: ${message}`)
    if (typeof e.code === 'string') lines.push(`  code: ${e.code}`)
    if (typeof e.detail === 'string') lines.push(`  detail: ${e.detail}`)
    current = (current as { cause?: unknown }).cause
  }
  const hint = hasCode(error, [TEST_DB_DIVERGED])
    ? "Test database setup failed (packages/kit-testkit/src/setup/setup.ts): the database is up, its migrations are not this checkout's."
    : hasCode(error, ['42710', '42P07', '42P06'])
      ? 'Test database setup failed (packages/kit-testkit/src/setup/setup.ts): a migration found its object already there, so the database\'s migration history differs from this checkout\'s journal (a database left by another checkout, or migrated by hand). Drop it (`DROP DATABASE "<its name>"`, the name in DATABASE_URL) and run again: setup creates and migrates it.'
      : 'Test database setup failed (packages/kit-testkit/src/setup/setup.ts). Run the suite through `pnpm test` or a ' +
        '`pnpm web test:*` script — they load apps/web/.env.test — and check the database is up ' +
        '(`pnpm web test:db:up`).'
  const text = [hint, ...lines].join('\n')
  write(`\n✖ ${text}\n\n`)
  const plain = new Error(text)
  plain.stack = text
  throw plain
}

/** True when the error or a cause carries one of `codes` (Postgres's "already exists": 42710 object, 42P07 table, 42P06 schema). */
function hasCode(error: unknown, codes: string[]): boolean {
  let current: unknown = error
  for (let depth = 0; current && depth < 5; depth++) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && codes.includes(code)) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}
