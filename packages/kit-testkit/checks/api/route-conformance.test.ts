// @vitest-fixture-agents
// @vitest-first
/**
 * The route conformance suites (`../../src/conformance/routes/<area>.ts`) over the app's routes, a
 * kit check: every route, through every middleware, held to the contracts the CLI calls. The host
 * is `../../src/conformance/routes/app-host.ts`. App inputs, in `apps/web/src/kit-checks.ts`:
 * `routeWaivers`, a case the app changed on purpose by its key (`packages/kit-testkit/ROUTE-CASES.md`),
 * with why (authentication and tenant-isolation cases are never waived); and `routeFeatures`, an
 * `environmentGated` flag of the app's own its deployment ships (flag → why), shipped here beside
 * `mcp` (`../../src/conformance/routes/route-features.ts`).
 */

import { describeAccessRoutes } from '../../src/conformance/routes/access'
import { describeActivityRoutes } from '../../src/conformance/routes/activity'
import { describeAdminRoutes } from '../../src/conformance/routes/admin'
import { describeAgentsRoutes } from '../../src/conformance/routes/agents'
import { describeAiRoutes } from '../../src/conformance/routes/ai'
import { appRouteHost } from '../../src/conformance/routes/app-host'
import { describeAuthRoutes } from '../../src/conformance/routes/auth'
import { describeBudgetsRoutes } from '../../src/conformance/routes/budgets'
import { describeChatRoutes } from '../../src/conformance/routes/chat'
import { describeDocumentsRoutes } from '../../src/conformance/routes/documents'
import { describeDomainGrantsRoutes } from '../../src/conformance/routes/domain-grants'
import { describeEvalsRoutes } from '../../src/conformance/routes/evals'
import { describeFeaturesRoutes } from '../../src/conformance/routes/features'
import { describeFeedbackRoutes } from '../../src/conformance/routes/feedback'
import { describeGroupsRoutes } from '../../src/conformance/routes/groups'
import { describeHealthRoutes } from '../../src/conformance/routes/health'
import { describeHomeRoutes } from '../../src/conformance/routes/home'
import { describeIntegrationsRoutes } from '../../src/conformance/routes/integrations'
import { describeInvitationsRoutes } from '../../src/conformance/routes/invitations'
import { describeKeysRoutes } from '../../src/conformance/routes/keys'
import { describeKnowledgeRoutes } from '../../src/conformance/routes/knowledge'
import { describeMcpRoutes } from '../../src/conformance/routes/mcp'
import { describeMeRoutes } from '../../src/conformance/routes/me'
import { describeMembersRoutes } from '../../src/conformance/routes/members'
import { describeNotificationsRoutes } from '../../src/conformance/routes/notifications'
import { routeFeatureProblems } from '../../src/conformance/routes/route-features'
import { describeSearchRoutes } from '../../src/conformance/routes/search'
import { describeTenantRoutes } from '../../src/conformance/routes/tenant'
import { describeTracesRoutes } from '../../src/conformance/routes/traces'
import { describeUploadsRoutes } from '../../src/conformance/routes/uploads'
import { testHost } from '../../src/fixtures/entry-points'
import { kitCheckInput } from '../../src/fixtures/kit-checks'
import { loadTestApp } from '../../src/fixtures/test-app'

// The suites read the app (its contracts, what it composes) while they are collected.
await loadTestApp()
const features = await kitCheckInput('routeFeatures')
const featureProblems = routeFeatureProblems(features, testHost.contracts.features.FEATURE_FLAGS)
if (featureProblems.length > 0) {
  throw new Error(`apps/web/src/kit-checks.ts:\n  ${featureProblems.join('\n  ')}`)
}
const host = appRouteHost(await kitCheckInput('routeWaivers'), Object.keys(features))

describeAccessRoutes(host)
describeActivityRoutes(host)
describeAdminRoutes(host)
describeAgentsRoutes(host)
describeAiRoutes(host)
describeAuthRoutes(host)
describeBudgetsRoutes(host)
describeChatRoutes(host)
describeDocumentsRoutes(host)
describeDomainGrantsRoutes(host)
describeEvalsRoutes(host)
describeFeaturesRoutes(host)
describeFeedbackRoutes(host)
describeGroupsRoutes(host)
describeHealthRoutes(host)
describeHomeRoutes(host)
describeSearchRoutes(host)
describeIntegrationsRoutes(host)
describeInvitationsRoutes(host)
describeKeysRoutes(host)
describeKnowledgeRoutes(host)
describeMcpRoutes(host)
describeMeRoutes(host)
describeMembersRoutes(host)
describeNotificationsRoutes(host)
describeTenantRoutes(host)
describeTracesRoutes(host)
describeUploadsRoutes(host)
