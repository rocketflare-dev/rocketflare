/**
 * Home's work areas as data. `Home` renders every section whose guard passes, in `order` within
 * its `placement`. Only the kit's own features (chat, knowledge) contribute a section here: one
 * entry, pointing at a component in the feature's own directory, so a copy that deletes the
 * feature deletes its entry and Home loses the area with nothing else to edit. Core's sections
 * (team, spend, activity) live in `./home/`. A UNIT (an app domain or an installed plugin) never
 * edits this file: its cards are its UI half's `homeCards` (`defineDomainUi`, `UiPlugin`), because
 * this file may not import a unit and the boundary check fails if it does.
 *
 * A leaf module, like `home-links.ts`: the feature sections are lazy imports, so this file pulls no
 * feature code into the eager bundle. Each section reads its own part of `useHomeSummary()` and
 * renders `null` when its part is `null` (the reader may not see it).
 */

import type { NavGuard } from '@rocketflare/kit-ui/hooks/useNavGuard'
import { type ComponentType, lazy } from 'react'
import { HomeActivity } from './home/HomeActivity'
import { HomeConnections } from './home/HomeConnections'
import { HomeIntegrations } from './home/HomeIntegrations'
import { HomeSpend } from './home/HomeSpend'
import { HomeTeam } from './home/HomeTeam'

/**
 * Where a section sits: `lead` spans the page above the columns, `main` is the wide column (the
 * work), `aside` the narrow one (the people and what happened). On a narrow screen they stack in
 * that order.
 */
export type HomePlacement = 'lead' | 'main' | 'aside'

export interface HomeSection {
  id: string
  placement: HomePlacement
  /** Lower first within a placement. */
  order: number
  /** Decided by `useNavGuard`, like a nav item. The section's own `null` part hides it too. */
  guard?: NavGuard
  Component: ComponentType
}

export const HOME_SECTIONS: readonly HomeSection[] = [
  // feature-chat
  {
    id: 'chat',
    placement: 'lead',
    order: 0,
    guard: { action: 'read', subject: 'Conversation' },
    Component: lazy(() => import('./chat/HomeComposer')),
  },
  // feature-agents
  {
    id: 'agents',
    placement: 'main',
    order: 0,
    guard: { action: 'read', subject: 'AgentRun' },
    Component: lazy(() => import('./agents/HomeRuns')),
  },
  // kit:integrations: shown only when something is wrong (its part is `null` otherwise), so it
  // leads the work column; hidden for a deployment that does not ship it.
  { id: 'integrations', placement: 'main', order: -10, Component: HomeIntegrations },
  // kit:integrations: the reader's own accounts still to connect; hidden when none are outstanding.
  { id: 'connections', placement: 'main', order: -5, Component: HomeConnections },
  // feature-knowledge
  // In the narrow column: its rows are a title and a date, and the runs area alone is as tall
  // as the team and the activity together, so the two columns end level.
  {
    id: 'knowledge',
    placement: 'aside',
    order: 5,
    guard: { action: 'read', subject: 'Document' },
    Component: lazy(() => import('./documents/HomeDocuments')),
  },
  {
    id: 'spend',
    placement: 'aside',
    order: 0,
    guard: { action: 'manage', subject: 'AiConfig' },
    Component: HomeSpend,
  },
  { id: 'team', placement: 'aside', order: 10, Component: HomeTeam },
  {
    id: 'activity',
    placement: 'aside',
    order: 20,
    guard: { action: 'read', subject: 'ActivityEvent' },
    Component: HomeActivity,
  },
]

/** The sections of one placement in order. Pure. */
export function sectionsFor(
  sections: readonly HomeSection[],
  placement: HomePlacement
): HomeSection[] {
  return sections
    .filter(s => s.placement === placement)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}
