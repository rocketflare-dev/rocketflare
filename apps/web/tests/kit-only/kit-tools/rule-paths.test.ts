/**
 * The kit's rules load for the files an app writes: a new domain's, a new plugin's, the app's own.
 * A path pattern that stops matching fails nothing else: the rule just stops loading. The files are
 * written out, not read from the tree, so a layout only an app has is held too.
 *
 * Claude Code reads `paths:` as gitignore patterns: one that matches a folder covers what is in it,
 * and brackets do not mean what a glob's do, so a pattern uses only `*` and `**`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const RULES = path.resolve(__dirname, '../../../../..', '.claude/rules/kit')

const rules = readdirSync(RULES)
  .filter(f => f.endsWith('.md'))
  .map(f => {
    const front = readFileSync(path.join(RULES, f), 'utf8').match(/^---\n([\s\S]*?)\n---/)?.[1]
    const globs = [...(front ?? '').matchAll(/^\s+-\s+"?([^\s"]+)"?\s*$/gm)].map(
      m => m[1] as string
    )
    return { name: f.replace(/\.md$/, ''), globs }
  })

/** The file and every folder it is in. */
const selfAndFolders = (file: string) =>
  file.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))

const loaded = (file: string) =>
  rules
    .filter(r => r.globs.some(g => selfAndFolders(file).some(p => path.matchesGlob(p, g))))
    .map(r => r.name)

describe('the kit’s rules', () => {
  it.each([
    // A domain.
    ['apps/web/src/billing/index.ts', ['domains', 'plugin-server', 'tools', 'worker-startup']],
    ['apps/web/src/billing/public.ts', ['api', 'domains', 'plugin-server', 'worker-startup']],
    ['apps/web/src/billing/server/routes.ts', ['api', 'plugin-server', 'worker-startup']],
    ['apps/web/src/billing/server/jobs/send.ts', ['api', 'plugin-server']],
    ['apps/web/src/billing/server/tools.ts', ['api', 'plugin-server', 'tools']],
    ['apps/web/src/billing/server/tools/find-invoice.ts', ['tools']],
    ['apps/web/src/billing/server/qualify-agent.ts', ['agents', 'api', 'plugin-server']],
    ['apps/web/src/billing/server/agents/x.ts', ['agents', 'api', 'plugin-server']],
    ['apps/web/src/billing/server/entity-types.ts', ['knowledge-facts', 'plugin-server']],
    ['apps/web/src/billing/db/schema.ts', ['database']],
    ['apps/web/src/billing/ui/index.ts', ['ui', 'plugin-ui', 'nav']],
    ['apps/web/src/billing/ui/pages/InvoicesPage.tsx', ['ui']],
    ['packages/shared/src/billing/index.ts', ['api']],
    ['apps/cli/src/billing/index.ts', ['cli']],
    ['apps/web/tests/billing/api/billing.test.ts', ['testing', 'testing-api']],
    ['apps/web/tests/billing/ui/invoices.test.tsx', ['testing']],
    // A plugin: its package, and its scaffold in the app.
    ['packages/plugin-crm/src/server.ts', ['plugin-server', 'tools', 'worker-startup']],
    ['packages/plugin-crm/src/services/contacts.ts', ['plugin-server', 'worker-startup']],
    ['packages/plugin-crm/src/tools/find-contact.ts', ['plugin-server', 'tools']],
    ['packages/plugin-crm/src/agents/score.ts', ['agents', 'plugin-server']],
    ['packages/plugin-crm/src/schema/contacts.ts', ['database', 'plugin-server']],
    ['packages/plugin-crm/src/cli/index.ts', ['cli']],
    ['packages/plugin-crm/src/ui/index.ts', ['ui', 'plugin-ui', 'nav']],
    ['packages/plugin-crm/src/ui/pages/ContactsPage.tsx', ['ui', 'plugin-ui']],
    [
      'packages/plugin-crm/tests/api/contacts.test.ts',
      ['testing', 'testing-api', 'testing-plugins'],
    ],
    ['apps/web/src/plugins/crm/server.ts', ['plugin-server', 'tools', 'worker-startup']],
    ['apps/web/src/plugins/crm/api/routes.ts', ['plugin-server', 'worker-startup']],
    ['apps/web/src/plugins/crm/ui.ts', ['ui', 'plugin-ui', 'nav']],
    ['apps/web/src/plugins/crm/ui/pages/ContactsPage.tsx', ['ui', 'plugin-ui']],
    ['apps/web/src/plugins/crm/tests/api/routes/contacts.test.ts', ['testing', 'testing-api']],
    ['packages/plugin-crm/plugin.json', ['plugin-server']],
    ['packages/plugin-crm/scaffold/apps/web/src/plugins/crm/api/routes.ts', ['plugin-server']],
    [
      'packages/plugin-crm/scaffold/apps/web/src/plugins/crm/ui/pages/ContactsPage.tsx',
      ['ui', 'plugin-ui'],
    ],
    // The app's own.
    ['apps/web/src/app.ts', ['domains', 'plugin-server']],
    ['apps/web/src/app-ui.ts', ['domains', 'plugin-ui']],
    ['packages/shared/src/app.ts', ['domains']],
    ['apps/cli/src/app.ts', ['domains', 'cli']],
    ['apps/web/src/api/services/agents/reply.ts', ['agents', 'api']],
    ['apps/web/src/kit-checks.ts', ['plugin-server']],
    ['apps/web/src/api/routes/reports.ts', ['api', 'worker-startup']],
    ['apps/web/src/ui/pages/ReportsPage.tsx', ['ui']],
    ['apps/web/src/ui/nav.ts', ['ui', 'nav']],
    ['apps/web/src/app-schema.ts', ['database', 'domains']],
    ['apps/web/src/plugins/schema.ts', ['database']],
    ['apps/web/src/plugins/worker-exports.ts', ['cloudflare']],
    ['apps/web/wrangler.staging.toml', ['cloudflare']],
  ])('load with %s', (file, expected) => {
    expect(loaded(file)).toEqual(expect.arrayContaining(expected))
  })

  it.each([
    [
      'apps/web/src/billing/ui/pages/InvoicesPage.tsx',
      ['api', 'plugin-server', 'worker-startup', 'nav'],
    ],
    [
      'apps/web/src/billing/server/routes.ts',
      ['ui', 'plugin-ui', 'tools', 'database', 'agents', 'domains'],
    ],
    ['apps/web/src/ui/pages/ReportsPage.tsx', ['api', 'worker-startup']],
  ])('stay out of %s', (file, unwanted) => {
    for (const name of unwanted) expect(loaded(file)).not.toContain(name)
  })

  it('use only * and ** in a path', () => {
    const odd = rules.flatMap(r =>
      r.globs.filter(g => /[[\]{}!?]/.test(g)).map(g => `${r.name}: ${g}`)
    )
    expect(odd).toEqual([])
  })
})
