/**
 * The plugins installed on top of the kit's own makeup: every plugin surface in `.rocketflare.json`
 * and `.rocketflare.local.json` but the vendored `example-feature`. Empty in a kit checkout; kit.yml's
 * "Gate with the CI plugins" job installs published plugins and runs these tests too.
 *
 * A test that pins the kit's exact makeup (its fixtures were recorded with no plugin added) compares
 * what the kit composes WITHOUT these, so an added plugin's own jobs, crons, tables and grants never
 * read as a change to the kit, and the kit's part is still pinned exactly.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { KIT_CRONS, manifestCrons } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { sharedUnits } from '@rocketflare/shared/units'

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

/** `units` without the added plugins' units (a plugin's unit id is its plugin id). */
export function shippedUnits<T extends { id: string }>(units: readonly T[]): T[] {
  return units.filter(u => !ADDED_PLUGINS.has(u.id))
}

/** An added plugin's package folder, repository-relative. */
const packageOf = (id: string) => `packages/plugin-${id}`

/**
 * The repository-relative schema entry of each added plugin that has one: its package's `./schema`
 * export, which the schema barrel's line for it imports.
 */
export function addedPluginSchemaFiles(): string[] {
  return [...ADDED_PLUGINS].flatMap(id => {
    const pkg = path.join(REPO_ROOT, packageOf(id), 'package.json')
    if (!existsSync(pkg)) return []
    const entry = JSON.parse(readFileSync(pkg, 'utf8')).exports?.['./schema']
    return typeof entry === 'string' ? [path.posix.join(packageOf(id), entry)] : []
  })
}

/** The feature keys the added plugins declare (a plugin's flags join the app's registry). */
export const ADDED_FEATURE_KEYS: ReadonlySet<string> = new Set([
  ...sharedUnits.filter(u => ADDED_PLUGINS.has(u.id)).flatMap(u => Object.keys(u.features ?? {})),
  // Newer than the recorded makeup, as an added plugin's flag is (`NEWER_FEATURE_KEYS`, below).
  'integrations',
])

/** The crons the added plugins declare (their package's `plugin.json`) that the kit does not run itself. */
export const ADDED_CRONS: ReadonlySet<string> = new Set(
  [...ADDED_PLUGINS]
    .map(id => path.join(REPO_ROOT, packageOf(id), 'plugin.json'))
    .filter(f => existsSync(f))
    .flatMap(f => manifestCrons(JSON.parse(readFileSync(f, 'utf8'))) as string[])
    .filter(c => !KIT_CRONS.includes(c))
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

/**
 * The example domains the kit's own app composed when its fixtures were recorded. They moved to
 * `packages/kit-examples` (issue #482) and run over the test kit's fixture app, so the kit's app
 * composes none: a makeup pin drops their rows from the record (`isMovedExample`) and keeps the
 * rest exact. What they prove is pinned by their own tests there.
 */
export const MOVED_EXAMPLES: ReadonlySet<string> = new Set(['example-hr', 'example-sales'])

/** Whether `text` (a unit id, a key, a subject, a route, a table) belongs to a moved example. */
export function isMovedExample(text: string): boolean {
  return /example[-_](hr|sales|leave|lead)|Example(Leave|Lead)|example(Hr|Sales|Lead|Leave)/.test(
    text
  )
}

/**
 * `value` (a recorded fixture, parsed JSON) without the moved examples, at any depth: every array
 * item whose JSON names one, and every object entry whose key does, dropped.
 */
export function withoutMovedExamples<T>(value: T): T {
  const named = (v: unknown) => isMovedExample(JSON.stringify(v) ?? '')
  if (Array.isArray(value))
    return value.filter(v => !named(v)).map(v => withoutMovedExamples(v)) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !isMovedExample(k))
        .map(([k, v]) => [k, withoutMovedExamples(v)])
    ) as T
  return value
}
