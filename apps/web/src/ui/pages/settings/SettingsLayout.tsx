/**
 * `/settings`: one page, sections in `?tab=` (URLSectionNav, grouped in a left column) so links
 * deep-link. Core sections group under their `group` (`./tabs`); a unit's tab names its own or
 * falls under "Integrations" (a plugin) or "App" (a domain).
 * The route is
 * behind `RequireGuard guard="admin"`; tabs whose content needs more (owner-only slug/delete)
 * gate inside. In single mode the heading reads "Workspace settings". AI tabs: `ai`
 * and `prompts` degrade to read-only inside; `agent-models` and `usage` are `manage AiConfig` only and hidden otherwise.
 * `groups` and `domains` are `manage Group` only and hidden otherwise — a picker that 403s on save is worse
 * than no tab.
 *
 * Agents is a section too, but a page with addresses of its own (`PAGE_TAB_PATHS`): choosing it goes
 * there, where `SettingsFrame` renders this layout around the page (`framed`). The choice is then read
 * from `?section=`, because `?tab=` and the rest of the query belong to the page.
 */

import { SparklesIcon } from '@heroicons/react/24/outline'
import { IntegrationMark } from '@rocketflare/kit-ui/components/integrations/IntegrationCards'
import { McpOverview } from '@rocketflare/kit-ui/components/integrations/McpOverview'
import {
  groupTabs,
  PageHeader,
  type TabConfig,
  URLSectionNav,
} from '@rocketflare/kit-ui/components/shared'
import { MCP_TITLE } from '@rocketflare/kit-ui/display/mcp'
import { useAuth } from '@rocketflare/kit-ui/hooks/useAuth'
import { useManageableIntegrations } from '@rocketflare/kit-ui/hooks/useManageableIntegrations'
import { useManageableMcpServers } from '@rocketflare/kit-ui/hooks/useManageableMcpServers'
import { useNavBadges } from '@rocketflare/kit-ui/hooks/useNavBadges'
import { type NavGuard, useNavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { usePermissions } from '@rocketflare/kit-ui/hooks/usePermissions'
import { type KitUiUnit, useKitUi, useOrgWords } from '@rocketflare/kit-ui/kit-ui'
import type { Actions, Subjects } from '@rocketflare/shared/permissions'
import type { ReactElement, ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import {
  INTEGRATIONS_SETTINGS_GUARD,
  integrationTabId,
  MCP_OVERVIEW_TAB,
  mcpServerTabId,
} from '../integrations-guards'
import AgentModelsSettings from './AgentModels'
import AiSettings from './AI'
import ApiKeys from './ApiKeys'
import DomainAccessSettings from './DomainAccess'
import General from './General'
import GroupsSettings from './Groups'
import IntegrationPage from './Integrations'
import KnowledgeSettings from './Knowledge'
import McpSettings from './Mcp'
import McpServerPage from './McpServerPage'
import People from './People'
import PromptsSettings from './Prompts'
import { CORE_SETTINGS_TABS, type CoreSettingsTabId, PAGE_TAB_PATHS, settingsTabPath } from './tabs'
import UsageSettings from './Usage'

const CONTENT: Record<CoreSettingsTabId, () => ReactElement> = {
  general: () => <General />,
  people: () => <People />,
  groups: () => <GroupsSettings />,
  domains: () => <DomainAccessSettings />,
  'api-keys': () => <ApiKeys />,
  ai: () => <AiSettings />,
  prompts: () => <PromptsSettings />,
  'agent-models': () => <AgentModelsSettings />,
  usage: () => <UsageSettings />,
  mcp: () => <McpSettings />,
  knowledge: () => <KnowledgeSettings />,
  agents: () => <Navigate to={PAGE_TAB_PATHS.agents} replace />,
}

/**
 * `plugins` defaults to the app's units (the assembly's, each tab gated by its unit's domain); a
 * test hands in fixtures instead of mocking the barrel.
 */
export default function SettingsLayout({
  plugins,
  framed,
}: {
  /** A section's own page, drawn as that section's content (`SettingsFrame`). */
  framed?: { tab: CoreSettingsTabId; children: ReactNode }
  plugins?: readonly (Pick<KitUiUnit, 'settingsTabs' | 'kind'> &
    Partial<Pick<KitUiUnit, 'id' | 'shared'>>)[]
} = {}) {
  const { units } = useKitUi()
  const { tenant, tenancyMode } = useAuth()
  const words = useOrgWords()
  const { can } = usePermissions()
  const single = tenancyMode === 'single'
  const canAccess = useNavGuard()
  const { agentsAwaiting } = useNavBadges()
  // The core tabs are data (`./tabs`), shared with `useNavigationEntries`; a guarded tab is hidden.
  const coreTabs: (TabConfig & { group?: string })[] = CORE_SETTINGS_TABS.filter(t =>
    canAccess(t.guard)
  ).map(t => ({
    id: t.id,
    label: t.label,
    icon: <t.icon className="w-4 h-4" />,
    content: framed?.tab === t.id ? framed.children : CONTENT[t.id](),
    badge:
      t.id === 'agents' && agentsAwaiting ? (
        <span className="badge badge-sm badge-warning">
          {agentsAwaiting}
          <span className="sr-only"> waiting for you</span>
        </span>
      ) : undefined,
    group: t.group,
  }))
  // Installed plugins add their tabs LAST, so the core order never moves under a reader.
  // Each is handed `can` and decides for itself — a tab that would 403 on save is worse than none.
  // `can` is widened to strings on the way out, the same way a `NavGuard` pair is: a plugin's
  // subjects are not in the core union until it is installed, and the ability takes them anyway.
  // A tab's own `guard` (a feature, say) goes through the same `useNavGuard` as a core tab's.
  const unitTabs: (TabConfig & {
    group?: string
    guard?: NavGuard
    unit?: string
    plain?: boolean
  })[] = (plugins ?? units)
    .flatMap(p =>
      (
        p.settingsTabs?.({
          can: (action, subject) => can(action as Actions, subject as Subjects),
        }) ?? []
      ).map(tab => ({
        ...tab,
        unit: p.shared?.id ?? p.id,
        plain: tab.group === undefined,
        group: tab.group ?? (p.kind === 'domain' ? 'App' : 'Integrations'),
      }))
    )
    .filter(t => canAccess(t.guard))

  // One sidebar item per integration the reader may manage, in the "Integrations" group: its logo,
  // its title and a dot when it needs attention. The unit that declares it may also have a settings
  // tab of its own in its default group; that is not a second item, it is shown under the card, on
  // the first of the unit's integrations. Anything else the unit adds (a group of its own) stays.
  const { integrations } = useManageableIntegrations(INTEGRATIONS_SETTINGS_GUARD)
  const merged = new Map<string, typeof unitTabs>()
  for (const { item } of integrations) {
    const unit = item.integration.unit
    if (merged.has(unit)) continue
    // A tab that names no group of its own is the unit's settings: it joins its integration.
    merged.set(
      unit,
      unitTabs.filter(t => t.unit === unit && t.plain)
    )
  }
  const absorbed = new Map<string, string>()
  const integrationTabs: (TabConfig & { group: string })[] = integrations.map(
    ({ item, attention }) => {
      const { id, title, iconUrl, unit } = item.integration
      const own = merged.get(unit) ?? []
      merged.set(unit, [])
      for (const t of own) absorbed.set(t.id, integrationTabId(id))
      return {
        id: integrationTabId(id),
        label: title,
        icon: <IntegrationMark title={title} iconUrl={iconUrl} small />,
        badge: attention ? (
          <>
            <span className="sr-only">, needs attention</span>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
          </>
        ) : undefined,
        content: (
          <IntegrationPage integrationId={id}>
            {/* A tab with no content is there only so its old address still leads here. */}
            {own
              .filter(t => t.content != null)
              .map(t => (
                <section key={t.id} aria-label={t.label}>
                  {t.content}
                </section>
              ))}
          </IntegrationPage>
        ),
        group: 'Integrations',
      }
    }
  )
  // AI tool connections: the organisation's rule and where one is added, first in Integrations, then
  // one item each after the integrations, with the service's logo. Who sees them is the matrix asked
  // about the reserved `mcp` integration (`useManageableMcpServers`).
  const mcp = useManageableMcpServers()
  const [params, setParams] = useSearchParams()
  const openServer = (slug: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', mcpServerTabId(slug))
    setParams(next)
  }
  const mcpOverviewTabs: (TabConfig & { group: string })[] = mcp.open
    ? [
        {
          id: MCP_OVERVIEW_TAB,
          label: MCP_TITLE,
          icon: <SparklesIcon className="w-4 h-4" />,
          content: <McpOverview onOpen={openServer} />,
          group: 'Integrations',
        },
      ]
    : []
  const mcpTabs: (TabConfig & { group: string })[] = mcp.open
    ? mcp.servers.map(({ server, attention }) => ({
        id: mcpServerTabId(server.slug),
        label: server.title,
        // The service's logo, as the app keeps it (a `data:` URL): nothing loads from the service.
        icon: <IntegrationMark title={server.title} iconUrl={server.logo} small />,
        badge: attention ? (
          <>
            <span className="sr-only">, needs attention</span>
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning" />
          </>
        ) : undefined,
        content: <McpServerPage serverId={server.id} slug={server.slug} />,
        group: 'Integrations',
      }))
    : []
  const pluginTabs = unitTabs
    .filter(t => !absorbed.has(t.id))
    .map(({ guard: _guard, unit: _unit, plain: _plain, ...tab }) => tab)
  // A link to a tab that now lives on an integration's page (`?tab=search`) lands on that page.
  // On a section's own page, choosing another section leaves for the settings address.
  const chosen = framed ? params.get('section') : null
  if (chosen) return <Navigate to={settingsTabPath(chosen)} replace />
  const moved = framed ? undefined : absorbed.get(params.get('tab') ?? '')
  if (moved) {
    const next = new URLSearchParams(params)
    next.set('tab', moved)
    return <Navigate to={`/settings?${next.toString()}`} replace />
  }
  const title = single ? 'Workspace settings' : 'Settings'
  const description = single
    ? 'People, API keys and preferences.'
    : `Manage ${tenant?.name ?? `this ${words.organisation}`}.`
  return (
    <div>
      {framed ? (
        // The same head, but not a heading: the page inside has its own `h1`.
        <div className="page-header mb-6">
          <p className="page-header-title text-xl font-semibold tracking-tight">{title}</p>
          <p className="text-sm text-secondary mt-1">{description}</p>
        </div>
      ) : (
        <PageHeader title={title} description={description} />
      )}
      <URLSectionNav
        label="Settings sections"
        defaultTab={framed?.tab ?? 'general'}
        param={framed ? 'section' : 'tab'}
        groups={groupTabs(
          [
            ...coreTabs.filter(t => t.group !== 'Integrations'),
            ...pluginTabs.filter(t => t.group !== 'Integrations'),
            // Integrations is the last group. What manages connections opens it; everything else in it is by name.
            ...mcpOverviewTabs,
            ...coreTabs.filter(t => t.group === 'Integrations'),
            ...[
              ...integrationTabs,
              ...mcpTabs,
              ...pluginTabs.filter(t => t.group === 'Integrations'),
            ].sort((a, b) => a.label.localeCompare(b.label)),
          ],
          'Integrations'
        )}
      />
    </div>
  )
}
