/**
 * The AI settings routes' conformance suite (`route:ai`, `@rocketflare/kit-contracts/routes/ai`).
 *
 * - A1 PROMISED: a member reads the provider rows, the provider catalog, readiness, chat readiness,
 *   the agent models and the prompts, each parsing.
 * - A2 PROMISED: `upsertAiConfigRoute` answers an admin 201 with the new row, then 200 replacing
 *   it, both parsing, and refuses a member with its declared 403; `deleteAiConfigRoute` answers the
 *   admin 204 and refuses the member 403.
 * - A3 PROMISED: `testAiConfigRoute` answers an admin a verdict that parses, whatever the
 *   provider says, and refuses a member 403.
 * - A4 PROMISED: `upsertAgentModelRoute` answers an admin the assignment, which parses, and
 *   `deleteAgentModelRoute` 204; a member is refused both 403.
 * - A5 PROMISED: `updatePromptRoute` and `clearPromptRoute` answer an admin the prompt, which
 *   parses; a member is refused both 403.
 * - A6 PROMISED: `aiUsageSummaryRoute` answers an admin a summary that parses; a member 403.
 * - A7 PROMISED: where the app has the knowledge base and facts are on in Admin,
 *   `knowledgeSettingsRoute` answers an admin settings that parse, and `updateKnowledgeFactsRoute`
 *   answers them with the organisation's choice applied, or its declared 409. Where facts are off,
 *   both and `readStoredDocumentsRoute` answer the declared 404. A member is refused all three 403,
 *   and no credentials 401.
 * - A8 PROMISED: every other one refuses a request with no credentials.
 */
import {
  aiReadinessRoute,
  aiUsageSummaryRoute,
  chatReadinessRoute,
  clearPromptRoute,
  deleteAgentModelRoute,
  deleteAiConfigRoute,
  knowledgeSettingsRoute,
  listAgentModelsRoute,
  listAiConfigsRoute,
  listAiProvidersRoute,
  listPromptsRoute,
  readStoredDocumentsRoute,
  testAiConfigRoute,
  updateKnowledgeFactsRoute,
  updatePromptRoute,
  upsertAgentModelRoute,
  upsertAiConfigRoute,
} from '@rocketflare/kit-contracts/routes/ai'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { composes } from '../../fixtures/composition'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  expectUnauthenticated,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

/** A provider row on a local endpoint, so testing it never leaves the machine. */
const ROW = {
  scope: 'chat',
  label: 'Conformance',
  provider: 'openai_compatible',
  baseUrl: 'http://127.0.0.1:9/v1',
  model: 'conformance-model',
  apiKey: 'sk-conformance',
}

