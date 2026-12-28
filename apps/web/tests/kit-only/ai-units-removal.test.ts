/**
 * kit-ai's chat and knowledge units are removable: the app composed without one (or both) has
 * nothing of it left in the registries the units feed — job handlers, cron tasks, upload targets,
 * visibility resources, tools on every surface, prompts, Home parts, event subscribers — and the
 * removal recipe (`pnpm examples remove feature-chat|feature-knowledge`) takes its API mounts,
 * routes, nav entries and CLI commands out of the files the unit does not reach. Every `dependsOn`
 * edge of a kit unit names a unit still in the list.
 *
 * Kit-only: it composes the kit's exact makeup (both units present, then taken out). That chat
 * still answers a turn without the knowledge unit is `packages/kit-ai/tests/api/chat-without-knowledge.test.ts`
 * (it needs the database).
 */
import path from 'node:path'
import { CORE_TOOL_NAMES, toolsFor } from '@rocketflare/kit-ai/knowledge/tools'
import { promptKeys } from '@rocketflare/kit-ai/prompts/internal/registry'
import { stubToolContext } from '@rocketflare/kit-ai/tool-loop/internal/egress'
import { eventSubscribersOf } from '@rocketflare/kit-core/events/internal/subscribers'
import { uploadTargets } from '@rocketflare/kit-core/files/upload-targets'
import { jobDispatchOf } from '@rocketflare/kit-core/jobs/internal/consumer'
import { scheduledTasksOf } from '@rocketflare/kit-core/jobs/internal/scheduled'
import { visibilityResources } from '@rocketflare/kit-core/permissions/internal/access'
import { type CoreUnit, KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { contracts } from '@rocketflare/shared/contracts'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import {
  planRemoval,
  removableSurfaces,
  requiredBy,
} from '../../../../packages/kit-tools/src/plugins/internal/examples-lib.mjs'
import { readManifest } from '../../../../packages/kit-tools/src/repository/internal/manifest.mjs'
import { emptyDatabase } from './fixtures/empty-database'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

/** What each feature puts into the registries, and the text its recipe must take out. */
const FEATURES = {
  chat: {
    unit: KIT_UNIT_IDS.chat,
    surface: 'feature-chat',
    jobs: ['chat.compact'],
    uploadTargets: [] as string[],
    visibility: [] as string[],
    tools: [] as readonly string[],
    prompts: ['chat', 'chat-compaction'],
    home: ['chat'],
    files: {
      'apps/web/src/api/index.ts': ["'/api/chat'", "'/api/agui'", 'chatRouter', 'aguiRouter'],
      'apps/web/src/ui/App.tsx': ['path="/chat', 'ChatPage'],
      'apps/web/src/ui/nav.ts': [/items: \[[^\]]*KIT_NAV\.chat\b/],
      'apps/web/src/ui/pages/home-sections.ts': ["id: 'chat'"],
      'apps/web/src/kit.ts': ['kitChatUnit'],
      'apps/web/src/db/schema/index.ts': ['kit-ai/chat/schema'],
      'apps/web/src/db/schema/relations.ts': ['chatUserRelations', 'chatTenantRelations'],
    },
  },
  knowledge: {
    unit: KIT_UNIT_IDS.knowledge,
    surface: 'feature-knowledge',
    jobs: [
      'document.index',
      'document.convert',
      'document.reembed',
      'document.contextualize',
      'knowledge.backfill',
      'knowledge.extract',
    ],
    uploadTargets: ['documents'],
    visibility: ['document'],
    tools: CORE_TOOL_NAMES,
    prompts: ['knowledge-extract', 'knowledge-context', 'knowledge-decide'],
    home: ['knowledge'],
    files: {
      'apps/web/src/api/index.ts': [
        "'/api/ai/documents'",
        "'/api/ai/knowledge'",
        "'/api/knowledge'",
        'knowledgeRouter',
      ],
      'apps/web/src/ui/App.tsx': [
        'path="/documents',
        'path="/search"',
        'path="/knowledge/',
        'DocumentsPage',
      ],
      'apps/web/src/ui/nav.ts': [
        /items: \[[^\]]*KIT_NAV\.knowledge\b/,
        /items: \[[^\]]*KIT_NAV\.search\b/,
      ],
      'apps/web/src/ui/pages/settings/tabs.ts': ["'knowledge'", 'BookOpenIcon'],
      'apps/web/src/ui/pages/settings/SettingsLayout.tsx': ['KnowledgeSettings'],
      'apps/web/src/ui/pages/home-sections.ts': ["id: 'knowledge'"],
      'apps/web/src/kit.ts': ['kitKnowledgeUnit'],
      'apps/web/src/db/schema/index.ts': ['kit-ai/knowledge/schema'],
      'apps/web/src/db/schema/relations.ts': ['knowledgeUserRelations'],
      'apps/cli/src/cli.ts': ["command('docs')", "command('facts')", 'runDocs', 'runFacts'],
    },
  },
} as const

type Feature = (typeof FEATURES)[keyof typeof FEATURES]

const without = (...ids: string[]) => kit.units.filter(unit => !ids.includes(unit.id))

/** Everything the registries hold, by name, for a unit list. */
async function registries(units: readonly CoreUnit[]) {
  const ctx = { ...stubToolContext({ units, contracts }, loadConfig), db: emptyDatabase() }
  const tools = new Set<string>()
  for (const surface of ['chat', 'agents', 'mcp'] as const) {
    for (const tool of await toolsFor(surface, ctx)) tools.add(tool.name)
  }
  return {
    jobs: new Set(Object.keys(jobDispatchOf(units).handlers)),
    crons: Object.entries(scheduledTasksOf(units)).flatMap(([cron, tasks]) =>
      tasks.map(t => `${cron} ${t.name}`)
    ),
    uploadTargets: new Set(uploadTargets(units).keys()),
    visibility: new Set(visibilityResources(units).map(r => r.key)),
    tools,
    prompts: new Set(promptKeys(units)),
    home: new Set(units.flatMap(u => Object.keys(u.homeSections ?? {}))),
    events: eventSubscribersOf(units).length,
  }
}

const { manifest } = readManifest(REPO_ROOT)

/** The surface ids a removal takes with it: the feature and what requires it. */
function withDependents(id: string): string[] {
  const all = removableSurfaces(manifest)
  const out = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const s of all) {
      if (!out.has(s.id) && requiredBy(s).some(r => out.has(r))) {
        out.add(s.id)
        grew = true
      }
    }
  }
  return [...out]
}

