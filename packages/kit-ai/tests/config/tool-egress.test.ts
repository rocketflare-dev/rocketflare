/**
 * The `egress` value check (`../../src/tool-loop/internal/egress.ts`) and the run-time refusal
 * (`../../src/tool-loop/internal/egress-required.ts`): every unit's `tools(ctx)` is CALLED with a
 * stub context and `egress` is read off the values it returns, so an `as Tool` cast cannot hide a
 * missing answer; a tool with no answer is reported, named with its unit and file, and refused at
 * run time. The check over the app's own units is the app's (`packages/kit-testkit/checks/config/tool-egress.test.ts`).
 */

import { loadConfig } from '@kit-app/config'
import { isRetryableRunError } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { egressProblems } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildAgentTools } from '../../src/knowledge/tools'
import {
  coreToolUnit,
  installedToolUnits,
  pluginToolUnits,
} from '../../src/knowledge/tools/internal/tool-units'
import type { Tool } from '../../src/tool-loop/agent-loop'
import {
  missingEgress,
  readToolEgress,
  stubToolContext,
  type ToolUnit,
} from '../../src/tool-loop/internal/egress'
import {
  refuseUnansweredEgress,
  ToolEgressUnansweredError,
  unansweredEgress,
} from '../../src/tool-loop/internal/egress-required'

const cast = (name: string, extra: Record<string, unknown> = {}): Tool =>
  ({ name, description: name, schema: z.object({}), ...extra }) as unknown as Tool

describe('egress value check', () => {
  it('reads every tool the composed units offer, no fewer and no others', async () => {
    const report = await readToolEgress(
      installedToolUnits(testHost.units),
      stubToolContext(testHost, loadConfig)
    )
    // The list an agent run is built with, the kit's own tools included.
    const offered = await buildAgentTools(stubToolContext(testHost, loadConfig))
    expect(report.tools.map(t => t.tool).sort()).toEqual(offered.map(t => t.name).sort())
  })

  it('fails a tool cast with `as Tool` and no egress, naming the unit, the tool and the file', async () => {
    const units: ToolUnit[] = [{ kind: 'domain', id: 'orders', tools: () => [cast('orders_find')] }]
    const report = await readToolEgress(units, stubToolContext(testHost, loadConfig))
    const [problem, ...rest] = egressProblems(report, [])
    expect(rest).toEqual([])
    expect(problem).toMatchObject({
      severity: 'fail',
      unit: 'orders',
      tool: 'orders_find',
      file: 'apps/web/src/orders/',
    })
    expect(problem?.fix).toMatch(/send your data outside your organisation/)
  })

  it('refuses at run time: a tool with no answer throws, naming it and its unit', async () => {
    // The installed tools all answer, so the stub context builds them.
    await expect(buildAgentTools(stubToolContext(testHost, loadConfig))).resolves.toBeInstanceOf(
      Array
    )
    const tools = [cast('x_find'), cast('x_send', { egress: true })]
    expect(unansweredEgress(tools, () => 'x')).toEqual([{ tool: 'x_find', unit: 'x' }])
    let thrown: unknown
    try {
      refuseUnansweredEgress(tools, () => 'x')
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(ToolEgressUnansweredError)
    expect((thrown as Error).message).toMatch(/"x_find" \(x\) has no `egress` answer/)
    expect((thrown as Error).message).toMatch(/outside your organisation/)
    expect((thrown as ToolEgressUnansweredError).code).toBe('tool_egress_unanswered')
    // Missing on every attempt: an agent run settles failed rather than retrying.
    expect(isRetryableRunError(thrown)).toBe(false)
    expect(() => refuseUnansweredEgress([cast('x_ok', { egress: false })])).not.toThrow()
  })

  it('reads the VALUE: a tool cast with `as Tool` and no egress is reported', async () => {
    const units: ToolUnit[] = [
      {
        kind: 'domain',
        id: 'sales',
        tools: () => [cast('sales_find'), cast('sales_email', { egress: true })],
      },
    ]
    const report = await readToolEgress(units, stubToolContext(testHost, loadConfig))
    expect(missingEgress(report).map(t => `${t.kind}:${t.unit}:${t.tool}`)).toEqual([
      'domain:sales:sales_find',
    ])
    expect(report.tools.find(t => t.tool === 'sales_email')?.egress).toBe(true)
  })

  it('calls the builder with every flag on, every permission granted and no database', async () => {
    let seen: { features?: readonly string[]; can: boolean } | null = null
    const units: ToolUnit[] = [
      {
        kind: 'plugin',
        id: 'gamma',
        tools: ctx => {
          seen = { features: ctx.features, can: ctx.can?.('manage', 'all') ?? false }
          return []
        },
      },
      {
        kind: 'plugin',
        id: 'delta',
        tools: async ctx => {
          await ctx.db.select()
          return [cast('delta_x', { egress: false })]
        },
      },
    ]
    const report = await readToolEgress(units, stubToolContext(testHost, loadConfig))
    expect(seen).toMatchObject({ can: true, features: expect.arrayContaining(['knowledge-facts']) })
    // A builder that queries is UNREADABLE, never guessed — `plugin check` reads it statically.
    expect(report.unreadable).toEqual([
      { kind: 'plugin', unit: 'delta', error: expect.stringMatching(/no database/) },
    ])
    expect(report.tools).toEqual([])
  })

  it('attributes to core only what no other unit contributed', async () => {
    const plugin: ToolUnit = { kind: 'plugin', id: 'p', tools: () => [cast('p_tool')] }
    const report = await readToolEgress(
      [coreToolUnit([plugin]), plugin],
      stubToolContext(testHost, loadConfig)
    )
    expect(report.tools.filter(t => t.unit === 'core').map(t => t.tool)).not.toContain('p_tool')
    expect(pluginToolUnits([]).length).toBe(0)
  })
})