export const describeAiRoutes = conformance(
  'route:ai',
  (host: RouteHost) => `route:ai over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    /** The first prompt key the app registers. */
    const promptKey = once(async () => {
      const list = (await expectAnswer(
        host,
        listPromptsRoute,
        await callAs(host, listPromptsRoute, (await org()).owner)
      )) as { items: Array<{ definition: { key: string } }> }
      const key = list.items[0]?.definition.key
      if (!key) throw new Error('the app registers no prompt')
      return key
    })

    it('A7 ai.knowledge: an admin reads and sets it; a member 403', async () => {
      // The knowledge base's, which an app may leave out.
      if (!(await composes(KIT_UNIT_IDS.knowledge))) return
      const { owner, member } = await org()
      const body = { enabled: true }
      await expectRefusal(
        await callAs(host, knowledgeSettingsRoute, member),
        declared(knowledgeSettingsRoute, 403)
      )
      await expectRefusal(
        await callAs(host, updateKnowledgeFactsRoute, member, { body }),
        declared(updateKnowledgeFactsRoute, 403)
      )
      await expectRefusal(
        await callAs(host, readStoredDocumentsRoute, member, { body: {} }),
        declared(readStoredDocumentsRoute, 403)
      )
      // Off in Admin, the kit's default: no settings, and nothing an organisation can turn on.
      const read = await callAs(host, knowledgeSettingsRoute, owner)
      const offered = read.status !== 404
      if (offered) await expectAnswer(host, knowledgeSettingsRoute, read)
      else await expectRefusal(read, declared(knowledgeSettingsRoute, 404, 'feature_disabled'))
      for (const [route, call] of [
        [knowledgeSettingsRoute, {}],
        [updateKnowledgeFactsRoute, { body }],
        [readStoredDocumentsRoute, { body: {} }],
      ] as const) {
        const res = await callAs(host, route, undefined, call)
        await expectUnauthenticated(host, route, res, 'no credentials')
      }
      const set = await callAs(host, updateKnowledgeFactsRoute, owner, { body })
      if (!offered) {
        await expectRefusal(set, declared(updateKnowledgeFactsRoute, 404, 'feature_disabled'))
        await expectRefusal(
          await callAs(host, readStoredDocumentsRoute, owner, { body: {} }),
          declared(readStoredDocumentsRoute, 404, 'feature_disabled')
        )
        return
      }
      if (set.status === 409) {
        await expectRefusal(set, declared(updateKnowledgeFactsRoute, 409))
        return
      }
      const settings = (await expectAnswer(host, updateKnowledgeFactsRoute, set)) as {
        facts: { enabled: boolean }
      }
      expect(settings.facts.enabled).toBe(true)
    })

    for (const route of [
      listAiConfigsRoute,
      listAiProvidersRoute,
      aiReadinessRoute,
      chatReadinessRoute,
      listAgentModelsRoute,
      listPromptsRoute,
    ]) {
      it(`A1 ${route.id}: a member reads it`, async () => {
        await expectAnswer(host, route, await callAs(host, route, (await org()).member))
      })
    }

    it('A2 ai.config.upsert/delete: 201 then 200 for an admin, 204 to delete; a member 403', async () => {
      const { owner, member } = await org()
      await expectRefusal(
        await callAs(host, upsertAiConfigRoute, member, { body: ROW }),
        declared(upsertAiConfigRoute, 403)
      )
      const created = await callAs(host, upsertAiConfigRoute, owner, { body: ROW })
      expect(created.status).toBe(201)
      const row = (await expectAnswer(host, upsertAiConfigRoute, created)) as { id: string }
      const replaced = await callAs(host, upsertAiConfigRoute, owner, {
        body: { ...ROW, model: 'conformance-model-2' },
      })
      expect(replaced.status).toBe(200)
      await expectAnswer(host, upsertAiConfigRoute, replaced)
      const params = { id: row.id }
      await expectRefusal(
        await callAs(host, deleteAiConfigRoute, member, { params }),
        declared(deleteAiConfigRoute, 403)
      )
      await expectAnswer(
        host,
        deleteAiConfigRoute,
        await callAs(host, deleteAiConfigRoute, owner, { params })
      )
    })

    it('A3 ai.config.test: a verdict for an admin; a member 403', async () => {
      const { owner, member } = await org()
      const body = { scope: 'chat', provider: ROW.provider, baseUrl: ROW.baseUrl, model: ROW.model }
      await expectAnswer(
        host,
        testAiConfigRoute,
        await callAs(host, testAiConfigRoute, owner, { body })
      )
      await expectRefusal(
        await callAs(host, testAiConfigRoute, member, { body }),
        declared(testAiConfigRoute, 403)
      )
    })

    it('A4 ai.agent-models: an admin pins and reverts a model; a member 403', async () => {
      const { owner, member } = await org()
      const params = { promptKey: await promptKey() }
      const body = { model: 'conformance-model' }
      await expectRefusal(
        await callAs(host, upsertAgentModelRoute, member, { params, body }),
        declared(upsertAgentModelRoute, 403)
      )
      await expectAnswer(
        host,
        upsertAgentModelRoute,
        await callAs(host, upsertAgentModelRoute, owner, { params, body })
      )
      await expectRefusal(
        await callAs(host, deleteAgentModelRoute, member, { params }),
        declared(deleteAgentModelRoute, 403)
      )
      await expectAnswer(
        host,
        deleteAgentModelRoute,
        await callAs(host, deleteAgentModelRoute, owner, { params })
      )
    })

    it('A5 ai.prompts: an admin overrides and clears a prompt; a member 403', async () => {
      const { owner, member } = await org()
      const params = { key: await promptKey() }
      const body = { text: 'Answer briefly.' }
      await expectRefusal(
        await callAs(host, updatePromptRoute, member, { params, body }),
        declared(updatePromptRoute, 403)
      )
      await expectAnswer(
        host,
        updatePromptRoute,
        await callAs(host, updatePromptRoute, owner, { params, body })
      )
      await expectRefusal(
        await callAs(host, clearPromptRoute, member, { params }),
        declared(clearPromptRoute, 403)
      )
      await expectAnswer(
        host,
        clearPromptRoute,
        await callAs(host, clearPromptRoute, owner, { params })
      )
    })

    it('A6 ai.usage.summary: an admin reads it; a member 403', async () => {
      const { owner, member } = await org()
      const query = { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' }
      await expectAnswer(
        host,
        aiUsageSummaryRoute,
        await callAs(host, aiUsageSummaryRoute, owner, { query })
      )
      await expectRefusal(
        await callAs(host, aiUsageSummaryRoute, member, { query }),
        declared(aiUsageSummaryRoute, 403)
      )
    })

    for (const route of [
      listAiConfigsRoute,
      listAiProvidersRoute,
      aiReadinessRoute,
      chatReadinessRoute,
      listAgentModelsRoute,
      listPromptsRoute,
      aiUsageSummaryRoute,
    ]) {
      itRequiresSignIn(host, route)
    }
    itRequiresSignIn(host, upsertAiConfigRoute, () => ({ body: ROW }))
    itRequiresSignIn(host, deleteAiConfigRoute, () => ({ params: { id: NO_SUCH_ID } }))
    itRequiresSignIn(host, testAiConfigRoute, () => ({ body: { configId: NO_SUCH_ID } }))
    itRequiresSignIn(host, upsertAgentModelRoute, () => ({
      params: { promptKey: 'x' },
      body: { model: 'm' },
    }))
    itRequiresSignIn(host, deleteAgentModelRoute, () => ({ params: { promptKey: 'x' } }))
    itRequiresSignIn(host, updatePromptRoute, () => ({ params: { key: 'x' }, body: { text: 't' } }))
    itRequiresSignIn(host, clearPromptRoute, () => ({ params: { key: 'x' } }))
  },
  { unit: KIT_UNIT_IDS.ai }
)