function expectGone(after: Awaited<ReturnType<typeof registries>>, feature: Feature) {
  for (const job of feature.jobs) expect(after.jobs.has(job), job).toBe(false)
  for (const target of feature.uploadTargets) expect(after.uploadTargets.has(target)).toBe(false)
  for (const key of feature.visibility) expect(after.visibility.has(key), key).toBe(false)
  for (const tool of feature.tools) expect(after.tools.has(tool), tool).toBe(false)
  for (const key of feature.prompts) expect(after.prompts.has(key), key).toBe(false)
  for (const part of feature.home) expect(after.home.has(part), part).toBe(false)
}

describe("kit-ai's removable units", () => {
  it('are in the full app, holding what the tests below expect gone', async () => {
    const full = await registries(kit.units)
    for (const feature of Object.values(FEATURES)) {
      for (const job of feature.jobs) expect(full.jobs.has(job), job).toBe(true)
      for (const target of feature.uploadTargets) expect(full.uploadTargets.has(target)).toBe(true)
      for (const key of feature.visibility) expect(full.visibility.has(key), key).toBe(true)
      for (const tool of feature.tools) expect(full.tools.has(tool), tool).toBe(true)
      for (const key of feature.prompts) expect(full.prompts.has(key), key).toBe(true)
      for (const part of feature.home) expect(full.home.has(part), part).toBe(true)
    }
  })

  it.each([
    ['chat', [FEATURES.chat]],
    ['knowledge', [FEATURES.knowledge]],
    ['both', [FEATURES.chat, FEATURES.knowledge]],
  ] as const)('leave nothing in the registries when %s is left out', async (_, features) => {
    const full = await registries(kit.units)
    const after = await registries(without(...features.map(f => f.unit)))
    for (const feature of features) expectGone(after, feature)
    // Neither unit has a cron task or an event subscriber: those lists do not change.
    expect(after.crons).toEqual(full.crons)
    expect(after.events).toBe(full.events)
    // And the rest of the AI stays: the base unit's spend part, the agents' and MCP's tools.
    expect(after.home.has('spend')).toBe(true)
    expect(after.prompts.size).toBeGreaterThan(0)
  })

  it("leave every kit unit's dependsOn edge met, with either or both gone", () => {
    for (const units of [
      kit.units,
      without(KIT_UNIT_IDS.chat),
      without(KIT_UNIT_IDS.knowledge),
      without(KIT_UNIT_IDS.chat, KIT_UNIT_IDS.knowledge),
    ]) {
      const ids = new Set(units.map(u => u.id))
      for (const unit of units.filter(u => u.kind === 'kit')) {
        for (const dep of unit.dependsOn ?? [])
          expect(ids.has(dep), `${unit.id} → ${dep}`).toBe(true)
      }
    }
    expect(kit.units.find(u => u.id === KIT_UNIT_IDS.chat)?.dependsOn).toEqual([KIT_UNIT_IDS.ai])
    expect(kit.units.find(u => u.id === KIT_UNIT_IDS.knowledge)?.dependsOn).toEqual([
      KIT_UNIT_IDS.ai,
    ])
  })

  it.each(Object.values(FEATURES).map(f => [f.surface, f] as const))(
    '%s: the recipe takes the unit line, the mounts, the routes and the commands out',
    (surface, feature) => {
      const plan = planRemoval(REPO_ROOT, manifest, { ids: withDependents(surface) })
      expect(plan.refused).toEqual([])
      for (const [file, needles] of Object.entries(feature.files)) {
        const write = plan.writes.find(w => w.file === file)
        expect(write?.before, file).toBeTypeOf('string')
        // A string is matched as written; a pattern where a comment names it too (`nav.ts`).
        for (const needle of needles as readonly (string | RegExp)[]) {
          const has = (text: string | null | undefined) =>
            typeof needle === 'string' ? (text ?? '').includes(needle) : needle.test(text ?? '')
          expect(has(write?.before), `${file} has ${needle} before`).toBe(true)
          expect(has(write?.after), `${file} keeps ${needle}`).toBe(false)
        }
      }
    }
  )
})
