/** The names the kit's CLI entry runs under, and a throwaway home, for the tests that run it. */
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliNames } from '../../../../../packages/kit-cli/src/cli-names'

/**
 * The names the app's own entry (`apps/cli/src/cli.ts`) runs under, for the tests that run it as a
 * process: the app's slug in `.rocketflare.json` (the kit's name in the kit repository), in the
 * four forms the rename writes into the entry. This package is the same in every app, so it reads
 * the app's names rather than carrying them.
 */
export const APP_NAMES: CliNames = (() => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, '../../../../../.rocketflare.json'), 'utf8')
  ) as { kit?: { name?: string }; app?: { slug?: string } | null }
  const slug = manifest.app?.slug ?? manifest.kit?.name ?? 'rocketflare'
  const snake = slug.replaceAll('-', '_')
  return {
    bin: slug,
    envPrefix: snake.toUpperCase(),
    configDir: `.${slug}`,
    apiKeyPrefix: `${snake}_`,
    version: '0.0.0-test',
  }
})()

/** A key in the app's own prefix, for the tests that run the app's entry. */
export const APP_KEY = `${APP_NAMES.apiKeyPrefix}test_0123456789abcdefghijklmnopqrstuvwxyz`

/** A throwaway home directory, removed by `cleanup`. */
export async function tempHome() {
  const dir = await mkdtemp(join(tmpdir(), 'cli-entry-test-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
