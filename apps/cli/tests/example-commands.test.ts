/**
 * The example read-list commands as THIS app registers them: `members list`, `keys list` and
 * `activity list` (surface `example-cli-commands` in `.rocketflare.json`). The commands themselves
 * are the kit's (`src/commands/{members,keys,activity}.ts`, tested in `commands.test.ts` and
 * `route-pins-examples.test.ts`); the example is the three registrations in `src/cli.ts`, and this
 * file is how a copy can tell they are there. `pnpm examples remove example-cli-commands` removes
 * the registrations and deletes this file; the command files stay.
 *
 * The entry runs as a process, as a person runs it (`--help` prints and exits before any
 * request).
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const CLI_DIR = join(import.meta.dirname, '..')

/** `--help` output of the entry under tsx; resolves on the process's own exit. */
function help(...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args, '--help'], {
      cwd: CLI_DIR,
      env: { PATH: process.env.PATH },
    })
    let stdout = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.on('error', reject)
    child.on('close', () => resolve(stdout))
  })
}

describe('the example commands this app registers', () => {
  it('lists members, keys and activity, each with its list subcommand and options', async () => {
    const [top, members, keys, activity] = await Promise.all([
      help(),
      help('members', 'list'),
      help('keys', 'list'),
      help('activity', 'list'),
    ])
    for (const name of ['members', 'keys', 'activity']) {
      expect(top, name).toMatch(new RegExp(`^\\s+${name}\\b`, 'm'))
    }
    expect(members).toMatch(/--page <n>/)
    expect(members).toMatch(/--page-size <n>/)
    expect(keys).toMatch(/list API keys/)
    expect(activity).toMatch(/--type <name>/)
  })
})
