/** The CLI's one error report (`.claude/rules/kit/cli.md`, "Commands"). */
import { type ApiErrorBody, apiErrorSchema } from '@rocketflare/kit-contracts/errors'
import chalk from 'chalk'
import { CliApiError } from './api'
import { CliError } from './errors'
import { formatJson, neutralise } from './output'

/** The API's error envelope, `statusCode` only when a server answered. */
type CliErrorEnvelope = Omit<ApiErrorBody, 'statusCode'> & { statusCode?: number }

export interface ReportOptions {
  json: boolean
  /** Print an unexpected error's stack under it (`<PREFIX>_DEBUG`). */
  debug?: boolean
  stdout?: (chunk: string) => void
  stderr?: (line: string) => void
}

/**
 * Report a failed command: `error: <message> (<code>)` and the hint on stderr, and under `--json`
 * the error envelope on stdout, so `<bin> --json … | jq .code` reads why it failed.
 *
 * Args:
 *   error: whatever the command threw.
 *   options: `json` from the global flag; `debug` prints an unexpected error's stack.
 */
export function reportError(error: unknown, options: ReportOptions): void {
  const stdout = options.stdout ?? ((chunk: string) => process.stdout.write(chunk))
  const stderr = options.stderr ?? ((line: string) => process.stderr.write(`${line}\n`))
  const envelope = errorEnvelope(error)
  const code = envelope.code ? ` (${envelope.code})` : ''
  stderr(`${chalk.red('error:')} ${neutralise(`${envelope.error}${code}`)}`)
  const hint = humanHint(error, options.debug ?? false)
  if (hint) stderr(chalk.dim(`  ${neutralise(hint)}`))
  if (options.json) stdout(`${formatJson(envelope)}\n`)
}

/** The server's envelope when it sent one, otherwise one built from the error. */
function errorEnvelope(error: unknown): CliErrorEnvelope {
  if (error instanceof CliApiError) {
    const sent = apiErrorSchema.safeParse(error.body)
    // The body as sent: `sent.data` would drop keys the schema does not name.
    if (sent.success) return error.body as ApiErrorBody
    return {
      error: error.message,
      ...(error.status > 0 ? { statusCode: error.status } : {}),
      ...(error.code ? { code: error.code } : {}),
    }
  }
  return { error: error instanceof Error ? error.message : String(error) }
}

function humanHint(error: unknown, debug: boolean): string | undefined {
  if (error instanceof CliError) return error.hint
  if (debug && error instanceof Error) return error.stack
  return undefined
}
