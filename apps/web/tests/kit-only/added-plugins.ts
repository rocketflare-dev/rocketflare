/**
 * The plugins installed on top of the kit's own makeup: every plugin surface in `.rocketflare.json`
 * and `.rocketflare.local.json` but the vendored `example-feature`. Empty in a kit checkout;
 * kit.yml's "Gate with the CI plugins" job installs published plugins and runs these tests too.
 *
 * A test that pins the kit's own crons compares the tomls WITHOUT the lines `pnpm plugin add`
 * wrote for these plugins, so an added plugin's cron never reads as a change to the kit, and the
 * kit's part is still pinned exactly.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { KIT_CRONS, manifestCrons } from '../../../../scripts/lib/plugin-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const VENDORED_PLUGINS = new Set(['example-feature'])

export const ADDED_PLUGINS: ReadonlySet<string> = new Set(
  ['.rocketflare.json', '.rocketflare.local.json']
    .map(f => path.join(REPO_ROOT, f))
    .filter(f => existsSync(f))
    .flatMap(
      f => (JSON.parse(readFileSync(f, 'utf8')).surfaces ?? []) as { id: string; kind?: string }[]
    )
    .filter(s => s.kind === 'plugin' && !VENDORED_PLUGINS.has(s.id))
    .map(s => s.id)
)

/** The crons the added plugins declare (their anchor `plugin.json`) that the kit does not run itself. */
export const ADDED_CRONS: ReadonlySet<string> = new Set(
  [...ADDED_PLUGINS]
    .map(id => path.join(REPO_ROOT, `apps/web/src/plugins/${id}/plugin.json`))
    .filter(f => existsSync(f))
    .flatMap(f => manifestCrons(JSON.parse(readFileSync(f, 'utf8'))) as string[])
    .filter(c => !(KIT_CRONS as readonly string[]).includes(c))
)

/** A wrangler toml's text without the `[triggers]` lines `pnpm plugin add` wrote for ADDED_CRONS. */
export function withoutAddedCrons(text: string): string {
  return text
    .split('\n')
    .filter(line => {
      const cron = /^\s*"([^"]+)",\s*(#.*)?$/.exec(line)?.[1]
      return cron === undefined || !ADDED_CRONS.has(cron)
    })
    .join('\n')
}
