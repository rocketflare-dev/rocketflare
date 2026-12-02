/**
 * Status logger. Everything here goes to STDERR so `--json` stdout stays pipe-clean. A status
 * line starts with the app's command in bold cyan (`bin`, from the entry's names); `debug` lines
 * appear only when `<PREFIX>_DEBUG` is set.
 */
import chalk from 'chalk'
import { neutralise } from './output'

export interface Logger {
  info(message: string): void
  success(message: string): void
  warn(message: string): void
  error(message: string): void
  /** Secondary guidance under an info/error line, dimmed. */
  hint(message: string): void
  debug(message: string): void
}

export interface LoggerOptions {
  /** The app's command, prefixed to every status line; none, no prefix. */
  bin?: string
  write?: (line: string) => void
  debug?: boolean
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const write = options.write ?? ((line: string) => process.stderr.write(`${line}\n`))
  const debugEnabled = options.debug ?? false
  const inert = neutralise
  const PREFIX = options.bin ? `${chalk.bold.cyan(options.bin)} ` : ''
  return {
    info: message => write(`${PREFIX}${inert(message)}`),
    success: message => write(`${PREFIX}${chalk.green('✓')} ${inert(message)}`),
    warn: message => write(`${PREFIX}${chalk.yellow('!')} ${inert(message)}`),
    error: message => write(`${PREFIX}${chalk.red('✗')} ${inert(message)}`),
    hint: message => write(chalk.dim(`  ${inert(message)}`)),
    debug: message => {
      if (debugEnabled) write(chalk.dim(`[debug] ${inert(message)}`))
    },
  }
}

/** A logger that records lines instead of printing — for tests. */
export function createMemoryLogger(debug = false): Logger & { lines: string[] } {
  const lines: string[] = []
  const logger = createLogger({ write: line => lines.push(line), debug })
  return Object.assign(logger, { lines })
}
