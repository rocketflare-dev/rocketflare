// @covers packages/kit-integrations/src/** packages/kit-core/src/** packages/kit-contracts/src/** packages/kit-ai/src/** packages/kit-agents/src/** scripts/mcp-conformance*
// @vitest-first
/**
 * The remote MCP client (`packages/kit-integrations/src/client/`) passes the official MCP
 * conformance suite's client scenarios at every revision it speaks: 2026-07-28 first, and the 2025
 * revisions it falls back to. `scripts/mcp-conformance.mjs` runs it, offline;
 * `scripts/mcp-conformance-baseline.yml` holds the known failures, each with its reason.
 */
import { describe, expect, it } from 'vitest'
import { MCP_CONFORMANCE_REVISIONS, runConformance } from '../../../../scripts/mcp-conformance.mjs'

describe('the MCP conformance suite', () => {
  it.concurrent.each(MCP_CONFORMANCE_REVISIONS)(
    'R1 the remote MCP client passes every client scenario at %s, but the baseline’s',
    async revision => {
      const { ok, output } = await runConformance(revision)
      expect(ok, output.slice(-4000)).toBe(true)
    },
    180_000
  )
})
