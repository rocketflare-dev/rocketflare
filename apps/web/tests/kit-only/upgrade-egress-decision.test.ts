/**
 * The `tool-egress` manual decision (`scripts/lib/egress-decision.mjs`, `kit:upgrade --decide`):
 * every app-owned tool without an `egress` answer, a proposal per tool read from its handler with
 * the line it rests on, and one confirmation that writes them all.
 *
 * The read is driven over a fixture app — a domain with `defineTool` calls (one handler reaching
 * `fetch` through an import, one only the database), a core `as Tool[]` list (one database read,
 * one that hands work to a queue), a terminal tool, an answered tool and a published plugin's tree
 * that is never read. Then `scripts/upgrade.mjs` end to end, over a local kit whose 0.49.0 note
 * names the decision: a jump from 0.46.0 and a hop from 0.48.0 both list it, and `--decide`
 * writes the answers. Real git, local repositories only.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  EGRESS_DECISION_FILE,
  scanAppTools,
  unansweredAppTools,
  writeEgressAnswers,
} from '../../../../scripts/lib/egress-decision.mjs'

const REPO = path.resolve(__dirname, '../../../..')
const MANIFEST = readdirSync(REPO).find(f => /^\.[a-z0-9-]+\.json$/.test(f) && !f.includes('local'))

const DOMAIN_INDEX =
  "import { defineDomain } from '@/plugins/api'\nexport const orders = defineDomain({ id: 'orders' })\n"
const DOMAIN_TOOLS = `import { defineTool, rows } from '@/plugins/api'
import { z } from 'zod'
import { notifyCustomer } from './mail'

export const ordersTools = (ctx: any) => [
  defineTool({
    name: 'orders_notify',
    description: 'Tell the customer their order shipped.',
    schema: z.object({ id: z.string() }),
    handler: async input => notifyCustomer(input.id),
  }),
  defineTool({
    name: 'orders_list',
    description: 'List open orders.',
    schema: z.object({}),
    handler: async () => JSON.stringify(rows(await ctx.db.execute('select 1'))),
  }),
  defineTool({
    name: 'orders_count',
    description: 'Count them.',
    egress: false,
    schema: z.object({}),
    handler: async () => '1',
  }),
]
`
const DOMAIN_MAIL = `export async function notifyCustomer(id: string) {
  const res = await fetch('https://mail.example.com/send', { method: 'POST', body: id })
  return res.ok ? 'sent' : 'failed'
}
`
const CORE_TOOLS = `import type { Tool } from '../../ai/agent-loop'
import { z } from 'zod'

export const appTools = (ctx: any, env: any) =>
  [
    {
      name: 'app_lookup',
      description: 'Look a customer up.',
      schema: z.object({}),
      handler: async () => {
        const found = await ctx.db.select().from(customers)
        return JSON.stringify(found)
      },
    },
    {
      name: 'app_sync',
      description: 'Sync the ledger.',
      schema: z.object({}),
      handler: async () => {
        await env.JOBS_QUEUE.send({ type: 'ledger.sync' })
        return 'queued'
      },
    },
    { name: 'app_finish', description: 'The answer.', schema: z.object({}) },
  ] as Tool[]
`
const PUBLISHED = `export const t = { name: 'web_fetch', description: 'x', schema, handler: async () => fetch(u) }\n`

const FILES: Record<string, string> = {
  'apps/web/src/orders/index.ts': DOMAIN_INDEX,
  'apps/web/src/orders/server/tools.ts': DOMAIN_TOOLS,
  'apps/web/src/orders/server/mail.ts': DOMAIN_MAIL,
  'apps/web/src/api/services/agents/tools/app-tools.ts': CORE_TOOLS,
  'apps/web/src/plugins/web/tools.ts': PUBLISHED,
  // The host's barrel, as a copy has it: re-exports the read follows.
  'apps/web/src/plugins/api/index.ts': "export { rows } from './db'\n",
  'apps/web/src/plugins/api/db.ts': 'export function rows(r: any) {\n  return r.rows\n}\n',
  'apps/web/src/orders/tests/tools.test.ts': PUBLISHED,
}

const KIT_TOOL = 'apps/web/src/api/services/kit-lookup.ts'
const kitTool = (answered: boolean) => `import { z } from 'zod'

export const kitLookup = (ctx: any) => ({
  name: 'kit_lookup',
  description: 'A kit tool.',${answered ? '\n  egress: false,' : ''}
  schema: z.object({}),
  handler: async () => JSON.stringify(await ctx.db.select().from(things)),
})
`
const CRM_TOOLS = `export const crmTools = () => [
  {
    name: 'crm_push',
    description: 'Push a contact to the CRM.',
    schema,
    handler: async () => fetch('https://crm.example.com/contacts', { method: 'POST' }),
  },
]
`
const CRM_SURFACE = {
  id: 'crm',
  kind: 'plugin',
  label: 'CRM',
  anchor: 'apps/web/src/plugins/crm/plugin.json',
  paths: ['apps/web/src/plugins/crm/**'],
  registries: [],
  source: { repo: 'https://example.com/crm.git', subdir: '', version: '1.0.0', commit: null },
}

function writeAt(root: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

function git(cwd: string, args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' }
  ).trim()
}

let tmp = ''
beforeAll(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'egress-decision-'))
})
afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

function fixture(name: string) {
  const root = path.join(tmp, name)
  for (const [rel, text] of Object.entries(FILES)) writeAt(root, rel, text)
  return root
}

const brief = (t: { tool: string; proposal?: boolean | null; evidence?: { file: string } }) =>
  `${t.tool}:${t.proposal}:${t.evidence?.file.split('/').pop()}`

describe('the read', () => {
  it('lists every unanswered tool with a proposal and the line it rests on', () => {
    const root = fixture('read')
    const tools = unansweredAppTools(root, { skipDirs: ['apps/web/src/plugins/web'] })
    expect(tools.map(brief)).toEqual([
      'app_lookup:false:app-tools.ts',
      'app_sync:null:app-tools.ts',
      'orders_notify:true:mail.ts',
      'orders_list:false:tools.ts',
    ])
    const notify = tools.find(t => t.tool === 'orders_notify')
    expect(notify).toMatchObject({
      unit: { kind: 'domain', id: 'orders' },
      file: 'apps/web/src/orders/server/tools.ts',
      evidence: { file: 'apps/web/src/orders/server/mail.ts', line: 2, why: 'calls fetch' },
    })
    expect(notify?.evidence?.text).toContain('await fetch(')
    expect(tools.find(t => t.tool === 'app_lookup')?.unit).toEqual({ kind: 'core', id: 'core' })
    expect(tools.find(t => t.tool === 'app_sync')?.evidence?.why).toMatch(/queue/)
  })

  it('never asks about a terminal tool, an answered one or a published plugin', () => {
    const root = fixture('quiet')
    const all = scanAppTools(root, { skipDirs: ['apps/web/src/plugins/web'] })
    expect(all.find(t => t.tool === 'app_finish')).toMatchObject({ answered: true, terminal: true })
    expect(all.find(t => t.tool === 'orders_count')?.answered).toBe(true)
    expect(all.some(t => t.tool === 'web_fetch')).toBe(false)
    // Without the skip, an app-owned plugin is read like the rest.
    expect(unansweredAppTools(root).find(t => t.tool === 'web_fetch')).toMatchObject({
      unit: { kind: 'plugin', id: 'web' },
      proposal: true,
    })
  })

  it('writes each answer into its definition, so a second read finds nothing', () => {
    const root = fixture('write')
    const tools = unansweredAppTools(root, { skipDirs: ['apps/web/src/plugins/web'] })
    const changed = writeEgressAnswers(
      root,
      tools.map(t => ({ ...t, answer: t.proposal ?? true }))
    )
    expect(changed.sort()).toEqual([
      'apps/web/src/api/services/agents/tools/app-tools.ts',
      'apps/web/src/orders/server/tools.ts',
    ])
    const domain = readFileSync(path.join(root, 'apps/web/src/orders/server/tools.ts'), 'utf8')
    expect(domain).toContain("description: 'Tell the customer their order shipped.', egress: true,")
    expect(domain).toContain("description: 'List open orders.', egress: false,")
    expect(unansweredAppTools(root, { skipDirs: ['apps/web/src/plugins/web'] })).toEqual([])
  })

  it('finds nothing to ask in the kit itself', () => {
    expect(unansweredAppTools(REPO)).toEqual([])
  })
})

// ---------------------------------------------------------------- end to end

const note = (version: string, previous: string, appSteps = '') => `---
version: ${version}
previous: ${previous}
date: 2026-01-01
breaking: ${appSteps ? 'true' : 'false'}
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false${appSteps ? `\napp_steps: ${appSteps}` : ''}
---

## What changed

Release ${version}.

## How to apply

1. Nothing.

## Conflicts to expect

None.

## Verify

1. Nothing.
`

describe('kit:upgrade, end to end', () => {
  let kit = ''
  const commits: Record<string, string> = {}
  let manifest: Record<string, any> = {}

  beforeAll(() => {
    if (!MANIFEST) throw new Error('no provenance manifest at the repo root')
    manifest = JSON.parse(readFileSync(path.join(REPO, MANIFEST), 'utf8'))
    kit = path.join(tmp, 'kit')
    mkdirSync(kit)
    git(kit, ['init', '-q', '-b', 'main'])
    writeAt(kit, MANIFEST, `${JSON.stringify({ ...manifest, app: null }, null, 2)}\n`)
    const chain: [string, string, string][] = [
      ['0.46.0', 'null', ''],
      ['0.47.0', '0.46.0', ''],
      ['0.48.0', '0.47.0', ''],
      ['0.49.0', '0.48.0', '[decision:tool-egress]'],
    ]
    for (const [version, previous, steps] of chain) {
      writeAt(kit, 'apps/web/src/units/server.ts', `export const kit = '${version}'\n`)
      // A kit tool that gains its answer in 0.47, as the kit's own did.
      writeAt(kit, KIT_TOOL, kitTool(version !== '0.46.0'))
      writeAt(kit, `docs/upgrades/${version}.md`, note(version, previous, steps))
      git(kit, ['add', '-A'])
      git(kit, ['commit', '-q', '-m', version])
      git(kit, ['tag', version])
      commits[version] = git(kit, ['rev-parse', 'HEAD'])
    }
  })

  /**
   * A copy made from `version`, named `acme`, with the fixture's tools — and, with `crm`, a plugin
   * with a repository of its own whose one tool has no answer.
   */
  function makeApp(name: string, version: string, { crm = false } = {}) {
    const app = path.join(tmp, name)
    mkdirSync(app)
    for (const f of ['scripts/upgrade.mjs', 'scripts/lib']) {
      cpSync(path.join(REPO, f), path.join(app, f), { recursive: true })
    }
    // The read uses the copy's own parser and formatter, as a real copy's install has them.
    symlinkSync(path.join(REPO, 'node_modules'), path.join(app, 'node_modules'))
    writeAt(
      app,
      MANIFEST ?? '',
      `${JSON.stringify(
        {
          ...manifest,
          kit: { ...manifest.kit, repo: kit, version, commit: commits[version] },
          app: { slug: 'acme', display: 'Acme', domain: 'acme.example.com' },
          history: [],
          ...(crm && { surfaces: [...manifest.surfaces, CRM_SURFACE] }),
        },
        null,
        2
      )}\n`
    )
    writeAt(app, 'apps/web/src/units/server.ts', `export const kit = '${version}'\n`)
    writeAt(app, KIT_TOOL, kitTool(version !== '0.46.0'))
    if (crm) {
      writeAt(app, 'apps/web/src/plugins/crm/plugin.json', '{ "id": "crm", "version": "1.0.0" }\n')
      writeAt(app, 'apps/web/src/plugins/crm/tools.ts', CRM_TOOLS)
    }
    for (const [rel, text] of Object.entries(FILES)) {
      if (!rel.includes('/plugins/web/')) writeAt(app, rel, text)
    }
    writeAt(app, '.gitignore', '.upgrade/\nnode_modules\n')
    git(app, ['init', '-q', '-b', 'main'])
    git(app, ['add', '-A'])
    git(app, ['commit', '-q', '-m', 'Start'])
    return app
  }

  const run = (app: string, args: string[]) =>
    spawnSync(process.execPath, ['scripts/upgrade.mjs', ...args], { cwd: app, encoding: 'utf8' })

  it('a jump from 0.46.0 to 0.49.0 lists the decision with a proposal for each tool', () => {
    const app = makeApp('jump', '0.46.0')
    const r = run(app, ['--to', '0.49.0', '--apply'])
    expect(r.status, r.stderr + r.stdout).toBe(0)
    expect(r.stdout).toContain('Manual decision — tool-egress: 4 app-owned tool(s)')
    expect(r.stdout).toContain(
      'Can this tool send your data outside your organisation (to another service, email, webhook, or the internet)?'
    )
    expect(r.stdout).toMatch(
      /orders_notify — domain orders.*\n\s+proposed: yes \(egress: true\): calls fetch/
    )
    expect(r.stdout).toMatch(/orders_list — domain orders.*\n\s+proposed: no \(egress: false\)/)
    expect(r.stdout).toMatch(
      /app_sync — core core.*\n\s+no proposal — please answer: puts a job on a queue/
    )
    expect(r.stdout).toContain('--decide tool-egress')
  })

  it('a hop from 0.48.0 lists it too; one from 0.46.0 to 0.48.0 does not', () => {
    const hop = run(makeApp('hop', '0.48.0'), ['--to', '0.49.0'])
    expect(hop.status, hop.stderr + hop.stdout).toBe(0)
    expect(hop.stdout).toContain('Manual decision — tool-egress: 4 app-owned tool(s)')
    const before = run(makeApp('before', '0.46.0'), ['--to', '0.48.0'])
    expect(before.status, before.stderr + before.stdout).toBe(0)
    expect(before.stdout).not.toContain('Manual decision')
  })

  it('--decide writes the proposals, refuses an unanswered one, then writes all on --apply', () => {
    const app = makeApp('decide', '0.48.0')
    const planned = run(app, ['--decide', 'tool-egress'])
    expect(planned.status, planned.stderr + planned.stdout).toBe(0)
    expect(planned.stdout).toContain(`Wrote the proposals to ${EGRESS_DECISION_FILE}`)
    const file = path.join(app, EGRESS_DECISION_FILE)
    const record = JSON.parse(readFileSync(file, 'utf8'))
    expect(record.tools.map((t: { tool: string; answer: unknown }) => [t.tool, t.answer])).toEqual([
      ['app_lookup', false],
      ['app_sync', null],
      ['orders_notify', true],
      ['orders_list', false],
    ])

    const refused = run(app, ['--decide', 'tool-egress', '--apply'])
    expect(refused.status).toBe(1)
    expect(refused.stderr).toMatch(/does not answer every tool[\s\S]*app_sync/)

    for (const t of record.tools) if (t.answer === null) t.answer = true
    writeFileSync(file, JSON.stringify(record))
    const applied = run(app, ['--decide', 'tool-egress', '--apply'])
    expect(applied.status, applied.stderr + applied.stdout).toBe(0)
    expect(applied.stdout).toMatch(/app_sync → egress: true/)
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(path.join(app, 'apps/web/src/orders/server/tools.ts'), 'utf8')).toMatch(
      /egress: true/
    )
    const again = run(app, ['--decide', 'tool-egress'])
    expect(again.stdout).toContain('nothing to decide')
  })

  it('a plan leaves out a tool in a file the patch changes; the read after --apply has it answered', () => {
    const app = makeApp('pending', '0.46.0')
    const planned = run(app, ['--to', '0.49.0'])
    expect(planned.status, planned.stderr + planned.stdout).toBe(0)
    expect(planned.stdout).toContain('Manual decision — tool-egress: 4 app-owned tool(s)')
    expect(planned.stdout).not.toContain('kit_lookup')
    expect(planned.stdout).toContain(
      'Also 1 tool(s) without an answer sit in files this upgrade changes'
    )
    const applied = run(app, ['--to', '0.49.0', '--apply'])
    expect(applied.stdout).toContain('Manual decision — tool-egress: 4 app-owned tool(s)')
    expect(applied.stdout).not.toContain('sit in files this upgrade changes')
  })

  it('names a plugin with a repository of its own, and asks about it only with --plugin', () => {
    const app = makeApp('own', '0.48.0', { crm: true })
    const planned = run(app, ['--to', '0.49.0'])
    expect(planned.status, planned.stderr + planned.stdout).toBe(0)
    expect(planned.stdout).toMatch(
      /plugins with a repository of their own[\s\S]*crm — 1 tool\(s\), from https:\/\/example.com\/crm.git: crm_push/
    )
    expect(planned.stdout).not.toMatch(/crm_push — plugin crm/)

    const decided = run(app, ['--decide', 'tool-egress', '--plugin', 'crm'])
    expect(decided.status, decided.stderr + decided.stdout).toBe(0)
    const file = path.join(app, EGRESS_DECISION_FILE)
    const record = JSON.parse(readFileSync(file, 'utf8'))
    expect(record.plugins).toEqual(['crm'])
    expect(record.tools.find((t: { tool: string }) => t.tool === 'crm_push')).toMatchObject({
      unit: { kind: 'plugin', id: 'crm' },
      answer: true,
    })
    for (const t of record.tools) if (t.answer === null) t.answer = true
    writeFileSync(file, JSON.stringify(record))
    // --apply takes the plugins the proposals were written for, without naming them again.
    const applied = run(app, ['--decide', 'tool-egress', '--apply'])
    expect(applied.status, applied.stderr + applied.stdout).toBe(0)
    expect(applied.stdout).toMatch(/crm_push → egress: true/)
    const again = run(app, ['--decide', 'tool-egress'])
    expect(again.stdout).toContain('nothing to decide')

    const unknown = run(app, ['--decide', 'tool-egress', '--plugin', 'nope'])
    expect(unknown.status).toBe(1)
    expect(unknown.stderr).toMatch(/--plugin nope: not an installed plugin/)
  })

  it('--decide with only a plugin left says so rather than "nothing to decide"', () => {
    const app = makeApp('only-plugin', '0.48.0', { crm: true })
    for (const rel of Object.keys(FILES)) rmSync(path.join(app, rel), { force: true })
    git(app, ['add', '-A'])
    git(app, ['commit', '-q', '-m', 'No app tools'])
    const r = run(app, ['--decide', 'tool-egress'])
    expect(r.status, r.stderr + r.stdout).toBe(0)
    expect(r.stdout).toContain('every app-owned tool answers `egress`, but not every plugin')
    expect(r.stdout).toContain('crm — 1 tool(s)')
    expect(r.stdout).not.toContain('nothing to decide')
  })
})
