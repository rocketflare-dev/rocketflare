/** Hand-written types for `test-port.mjs` (the workspace has no `allowJs`). Keep in step with it. */

export const ENV_TEST: string
export const ALLOW_DEFAULT_PORT: string
/** The test database `.env.test`'s `DATABASE_URL` names, and the unset variables it defaulted. */
export function testDatabaseTarget(
  wt: string,
  env?: Record<string, string | undefined>
): {
  host: string
  port: string
  defaulted: { name: string; fallback: string | null }[]
} | null
/** The line naming the test database, and the refusal when it came from an unset variable. */
export function testPortCheck(
  wt: string,
  options: {
    command: string
    allowDefault?: boolean
    env?: Record<string, string | undefined>
  }
): { line: string | null; problem: string | null }
