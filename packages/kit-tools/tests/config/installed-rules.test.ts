/**
 * What an app can break about the plugins it installed (`installed-rules.mjs`, which the gate's
 * plugins check and `pnpm plugin check` both run), and what `plugin add` and `upgrade` refuse: each
 * rule against a small app that is whole until the test breaks one thing.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  installedPluginFindings,
  installRefusals,
} from '../../src/plugins/internal/installed-rules.mjs'
import { BARRELS } from '../../src/plugins/internal/plugin-lib.mjs'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const plugin = (id: string, more: object = {}) => ({
  id,
  version: '1.0.0',
  package: `@rocketflare/plugin-${id}`,
  schema: { tables: [`${id}_rows`] },
  ...more,
})

/** An app with `orders` and `stock`, each wired with a server, a schema and a UI. */
function app() {
  const root = mkdtempSync(path.join(tmpdir(), 'rf-installed-rules-'))
  roots.push(root)
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  const ids = ['orders', 'stock']
  const surface = (id: string) => ({
    id,
    kind: 'plugin',
    package: `@rocketflare/plugin-${id}`,
    anchor: `packages/plugin-${id}/plugin.json`,
    source: { version: '1.0.0' },
  })
  const record = (surfaces: string[]) =>
    write(
      '.rocketflare.json',
      json({
        format: 1,
        kit: { repo: 'https://github.com/rocketflare-dev/rocketflare.git', version: '1.0.0' },
        app: { slug: 'acme', display: 'Acme' },
        surfaces: surfaces.map(surface),
      })
    )
  record(ids)
  write(
    'pnpm-lock.yaml',
    `importers:\n\n${ids.map(id => `  packages/plugin-${id}:\n    x: 1\n`).join('\n')}`
  )
  for (const id of ids) {
    write(`packages/plugin-${id}/plugin.json`, json(plugin(id)))
    write(
      `packages/plugin-${id}/package.json`,
      json({
        name: `@rocketflare/plugin-${id}`,
        exports: {
          './server': './src/server.ts',
          './schema': './src/schema.ts',
          './ui': './src/ui.ts',
        },
      })
    )
    write(`packages/plugin-${id}/src/server.ts`, tool(`${id}_list`))
  }
  const list = (kind: 'server' | 'ui', suffix: string, from: string[]) =>
    `${from.map(id => `import { ${id}${suffix} } from '@rocketflare/plugin-${id}/${kind}'`).join('\n')}\n\n` +
    `export const ${BARRELS[kind].constName} = [${from.map(id => `${id}${suffix}`).join(', ')}] as const\n`
  const wire = {
    server: (from: string[]) => write(BARRELS.server.file, list('server', 'Server', from)),
    ui: (from: string[]) => write(BARRELS.ui.file, list('ui', 'Ui', from)),
    schema: (from: string[]) =>
      write(
        BARRELS.schema.file,
        `${from.map(id => `export * from '@rocketflare/plugin-${id}/schema'`).join('\n')}\n`
      ),
  }
  for (const w of Object.values(wire)) w(ids)
  const found = () =>
    installedPluginFindings(root).map(f => `${f.severity}${f.choice ? '?' : ''} ${f.key}`)
  return { root, write, record, wire, found }
}
const tool = (name: string) => `export const t = defineTool({ name: '${name}', title: 'List' })\n`

describe('what an app can break about its installed plugins', () => {
  it('finds nothing in an app that is whole', () => {
    expect(app().found()).toEqual([])
  })

  it('a plugin copied in and never finished', () => {
    const t = app()
    t.write('pnpm-lock.yaml', 'importers:\n\n  packages/plugin-orders:\n    x: 1\n')
    expect(t.found()).toEqual(['fail stock:unfinished'])
  })

  it('a barrel line taken out: harm where it loses a table, the app’s choice where it hides a page', () => {
    const t = app()
    t.wire.schema(['stock'])
    t.wire.ui(['orders'])
    expect(t.found()).toEqual(['fail orders:barrel:schema', 'fail? stock:barrel:ui'])
  })

  it('a plugin whose requirement was removed, or is older than it needs', () => {
    const t = app()
    const needs = (requires: object) =>
      t.write('packages/plugin-orders/plugin.json', json(plugin('orders', { requires })))
    needs({ plugins: ['stock'] })
    expect(t.found()).toEqual([])
    needs({ plugins: [{ id: 'stock', minVersion: '2.0.0' }] })
    expect(t.found()).toEqual(['fail orders:requires'])
    needs({ plugins: ['stock'] })
    t.record(['orders'])
    expect(t.found()).toContain('fail orders:requires')
  })

  it('a folder deleted by hand, and a manifest that does not parse', () => {
    const t = app()
    rmSync(path.join(t.root, 'packages/plugin-orders'), { recursive: true })
    t.write('packages/plugin-stock/plugin.json', '{')
    expect(t.found()).toEqual(['fail orders:anchor', 'fail stock:manifest-json'])
  })

  it('two plugins with a tool of one name, and a settings file nothing can read', () => {
    const t = app()
    t.write('packages/plugin-stock/src/server.ts', tool('orders_list'))
    t.write('.claude/settings.json', '{ "hooks": ')
    expect(t.found()).toEqual(['fail claude-settings', 'fail stock:tool-clash:orders_list'])
  })
})

describe('what `plugin add` and `upgrade` refuse before they write', () => {
  const refusals = (t: ReturnType<typeof app>, pluginJson: { id: string }) =>
    installRefusals(t.root, pluginJson)

  it('nothing, for a release that fits, or a later release of an installed one', () => {
    const t = app()
    expect(refusals(t, plugin('bills', { requires: { plugins: ['orders'] } }))).toEqual([])
    expect(refusals(t, plugin('orders'))).toEqual([])
  })

  it('a requirement the app lacks, a reserved secret, and another plugin’s table', () => {
    const t = app()
    const problems = refusals(
      t,
      plugin('bills', {
        requires: { plugins: ['ledger'] },
        vars: [{ key: 'CLOUDFLARE_API_TOKEN', secret: true }],
        schema: { tables: ['bills_rows', 'stock_rows'] },
      })
    )
    expect(problems).toHaveLength(3)
    expect(problems[0]).toContain("plugin 'ledger' is required")
    expect(problems[1]).toContain('CLOUDFLARE_API_TOKEN')
    expect(problems[2]).toContain("the table stock_rows, which 'stock' also declares")
  })
})
